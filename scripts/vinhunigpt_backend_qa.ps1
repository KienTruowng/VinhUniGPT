#Requires -Version 7.4
param(
    [string] $Image = 'vinhgpt-final-test:complete',
    [ValidateRange(1, 3)][int] $Workers = 2,
    [string[]] $Tests = @(),
    [string] $Checkout = (Split-Path -Parent $PSScriptRoot),
    [switch] $CleanCheckout
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$repo = Split-Path -Parent $PSScriptRoot
$source = (Resolve-Path -LiteralPath $Checkout -ErrorAction Stop).Path
if (!(Test-Path -LiteralPath (Join-Path $source 'pytest.ini') -PathType Leaf)) {
    throw "QA checkout must contain pytest.ini: $source"
}
if ($CleanCheckout -and ($source -eq $repo -or (Test-Path -LiteralPath (Join-Path $source '.env')))) {
    throw 'CleanCheckout requires a separate snapshot without a .env file'
}
New-Item -ItemType Directory -Force (Join-Path $source 'temp') | Out-Null
$qaDir = Join-Path $repo 'temp/vinhunigpt-backend-qa'
New-Item -ItemType Directory -Force $qaDir | Out-Null
$emptyConfig = Join-Path $qaDir 'pytest.env'
[IO.File]::WriteAllText($emptyConfig, '')
$qaJwtSecret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))

$command = @('python', '-m', 'pytest', '-q', '-p', 'no:cacheprovider')
if ($Tests.Count) { $command += $Tests }
else { $command += @('-n', $Workers) }

$dockerArgs = @('run', '--rm', '--init', '--network', 'none',
    '--mount', "type=bind,source=$source,destination=/work,readonly",
    '--tmpfs', '/work/temp:rw,mode=1777', '-w', '/work',
    '-e', 'PYTHONDONTWRITEBYTECODE=1', '-e', "JWT_SECRET_KEY=$qaJwtSecret")
$unset = @('-u', 'DOCSGPT_HOME')
if ($CleanCheckout) {
    $unset += @('-u', 'DOCSGPT_ENV_FILE')
} else {
    $dockerArgs += @('--mount', "type=bind,source=$emptyConfig,destination=/qa-test.env,readonly",
        '-e', 'DOCSGPT_ENV_FILE=/qa-test.env')
}

# A clean snapshot exercises default config discovery. On a live checkout, mask the pilot's .env.
docker @dockerArgs --entrypoint env $Image @unset @command
