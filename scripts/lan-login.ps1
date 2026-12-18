# Local only: lets a phone on the same Wi-Fi use this PC's apps, login
# included. Run it once, and again whenever the PC's Wi-Fi IP changes:
#
#   powershell -ExecutionPolicy Bypass -File scripts\lan-login.ps1
#
# It finds this PC's LAN IP (or takes -Ip 192.168.x.y), then:
#   1. turns on the zitadel-lan proxy (COMPOSE_PROFILES=lan) and the apps'
#      LAN login (LAN_LOGIN_PORT=8091) in .env;
#   2. registers http://<ip>:3002/callback (and the logout address) on
#      landing-page's Zitadel app, dropping older LAN IPs' entries;
#   3. starts zitadel-lan and restarts landing-page and the buyer app;
#   4. runs ion-qr-code's scripts\phone-ip.ps1, which points the QR codes and
#      the scan page's apps at the same IP.
# Nothing here is for the cloud; .env is not committed.
param([string]$Ip)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'
$lanPort = '8091'

if (-not $Ip) {
    $route = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' |
        Sort-Object { $_.RouteMetric + $_.InterfaceMetric } |
        Select-Object -First 1
    if (-not $route) { throw 'No network connection found (no default route).' }
    $Ip = (Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex |
        Where-Object { $_.IPAddress -notlike '169.254.*' } |
        Select-Object -First 1).IPAddress
    if (-not $Ip) { throw "No IPv4 address on interface $($route.InterfaceAlias)." }
}
Write-Host "LAN IP: $Ip"

# 1. .env, keeping its line endings and every other line as it is.
$raw = [System.IO.File]::ReadAllText($envFile)
$nl = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
$lines = [System.Collections.Generic.List[string]]($raw -split "`r?`n")
if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') { $lines.RemoveAt($lines.Count - 1) }

function Set-EnvLine([string]$key, [scriptblock]$value) {
    $i = $lines.FindIndex([Predicate[string]] { param($l) $l -match "^$key=" })
    $old = if ($i -ge 0) { $lines[$i].Substring($key.Length + 1) } else { $null }
    $new = & $value $old
    if ($i -ge 0) { $lines[$i] = "$key=$new" } else { $lines.Add("$key=$new") }
}
Set-EnvLine 'LAN_LOGIN_PORT' { param($old) $lanPort }
Set-EnvLine 'COMPOSE_PROFILES' {
    param($old)
    $profiles = @(if ($old) { $old -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ } })
    if ($profiles -notcontains 'lan') { $profiles += 'lan' }
    $profiles -join ','
}
[System.IO.File]::WriteAllText($envFile, ($lines -join $nl) + $nl)
Write-Host ".env: LAN_LOGIN_PORT=$lanPort, COMPOSE_PROFILES includes lan."

# 2. Zitadel: landing-page's app accepts the LAN callback and logout address.
$patFile = Join-Path $root '.zitadel-machinekey\pat.txt'
$clientId = ($lines | Where-Object { $_ -match '^ZITADEL_CLIENT_ID=' } | Select-Object -First 1) -replace '^ZITADEL_CLIENT_ID=', ''
if (-not (Test-Path $patFile) -or -not $clientId) { throw 'Zitadel is not set up yet: run scripts/setup-zitadel.sh first.' }
$headers = @{
    Authorization              = "Bearer $((Get-Content $patFile -Raw).Trim())"
    'Connect-Protocol-Version' = '1'
}
$api = 'http://localhost:8090/zitadel.application.v2.ApplicationService'
$apps = Invoke-RestMethod -Method Post -Uri "$api/ListApplications" -Headers $headers -ContentType 'application/json' -Body '{}'
$app = $apps.applications | Where-Object { $_.oidcConfiguration.clientId -eq $clientId } | Select-Object -First 1
if (-not $app) { throw "No Zitadel application with client ID $clientId." }

# Entries for other LAN IPs (an old Wi-Fi address) are dropped.
$otherLan = '^http://(\d{1,3}\.){3}\d{1,3}:3002(/.*)?$'
function Merge-Uris($current, [string[]]$want) {
    $keep = @($current | Where-Object { $_ -and ($_ -notmatch $otherLan) })
    [string[]]($keep + $want | Select-Object -Unique)
}
$redirects = Merge-Uris $app.oidcConfiguration.redirectUris @("http://${Ip}:3002/callback")
$logouts = Merge-Uris $app.oidcConfiguration.postLogoutRedirectUris @("http://${Ip}:3002", "http://${Ip}:3002/")
$same = (@($app.oidcConfiguration.redirectUris) -join ' ') -eq ($redirects -join ' ') -and
        (@($app.oidcConfiguration.postLogoutRedirectUris) -join ' ') -eq ($logouts -join ' ')
if ($same) {
    Write-Host 'Zitadel: the LAN login address is already registered.'
} else {
    $body = @{
        applicationId     = $app.applicationId
        projectId         = $app.projectId
        oidcConfiguration = @{ redirectUris = $redirects; postLogoutRedirectUris = $logouts }
    } | ConvertTo-Json -Depth 5
    Invoke-RestMethod -Method Post -Uri "$api/UpdateApplication" -Headers $headers -ContentType 'application/json' -Body $body | Out-Null
    Write-Host "Zitadel: registered http://${Ip}:3002/callback."
}

# 3. The proxy, and the apps that read LAN_LOGIN_PORT.
Push-Location $root
try { docker compose up -d zitadel-lan landing-page frontend } finally { Pop-Location }

# 4. QR codes and the scan page.
$phoneIp = Join-Path $root 'ion-qr-code\scripts\phone-ip.ps1'
if (Test-Path $phoneIp) { & $phoneIp -Ip $Ip }

Write-Host ''
Write-Host "Done. On the phone (same Wi-Fi): buyer app http://${Ip}:3000, login http://${Ip}:3002."
