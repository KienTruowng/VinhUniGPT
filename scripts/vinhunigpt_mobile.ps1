[CmdletBinding()]
param(
    [ValidateSet('Start', 'DevClient', 'Gateway', 'Addresses', 'CheckLan')]
    [string] $Action = 'Start',
    [string] $Bind,
    [string] $Phone,
    [string] $Certificate,
    [string] $Key,
    [ValidateRange(1024, 65535)] [int] $Port = 8443
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Parent $PSScriptRoot
if ($Action -eq 'Addresses') {
    Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } |
        Select-Object InterfaceAlias, @{Name='IPv4';Expression={$_.IPv4Address.IPAddress}}
    return
}
if ($Action -eq 'CheckLan') {
    if (!$Bind -or !$Phone -or !$Certificate -or !$Key -or $Bind -eq $Phone) {
        throw 'Specify distinct Windows and iPhone addresses, plus the TLS certificate and key.'
    }
    $localAddresses = @(Get-NetIPAddress -AddressFamily IPv4 | Select-Object -ExpandProperty IPAddress)
    if ($Bind -notin $localAddresses) {
        throw 'The selected gateway address is not assigned to Windows.'
    }
    if (!(Test-Path -LiteralPath $Certificate -PathType Leaf) -or !(Test-Path -LiteralPath $Key -PathType Leaf)) {
        throw 'The certificate or key file is missing.'
    }
    $certificateInfo = [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPemFile(
        (Resolve-Path -LiteralPath $Certificate).Path, (Resolve-Path -LiteralPath $Key).Path
    )
    try {
        $now = Get-Date
        if ($now -lt $certificateInfo.NotBefore -or $now -gt $certificateInfo.NotAfter) {
            throw 'The TLS certificate is outside its validity period.'
        }
        if (!$certificateInfo.MatchesHostname($Bind, $false, $false)) {
            throw 'The TLS certificate SAN does not match the gateway IPv4 address.'
        }
        $probe = Invoke-WebRequest 'http://127.0.0.1:7091/' -TimeoutSec 15 -NoProxy
        if ($probe.StatusCode -ne 200) { throw 'The pilot API is unavailable on loopback port 7091.' }
        [pscustomobject] @{
            GatewayURL = "https://${Bind}:$Port"
            AllowedPeer = $Phone
            CertificateValidUntil = $certificateInfo.NotAfter.ToString('yyyy-MM-dd')
            BackendHTTP = $probe.StatusCode
        }
    } finally {
        $certificateInfo.Dispose()
    }
    return
}

$env:EXPO_NO_TELEMETRY = '1'
if (!$env:EXPO_NO_DEV_MENU) { $env:EXPO_NO_DEV_MENU = '1' }
$env:npm_config_cache = Join-Path $root 'temp/mobile-npm-cache'
Push-Location (Join-Path $root 'mobile')
try {
    switch ($Action) {
        'Start' { npm run start }
        'DevClient' { npm run start:dev-client }
        'Gateway' {
            if (!$Bind -or !$Phone -or !$Certificate -or !$Key) {
                throw 'Gateway requires Bind, Phone, Certificate and Key.'
            }
            node scripts/gateway.mjs --bind $Bind --peer $Phone --cert $Certificate --key $Key --port $Port
        }
    }
} finally {
    Pop-Location
}
