[CmdletBinding()]
param(
    [ValidateSet('ConfigureKey', 'EnableTest', 'Lock', 'Check', 'Rollback')]
    [string] $Action = 'Check',
    [switch] $Cloud,
    [ValidateRange(1, 65535)] [int] $Port = 7091,
    [string] $RollbackImage = 'vinhgpt-backend:dot08-20261207-r1'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Parent $PSScriptRoot
$credentials = Join-Path $root '.env.gemini.local'
$base = @('compose', '-p', 'vinhgpt', '--env-file', '.env', '-f', 'deployment/docker-compose.yaml',
    '-f', 'deployment/docker-compose.campus.yaml')
$gemini = $base + @('-f', 'deployment/docker-compose.campus.gemini.yaml')

function New-GeminiCredential {
    if (Test-Path -LiteralPath $credentials) { throw 'Credential file already exists.' }
    $secret = Read-Host -AsSecureString 'Google Gemini API key'
    $plain = ConvertFrom-SecureString -SecureString $secret -AsPlainText
    if ($plain -cnotmatch '^[A-Za-z0-9_.-]{20,}$') { throw 'Use one Google API key without whitespace.' }
    try {
        [IO.File]::Open($credentials, [IO.FileMode]::CreateNew).Dispose()
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl = [Security.AccessControl.FileSecurity]::new()
        $acl.SetOwner($identity)
        $acl.SetAccessRuleProtection($true, $false)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'Allow'))
        Set-Acl -LiteralPath $credentials -AclObject $acl
        [IO.File]::WriteAllText($credentials, "GOOGLE_API_KEY=$plain`n", [Text.UTF8Encoding]::new($false))
    } finally {
        $secret.Dispose()
        Remove-Variable plain -ErrorAction SilentlyContinue
    }
    'Created the restricted backend credential file.'
}

function Assert-CredentialScope {
    if (Select-String -Quiet -LiteralPath '.env' -Pattern '^\s*(?:export\s+)?(?:GOOGLE_API_KEY|GEMINI_API_KEY)\s*=\s*[^#\s]') {
        throw 'Keep Gemini credentials outside the shared .env.'
    }
    if (!(Test-Path -LiteralPath $credentials)) { throw 'Configure the backend credential file before enabling Gemini.' }
    $keys = 0
    foreach ($line in Get-Content -LiteralPath $credentials) {
        if ($line -match '^\s*(?:#.*)?$' -or $line -match '^VINHGPT_GEMINI_EGRESS_APPROVED=(?:true|false)$') { continue }
        if ($line -match '^TRACES_(?:CAPTURE_CONTENT|OTEL_EXPORT)=false$') { continue }
        if ($line -cnotmatch '^GOOGLE_API_KEY=(?:[A-Za-z0-9_.-]{20,}|"[A-Za-z0-9_.-]{20,}"|''[A-Za-z0-9_.-]{20,}'')$') {
            throw 'Unexpected entry in the backend credential file.'
        }
        $keys++
    }
    if ($keys -ne 1) { throw 'The backend credential file must contain exactly one Google API key.' }
}

function Wait-Web {
    for ($attempt = 0; $attempt -lt 45; $attempt++) {
        try {
            $response = Invoke-WebRequest "http://127.0.0.1:$Port/" -TimeoutSec 2
            if ($response.StatusCode -eq 200 -and $response.Content.Contains('src="/config.js"')) { return }
        } catch { }
        Start-Sleep -Seconds 2
    }
    throw 'Campus Web did not return HTTP 200 with the runtime configuration loader.'
}

function Test-Campus([bool] $ExpectCloud) {
    Wait-Web
    $probe = Get-Content -Raw -LiteralPath 'scripts/vinhunigpt_check_network.py'
    [string[]] $arguments = if ($ExpectCloud) { '--gemini' }
    $probe | docker exec -i vinhgpt-backend-1 python - @arguments
    $probe | docker exec -i vinhgpt-worker-1 python -
    docker exec vinhgpt-postgres-1 pg_isready
    docker exec vinhgpt-redis-1 redis-cli ping
    if ($ExpectCloud) {
        # Connectivity uses model metadata and sends no prompt.
        @'
import logging

from docsgpt.llm.university import load_policy, probe_providers
from docsgpt.storage.db.session import db_readonly

logging.disable(logging.CRITICAL)
with db_readonly() as conn:
    policy = load_policy(conn)
print(probe_providers(policy))
'@ | docker exec -i vinhgpt-backend-1 python -
    }
}

function Set-Locked {
    docker @base config --quiet
    docker @base up -d --no-deps --no-build backend
    $gateway = docker ps --filter 'label=com.docker.compose.project=vinhgpt' `
        --filter 'label=com.docker.compose.service=gemini-gateway' --format '{{.Names}}'
    if ($gateway -eq 'vinhgpt-gemini-gateway-1') { docker stop $gateway | Out-Null }
    Test-Campus $false
}

Push-Location $root
try {
    switch ($Action) {
        'ConfigureKey' { New-GeminiCredential }
        'Check' { Test-Campus $Cloud.IsPresent }
        'EnableTest' {
            Assert-CredentialScope
            docker @gemini config --quiet
            try {
                docker @gemini up -d --no-deps --no-build gemini-gateway backend
                Test-Campus $true
            } catch {
                Set-Locked
                throw
            }
        }
        'Lock' { Set-Locked }
        'Rollback' {
            $previous = docker image inspect vinhgpt-backend:latest --format '{{.Id}}'
            docker image inspect $RollbackImage --format '{{.Id}}' | Out-Null
            try {
                docker tag $RollbackImage vinhgpt-backend:latest
                Set-Locked
            } catch {
                docker tag $previous vinhgpt-backend:latest
                Set-Locked
                throw
            }
        }
    }
} finally {
    Pop-Location
}
