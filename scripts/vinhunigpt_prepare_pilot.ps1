#Requires -Version 7.4
param(
    [Parameter(Mandatory)][string] $Candidate,
    [ValidateRange(5, 60)][int] $KeepAliveMinutes = 20
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

function Test-LocalDocker {
    try {
        $null = docker version --format '{{.Server.Version}}' 2>$null
        return $LASTEXITCODE -eq 0
    } catch { return $false }
}

if (!(Test-LocalDocker)) {
    $docker = Get-Command docker -CommandType Application
    $desktop = Join-Path (Split-Path (Split-Path (Split-Path $docker.Source))) 'Docker Desktop.exe'
    if (!(Test-Path -LiteralPath $desktop -PathType Leaf)) { throw 'Docker Desktop was not found.' }
    if (!(Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue)) {
        Start-Process -FilePath $desktop -WindowStyle Hidden
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    do {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'Docker Desktop did not become ready.' }
        Start-Sleep -Seconds 2
    } until (Test-LocalDocker)
}

$expected = docker image inspect --format '{{.Id}}' $Candidate
$services = 'vinhgpt-backend-1', 'vinhgpt-worker-1'
$images = @(docker inspect --format '{{.Image}}' @services)
if ($images.Count -ne 2 -or @($images | Where-Object { $_ -ne $expected }).Count -gt 0) {
    throw 'The existing pilot containers do not match the requested image.'
}

$pilot = 'http://127.0.0.1:7091'
$deadline = [DateTime]::UtcNow.AddSeconds(60)
while ($true) {
    try {
        $page = Invoke-WebRequest -Uri $pilot -NoProxy -TimeoutSec 4
        if ($page.StatusCode -eq 200) { break }
    } catch { }
    if ([DateTime]::UtcNow -ge $deadline) { throw 'The local pilot failed its HTTP startup check.' }
    Start-Sleep -Seconds 2
}

$model = docker inspect --format '{{range .Config.Env}}{{if eq (index (split . "=") 0) "LLM_NAME"}}{{index (split . "=") 1}}{{end}}{{end}}' $services[0]
if ($model -notmatch '^qwen[0-9.]+:[A-Za-z0-9.-]+$') { throw 'The pilot local model could not be determined.' }

$ollama = 'http://127.0.0.1:11434'
$models = Invoke-RestMethod -Uri "$ollama/api/tags" -NoProxy -TimeoutSec 10
if ($model -notin $models.models.name) { throw 'The configured model is not installed in local Ollama.' }

$watch = [Diagnostics.Stopwatch]::StartNew()
$payload = @{ model = $model; stream = $false; keep_alive = "${KeepAliveMinutes}m" } | ConvertTo-Json -Compress
$loaded = Invoke-RestMethod -Uri "$ollama/api/generate" -NoProxy -Method Post -ContentType 'application/json' `
    -Body $payload -TimeoutSec 120
if (!$loaded.done) { throw 'Ollama did not confirm the local preload.' }
$active = Invoke-RestMethod -Uri "$ollama/api/ps" -NoProxy -TimeoutSec 8
if ($model -notin $active.models.name) { throw 'The configured Qwen model is not resident after preloading.' }

[pscustomobject]@{
    Web = $pilot
    Image = $expected
    Model = $model
    PreloadMs = $watch.ElapsedMilliseconds
    KeepAliveMinutes = $KeepAliveMinutes
}
