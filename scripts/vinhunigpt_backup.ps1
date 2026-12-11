#Requires -Version 7.4
param(
    [Parameter(Mandatory)][string] $BackupRoot,
    [switch] $VerifyRestore
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
. (Join-Path $PSScriptRoot 'vinhunigpt_worker_maintenance.ps1')
$backupRootPath = [IO.Path]::GetFullPath($BackupRoot)
if ([IO.Path]::GetPathRoot($backupRootPath) -ne 'D:\') { throw 'BackupRoot must be on D:.' }
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
$backup = Join-Path $backupRootPath "VinhUniGPT-$stamp"
New-Item -ItemType Directory -Path $backup | Out-Null

# These files contain documents and database records. Restrict access before writing them.
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls.exe $backup /inheritance:r /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null

$api = 'vinhgpt-backend-1'
$worker = 'vinhgpt-worker-1'
$pg = 'vinhgpt-postgres-1'
$apiImage = docker inspect $api --format '{{.Image}}'
$workerImage = docker inspect $worker --format '{{.Image}}'
$pgImage = docker inspect $pg --format '{{.Image}}'
$imageRevisionFormat = '{{with .Config.Labels}}{{index . "org.opencontainers.image.revision"}}{{end}}'
$apiRevision = docker image inspect $apiImage --format $imageRevisionFormat
$workerRevision = docker image inspect $workerImage --format $imageRevisionFormat
$repo = Split-Path $PSScriptRoot -Parent
$revision = git -C $repo rev-parse HEAD
$mount = "type=bind,source=$backup,target=/backup"
$counts = @'
SELECT 'schema', version_num FROM alembic_version
UNION ALL SELECT 'sources', count(*)::text FROM sources
UNION ALL SELECT 'app_metadata', count(*)::text FROM app_metadata
UNION ALL SELECT 'source_acl', count(*)::text FROM vinhgpt_source_acl
UNION ALL SELECT 'auth_events', count(*)::text FROM auth_events
UNION ALL SELECT 'conversations', count(*)::text FROM conversations
UNION ALL SELECT 'conversation_messages', count(*)::text FROM conversation_messages
ORDER BY 1;
'@

foreach ($service in @($api, $worker, $pg)) {
    if ((docker inspect $service --format '{{.State.Running}}') -ne 'true') {
        throw "$service must be running before the backup."
    }
}

# Run during a maintenance window with no external writers to Postgres or the document mounts.
Stop-PilotForMaintenance $api $worker
try {
    $configFiles = @('.env', '.env.gemini.local', 'deployment/docker-compose.yaml',
        'deployment/docker-compose.campus.yaml', 'deployment/docker-compose.campus.gemini.yaml',
        'deployment/docker-compose.campus.qwen8k.yaml', 'deployment/docker-compose.campus.speech.yaml',
        'deployment/campus-haproxy.cfg', 'deployment/campus-gemini-haproxy.cfg')
    $configuration = [ordered]@{ files = [ordered]@{}; services = [ordered]@{} }
    foreach ($file in $configFiles) {
        $path = Join-Path $repo $file
        if (Test-Path -LiteralPath $path -PathType Leaf) {
            $configuration.files[$file] = [Convert]::ToBase64String([IO.File]::ReadAllBytes($path))
        }
    }
    foreach ($service in $api, $worker) {
        $configuration.services[$service] = docker inspect $service --format '{{json .Config.Env}}'
    }
    $configBytes = [Text.Encoding]::UTF8.GetBytes(($configuration | ConvertTo-Json -Depth 5 -Compress))
    $protection = [Security.Cryptography.DataProtectionScope]::CurrentUser
    try {
        $encrypted = [Security.Cryptography.ProtectedData]::Protect($configBytes, $null, $protection)
        [IO.File]::WriteAllBytes((Join-Path $backup 'configuration.dpapi'), $encrypted)
        if ($VerifyRestore) {
            $restoredConfig = [Security.Cryptography.ProtectedData]::Unprotect(
                [IO.File]::ReadAllBytes((Join-Path $backup 'configuration.dpapi')), $null, $protection
            )
            try {
                if (![Security.Cryptography.CryptographicOperations]::FixedTimeEquals($configBytes, $restoredConfig)) {
                    throw 'Decrypted backup configuration did not match the captured bytes.'
                }
            } finally {
                [Array]::Clear($restoredConfig)
            }
        }
    } finally {
        [Array]::Clear($configBytes)
        $configuration = $null
    }
    docker exec $pg sh -ec 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > (Join-Path $backup 'postgres.dump')
    $before = $counts | docker exec -i $pg sh -ec 'exec psql -AXqt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
    docker run --rm --network none --volumes-from "${api}:ro" --mount $mount $pgImage `
        tar -czf /backup/documents.tar.gz -C /app indexes inputs vectors
} finally {
    docker start $worker $api | Out-Null
}

$files = 'postgres.dump', 'documents.tar.gz', 'configuration.dpapi'
$manifest = [ordered]@{
    created_utc = $stamp
    revision = $revision
    backend_image = $apiImage
    backend_image_revision = $apiRevision
    worker_image = $workerImage
    worker_image_revision = $workerRevision
    postgres_image = $pgImage
    database_checks = @($before)
    configuration_encryption = 'Windows DPAPI CurrentUser'
    sha256 = [ordered]@{}
}
foreach ($file in $files) {
    $manifest.sha256[$file] = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $backup $file)).Hash
}
$manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $backup 'manifest.json') -Encoding utf8
Write-Output "Backup complete $backup"

if ($VerifyRestore) {
    foreach ($file in $files) {
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $backup $file)).Hash -ne $manifest.sha256[$file]) {
            throw "Checksum mismatch for $file."
        }
    }
    $readOnly = "$mount,readonly"
    $restore = "vinhgpt-restore-$stamp".ToLowerInvariant()
    docker run -d --rm --name $restore --network none --tmpfs /var/lib/postgresql/data `
        --mount $readOnly -e POSTGRES_HOST_AUTH_METHOD=trust $pgImage | Out-Null
    try {
        for ($attempt = 0; $attempt -lt 30; $attempt++) {
            # The image's temporary initialization server only listens on the Unix socket.
            try {
                docker exec $restore pg_isready -h 127.0.0.1 -U postgres -d postgres | Out-Null
                break
            } catch {
                Start-Sleep -Seconds 1
            }
        }
        if ($attempt -eq 30) { throw 'The isolated PostgreSQL instance did not become ready.' }
        docker exec $restore pg_restore --exit-on-error --no-owner --no-privileges -U postgres -d postgres /backup/postgres.dump
        $after = $counts | docker exec -i $restore psql -AXqt -v ON_ERROR_STOP=1 -U postgres -d postgres
        if (($before -join "`n") -cne ($after -join "`n")) { throw 'Restored database checks do not match.' }
        $after | Write-Output
    } finally {
        docker stop --time 15 $restore | Out-Null
    }

    $verify = @'
import pathlib
import tarfile
import tempfile

import faiss

with tempfile.TemporaryDirectory() as directory:
    with tarfile.open('/backup/documents.tar.gz', 'r:gz') as archive:
        archive.extractall(directory, filter='data')
    root = pathlib.Path(directory)
    for name in ('indexes', 'inputs', 'vectors'):
        assert (root / name).is_dir(), name
    indexes = list((root / 'indexes').rglob('*.faiss')) + list((root / 'vectors').rglob('*.faiss'))
    for index_path in indexes:
        faiss.read_index(str(index_path))
    print(f'Archive restored: FAISS={len(indexes)}, input files={sum(path.is_file() for path in (root / "inputs").rglob("*"))}')
'@
    $verify | docker run --rm -i --network none --mount $readOnly --entrypoint python $apiImage -
    Write-Output 'Encrypted configuration round trip verified with the current Windows account.'
    Write-Output 'Isolated restore verified.'
}
