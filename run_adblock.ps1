<#
  Launch a clean (not-logged-in) Edge with remote debugging and start the
  persistent YouTube ad blocker against it.

  Usage:
    powershell -ExecutionPolicy Bypass -File run_adblock.ps1
    powershell -ExecutionPolicy Bypass -File run_adblock.ps1 -Port 9333 -Verify "https://www.youtube.com/watch?v=dQw4w9WgXcQ"

  Keep the window open: the blocker only works while the Python process runs.
#>
param(
  [int]$Port = 9333,
  [string]$Verify = "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  [string]$Edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
  [string]$Python = "python"
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (Test-Path $Edge)) {
  $alt = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
  if (Test-Path $alt) { $Edge = $alt } else { throw "Edge not found; pass -Edge <path>" }
}

$profile = Join-Path $env:TEMP ("edge-adblock-" + [guid]::NewGuid().ToString("N").Substring(0,8))
New-Item -ItemType Directory -Force -Path $profile | Out-Null
Write-Host "[*] clean profile: $profile"

$args = @(
  "--remote-debugging-port=$Port",
  "--user-data-dir=$profile",
  "--no-first-run","--no-default-browser-check","--disable-sync",
  "about:blank"
)
Start-Process -FilePath $Edge -ArgumentList $args | Out-Null
Write-Host "[*] launched Edge on debug port $Port"

# wait for the debug endpoint and grab a page target's websocket URL
$ws = $null
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 500
  try {
    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json" -TimeoutSec 2
    $page = $targets | Where-Object { $_.type -eq "page" } | Select-Object -First 1
    if ($page) { $ws = $page.webSocketDebuggerUrl; break }
  } catch { }
}
if (-not $ws) { throw "could not reach CDP endpoint on port $Port" }
Write-Host "[*] page ws: $ws"

$log = Join-Path $here "adblock.log"
& $Python -I (Join-Path $here "yt_adblock.py") $ws "--verify" $Verify "--log" $log
