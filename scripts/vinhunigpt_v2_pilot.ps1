#Requires -Version 7.4
param(
    [ValidateSet('Deploy', 'Rollback')][string] $Action = 'Deploy',
    [string] $Candidate = 'vinhgpt-backend:2.0-final-20261208-r13',
    [string] $SpeechModel = (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'models/faster-whisper-small'),
    [switch] $Qwen8k
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
. (Join-Path $PSScriptRoot 'vinhunigpt_worker_maintenance.ps1')
$repo = Split-Path -Parent $PSScriptRoot
$rollback = 'vinhgpt-backend:1.0-final-20261208-r27'
$academicSchema = '0079_vinhgpt_academic'
$graphSchema = '0080_vinhgpt_regulation_graph'
$containers = @('vinhgpt-backend-1', 'vinhgpt-worker-1')
$restart = @('up', '-d', '--no-deps', '--no-build', 'backend', 'worker')

function Wait-Pilot([string] $ImageId) {
    for ($attempt = 0; $attempt -lt 45; $attempt++) {
        try {
            $page = Invoke-WebRequest 'http://127.0.0.1:7091/' -NoProxy -TimeoutSec 3
            $images = @(docker inspect @containers --format '{{.Image}}')
            if ($page.StatusCode -eq 200 -and $page.Content.Contains('src="/config.js"') -and
                $images.Count -eq 2 -and !($images | Where-Object { $_ -ne $ImageId })) { return }
        } catch { }
        Start-Sleep -Seconds 2
    }
    throw 'Expected pilot runtime did not come up on 7091.'
}

function Use-Image([string] $Image) {
    docker tag $Image vinhgpt-backend:latest
    docker tag $Image vinhgpt-worker:latest
}

function Rollback-Compose([string[]] $Files, [string] $DatabaseSchema) {
    if ($DatabaseSchema -in @($academicSchema, $graphSchema)) {
        $Files += @('-f', 'deployment/docker-compose.campus.rollback-r27.yaml')
    }
    if ($DatabaseSchema -eq $graphSchema) {
        $Files += @('-f', 'deployment/docker-compose.campus.rollback-graph.yaml')
    }
    $Files
}

Push-Location $repo
$previousModel = $env:VINHGPT_STT_MODEL_HOST_DIR
try {
    $compose = @('compose', '-p', 'vinhgpt', '--env-file', '.env', '-f', 'deployment/docker-compose.yaml',
        '-f', 'deployment/docker-compose.campus.yaml', '-f', 'deployment/docker-compose.campus.gemini.yaml')
    $schema = 'exec psql -AXqt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT version_num FROM alembic_version"'
    $rollbackId = docker image inspect $rollback --format '{{.Id}}'
    $beforeSchema = docker exec vinhgpt-postgres-1 sh -ec $schema
    $rollbackCompose = @(Rollback-Compose $compose $beforeSchema)
    if ($Action -eq 'Rollback') {
        Stop-PilotForMaintenance $containers[0] $containers[1]
        Use-Image $rollback
        docker @rollbackCompose @restart
        Wait-Pilot $rollbackId
        Write-Output "r27 reachable on 7091. PostgreSQL schema $beforeSchema retained."
        return
    }

    $target = (Resolve-Path -LiteralPath $SpeechModel).Path
    foreach ($file in @('model.bin', 'config.json', 'tokenizer.json')) {
        if (!(Test-Path -LiteralPath (Join-Path $target $file) -PathType Leaf)) { throw "Missing $file in $target" }
    }
    if (!(Test-Path -LiteralPath (Join-Path $target 'vocabulary.txt') -PathType Leaf) -and
        !(Test-Path -LiteralPath (Join-Path $target 'vocabulary.json') -PathType Leaf)) {
        throw "Missing CTranslate2 vocabulary file in $target"
    }
    if ($beforeSchema -notin @('0078_model_token_source', $academicSchema, $graphSchema)) { throw 'Unexpected PostgreSQL schema.' }
    $speechMount = '{{range .Mounts}}{{if eq .Destination "/mnt/campus-speech-model"}}{{.Source}}{{end}}{{end}}'
    $priorSpeechDirectory = docker inspect $containers[0] --format $speechMount
    if ($priorSpeechDirectory -match '^/run/desktop/mnt/host/([a-z])/(.+)$') {
        $priorSpeechDirectory = '{0}:/{1}' -f $Matches[1], $Matches[2]
    }
    $env:VINHGPT_STT_MODEL_HOST_DIR = $target
    $candidateCompose = $compose + @('-f', 'deployment/docker-compose.campus.speech.yaml')
    $previousCompose = if ($priorSpeechDirectory) { $candidateCompose } else { $compose }
    $qwenOverride = @('-f', 'deployment/docker-compose.campus.qwen8k.yaml')
    $qwenFormat = '{{range .Config.Env}}{{if eq . "LLM_NAME=qwen3.5:2b-vinhunigpt-8k"}}8k{{end}}{{end}}'
    if ((docker inspect $containers[0] --format $qwenFormat) -eq '8k') {
        $previousCompose += $qwenOverride
    }
    if ($Qwen8k) { $candidateCompose += $qwenOverride }
    docker @candidateCompose config --quiet
    $candidateId = docker image inspect $Candidate --format '{{.Id}}'
    $expectedSchema = docker image inspect $Candidate --format '{{index .Config.Labels "org.vinhunigpt.database.revision"}}'
    if (!$expectedSchema -or $expectedSchema -eq '<no value>') { $expectedSchema = $academicSchema }
    if ($expectedSchema -notin @($academicSchema, $graphSchema)) { throw 'Unexpected candidate schema label.' }
    if ($beforeSchema -eq $graphSchema -and $expectedSchema -ne $graphSchema) { throw 'Candidate predates the current graph schema.' }
    $previousImages = @(docker inspect @containers --format '{{.Image}}' | Select-Object -Unique)
    $mountTemplate = '{{range .Mounts}}{{println .Type .Name .Destination}}{{end}}'
    $mounts = @(docker inspect @containers --format $mountTemplate)
    Stop-PilotForMaintenance $containers[0] $containers[1]
    try {
        Use-Image $Candidate
        docker @candidateCompose @restart
        Wait-Pilot $candidateId
        $afterMounts = @(docker inspect @containers --format $mountTemplate)
        foreach ($mount in $mounts) {
            if ($mount.Trim() -and $mount -notin $afterMounts) {
                throw "Missing preexisting mount $mount"
            }
        }
        $afterSchema = docker exec vinhgpt-postgres-1 sh -ec $schema
        if ($afterSchema -ne $expectedSchema) { throw "Expected migration $expectedSchema but found $afterSchema." }
        if ((docker exec vinhgpt-redis-1 redis-cli ping) -ne 'PONG') { throw 'Redis test failed.' }
        docker exec vinhgpt-worker-1 celery -A docsgpt.app.celery inspect ping --timeout 10
        $probe = Get-Content -Raw scripts/vinhunigpt_check_network.py
        $probe | docker exec -i vinhgpt-backend-1 python - --gemini
        $probe | docker exec -i vinhgpt-worker-1 python -
        docker inspect @containers --format '{{.Name}} {{.Image}}'
        Write-Output "2.0 reachable on 7091. PostgreSQL schema $afterSchema."
    } catch {
        $failure = $_
        $currentSchema = docker exec vinhgpt-postgres-1 sh -ec $schema
        if ((docker inspect --format '{{.State.Running}}' $containers[1]) -eq 'true') {
            Stop-PilotForMaintenance $containers[0] $containers[1]
        }
        if ($currentSchema -eq $beforeSchema -and $previousImages.Length -eq 1 -and $previousImages[0] -ne $rollbackId) {
            Use-Image $previousImages[0]
            if ($priorSpeechDirectory) { $env:VINHGPT_STT_MODEL_HOST_DIR = $priorSpeechDirectory }
            docker @previousCompose @restart
            Wait-Pilot $previousImages[0]
            Write-Output 'Previous pilot image restored on 7091.'
        } else {
            $rollbackCompose = @(Rollback-Compose $compose $currentSchema)
            Use-Image $rollback
            docker @rollbackCompose @restart
            Wait-Pilot $rollbackId
            Write-Output 'r27 restored on 7091.'
        }
        throw $failure
    }
} finally {
    $env:VINHGPT_STT_MODEL_HOST_DIR = $previousModel
    Pop-Location
}
