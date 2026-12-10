# Points qr-service at this PC's current LAN IP so phones on the same Wi-Fi
# can open scanned QR codes. Run it whenever the IP may have changed (after a
# reboot or a router restart):
#
#   powershell -ExecutionPolicy Bypass -File scripts\phone-ip.ps1
#
# It finds the IPv4 address of the network adapter that carries the default
# route, writes TENANT_WEB_BASE_URL and PUBLIC_BASE_URL in .env, and restarts
# qr-service only when the address changed. Pass -Ip 192.168.x.y to force one.
param([string]$Ip)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'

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

$want = @{
    'TENANT_WEB_BASE_URL' = "http://${Ip}:3000"
    'PUBLIC_BASE_URL'     = "http://${Ip}:8088"
}

$lines = @()
if (Test-Path $envFile) { $lines = @(Get-Content $envFile) }
$changed = $false
foreach ($key in $want.Keys) {
    $line = "$key=$($want[$key])"
    $i = [array]::FindIndex([string[]]$lines, [Predicate[string]] { param($l) $l -match "^$key=" })
    if ($i -ge 0) {
        if ($lines[$i] -ne $line) { $lines[$i] = $line; $changed = $true }
    } else {
        $lines += $line; $changed = $true
    }
}

if (-not $changed) {
    Write-Host "LAN IP is still $Ip; nothing to change."
    exit 0
}

[System.IO.File]::WriteAllLines($envFile, [string[]]$lines)
Write-Host "LAN IP is now $Ip; updated .env. Restarting qr-service..."
Push-Location $root
try { docker compose up -d qr-service } finally { Pop-Location }
Write-Host "Done. Reopen the packet in the console for a fresh QR (printed/downloaded ones keep the old IP)."
