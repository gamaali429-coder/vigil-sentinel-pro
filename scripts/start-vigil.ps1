param(
  [ValidateSet("https", "http")]
  [string]$Mode = "https"
)

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location -Path $Root

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host " Vigil Sentinel Pro - Unified Launcher ($($Mode.ToUpper()))" -ForegroundColor Cyan
Write-Host " Workspace: $Root" -ForegroundColor DarkGray
Write-Host "=================================================================" -ForegroundColor Cyan

function Clear-Port {
  param([int]$Port)
  $pidsToKill = New-Object System.Collections.Generic.HashSet[int]

  try {
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
      if ($c.OwningProcess -gt 4) { [void]$pidsToKill.Add([int]$c.OwningProcess) }
    }
  } catch {}

  try {
    $netstatLines = netstat -ano -p tcp | Select-String ":$Port\s+.*LISTENING\s+(\d+)"
    foreach ($m in $netstatLines) {
      $val = $m.Matches[0].Groups[1].Value
      if ($val -match '^\d+$') {
        $p = [int]$val
        if ($p -gt 4) { [void]$pidsToKill.Add($p) }
      }
    }
  } catch {}

  foreach ($pidVal in $pidsToKill) {
    Write-Host "[CLEANUP] Stopping stale process PID $pidVal on port $Port..." -ForegroundColor Yellow
    try { Stop-Process -Id $pidVal -Force -ErrorAction SilentlyContinue } catch {}
  }
}

Write-Host "[1/4] Clearing stale processes on ports 3000, 3001, and 8001..." -ForegroundColor Cyan
Clear-Port -Port 3000
Clear-Port -Port 3001
Clear-Port -Port 8001
if (Test-Path ".next\dev\lock") {
  Remove-Item ".next\dev\lock" -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Milliseconds 600

Write-Host "[2/4] Checking .env secrets and Python interpreter (.venv312)..." -ForegroundColor Cyan
if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[SETUP] Created .env from .env.example" -ForegroundColor Yellow
}
if (Test-Path "scripts\init-secrets.mjs") {
  $nodeExe = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeExe) {
    & $nodeExe.Source scripts\init-secrets.mjs | Out-Null
  } else {
    Write-Host "[WARN] Node.js not found on PATH; skipping init-secrets.mjs." -ForegroundColor Yellow
  }
}

# Standardized on .venv312 (matches .vscode/settings.json python.defaultInterpreterPath)
$PythonExe = $null
if (Test-Path "$Root\.venv312\Scripts\python.exe") {
  $PythonExe = "$Root\.venv312\Scripts\python.exe"
} elseif (Test-Path "$Root\.venv\Scripts\python.exe") {
  Write-Host "[WARN] .venv312 missing; falling back to .venv\Scripts\python.exe." -ForegroundColor Yellow
  $PythonExe = "$Root\.venv\Scripts\python.exe"
} else {
  $cmdPy = Get-Command python -ErrorAction SilentlyContinue
  if ($cmdPy) { $PythonExe = $cmdPy.Source }
}

if (-not $PythonExe) {
  Write-Host "[WARN] Python virtual environment (.venv312) not found. Run setup.bat first." -ForegroundColor Yellow
} else {
  Write-Host "      Using Python: $PythonExe" -ForegroundColor DarkGray
  Write-Host "[3/4] Starting Python Vision Bridge on http://127.0.0.1:8001 ..." -ForegroundColor Cyan
  $bridgeCmd = "cd /d `"$Root`" && `"$PythonExe`" vision_service\vision_bridge_server.py --host 127.0.0.1 --port 8001"
  Start-Process -FilePath "cmd.exe" -ArgumentList "/k", $bridgeCmd -WindowStyle Normal | Out-Null

  Write-Host "      Waiting for AI Engine (port 8001) to become ready..." -ForegroundColor DarkGray
  $ready = $false
  for ($i = 0; $i -lt 35; $i++) {
    try {
      $req = [System.Net.WebRequest]::Create("http://127.0.0.1:8001/health")
      $req.Proxy = $null
      $req.Timeout = 1500
      $resp = $req.GetResponse()
      if ([int]$resp.StatusCode -eq 200) {
        $resp.Close()
        $ready = $true
        break
      }
      $resp.Close()
    } catch {}
    Start-Sleep -Seconds 1
  }
  if ($ready) {
    Write-Host "      [OK] Python Vision Bridge is ONLINE on port 8001!" -ForegroundColor Green
  } else {
    Write-Host "      [INFO] Vision Bridge is still loading models; the dashboard will auto-reconnect every 4s." -ForegroundColor Yellow
  }
}

$lanIp = "localhost"
try {
  $ipObj = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.InterfaceAlias -notlike "*Loopback*" } |
    Select-Object -First 1
  if ($ipObj) { $lanIp = $ipObj.IPAddress }
} catch {}

# Resolve local Next.js CLI binary directly so missing global PATH never causes "not recognized"
$NextBin = Join-Path $Root "node_modules\.bin\next.cmd"
function Invoke-Next {
  param([string[]]$NextArgs)
  if (Test-Path $NextBin) {
    & $NextBin @NextArgs
  } else {
    npx next @NextArgs
  }
}

if ($Mode -eq "https") {
  Write-Host "[4/4] Starting Next.js HTTPS server pinned to port 3000 ..." -ForegroundColor Cyan
  Write-Host ""
  Write-Host "  Laptop URL:  https://localhost:3000" -ForegroundColor Green
  Write-Host "  Phone URL:   https://${lanIp}:3000  (tap Advanced -> Proceed on phone)" -ForegroundColor Green
  Write-Host "  AI Engine:   http://127.0.0.1:8001/health" -ForegroundColor DarkGray
  Write-Host "  Tip: Use Quick Demo Login on /login for instant 1-click access!" -ForegroundColor Cyan
  Write-Host ""
  Invoke-Next @("dev", "-H", "0.0.0.0", "-p", "3000", "--experimental-https")
  if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "[WARN] HTTPS certificate setup failed or exited (code $LASTEXITCODE)." -ForegroundColor Yellow
    Write-Host "       Falling back gracefully to HTTP on http://localhost:3000 ..." -ForegroundColor Yellow
    Write-Host "       (Laptop webcam works on http://localhost:3000; phone QR needs HTTPS.)" -ForegroundColor DarkGray
    Write-Host ""
    Invoke-Next @("dev", "-H", "0.0.0.0", "-p", "3000")
  }
} else {
  Write-Host "[4/4] Starting Next.js HTTP server pinned to port 3000 ..." -ForegroundColor Cyan
  Write-Host ""
  Write-Host "  Laptop URL:  http://localhost:3000" -ForegroundColor Green
  Write-Host "  Network URL: http://${lanIp}:3000" -ForegroundColor Green
  Write-Host "  AI Engine:   http://127.0.0.1:8001/health" -ForegroundColor DarkGray
  Write-Host "  Tip: Use Quick Demo Login on /login for instant 1-click access!" -ForegroundColor Cyan
  Write-Host ""
  if (Test-Path ".next\BUILD_ID") {
    Invoke-Next @("start", "-H", "0.0.0.0", "-p", "3000")
  } else {
    Invoke-Next @("dev", "-H", "0.0.0.0", "-p", "3000")
  }
}
