# Points qr-service at this PC's current LAN IP so phones on the same Wi-Fi
# can open scanned QR codes. Run it whenever the IP may have changed (after a
# reboot or a router restart):
#
#   powershell -ExecutionPolicy Bypass -File scripts\phone-ip.ps1
#
# It finds the IPv4 address of the network adapter that carries the default
# route, writes TENANT_WEB_BASE_URL (Oleh-oleh, the ION QR app's /order page
# on port 3005) and PUBLIC_BASE_URL in .env, and restarts qr-service only when
# they changed. Apps listed on the scan page with a LAN web address on this PC
# (http://<ip>:3000/... or :3005/..., set on the console's Apps page) are
# moved to the new address too. Pass -Ip 192.168.x.y to force one.
# reference-app's scripts\lan-login.ps1 runs this too (and sets up phone login).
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
    'TENANT_WEB_BASE_URL' = "http://${Ip}:3005/order"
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

# Apps on the scan page whose web address is one of this PC's apps on an old
# LAN IP (qr-postgres must be running; skipped quietly when it isn't).
$sql = "UPDATE bap_tenants SET web_base_url = regexp_replace(web_base_url, '^http://[0-9.]+:', 'http://${Ip}:') WHERE web_base_url ~ '^http://[0-9.]+:(3000|3005)([/?]|$)' AND web_base_url !~ '^http://${Ip}:'"
Push-Location $root
try {
    $moved = docker compose exec -T qr-postgres psql -U postgres -d qr_db -tAc $sql 2>$null
    if ($LASTEXITCODE -eq 0 -and ($moved -join " ") -match 'UPDATE ([1-9][0-9]*)') { Write-Host "Moved $($Matches[1]) app web address(es) to $Ip." }
} catch { } finally { Pop-Location }

if (-not $changed) {
    Write-Host "LAN IP is still $Ip; nothing to change."
    exit 0
}

[System.IO.File]::WriteAllLines($envFile, [string[]]$lines)
Write-Host "LAN IP is now $Ip; updated .env. Restarting qr-service..."
Push-Location $root
try { docker compose up -d qr-service } finally { Pop-Location }
Write-Host "Done. Reopen the packet in the console for a fresh QR (printed/downloaded ones keep the old IP)."
