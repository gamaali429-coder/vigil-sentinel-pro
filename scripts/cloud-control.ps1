param(
  [ValidateSet("status", "on", "off", "resume", "suspend")]
  [string]$Action = "status",
  [string]$ApiKey = "",
  [string]$ServiceId = ""
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $Root ".env"

function Get-EnvValue {
  param([string]$Key)
  $existing = [Environment]::GetEnvironmentVariable($Key)
  if ($existing) { return $existing.Trim() }
  if (Test-Path $EnvFile) {
    foreach ($line in Get-Content $EnvFile) {
      $s = $line.Trim()
      if (-not $s -or $s.StartsWith("#") -or -not $s.Contains("=")) { continue }
      $idx = $s.IndexOf("=")
      if ($s.Substring(0, $idx).Trim() -eq $Key) {
        return $s.Substring($idx + 1).Trim().Trim('"').Trim("'")
      }
    }
  }
  return ""
}

if (-not $ApiKey) { $ApiKey = Get-EnvValue -Key "RENDER_API_KEY" }
if (-not $ServiceId) { $ServiceId = Get-EnvValue -Key "RENDER_SERVICE_ID" }

if (-not $ApiKey -or -not $ServiceId) {
  Write-Host "=================================================================" -ForegroundColor Yellow
  Write-Host " Vigil Sentinel Pro - 24/7 Cloud ON/OFF Controller (Render API)" -ForegroundColor Yellow
  Write-Host "=================================================================" -ForegroundColor Yellow
  Write-Host "Add these two lines to your local .env (NEVER commit them to GitHub):"
  Write-Host "  RENDER_API_KEY=rnd_xxxxxxxxxxxxxxxxx" -ForegroundColor Cyan
  Write-Host "  RENDER_SERVICE_ID=srv-xxxxxxxxxxxxxxxxx" -ForegroundColor Cyan
  Write-Host ""
  Write-Host "Or pass them directly:"
  Write-Host "  .\scripts\cloud-control.ps1 -Action off -ApiKey rnd_... -ServiceId srv_..." -ForegroundColor DarkGray
  Write-Host "  .\scripts\cloud-control.ps1 -Action on  -ApiKey rnd_... -ServiceId srv_..." -ForegroundColor DarkGray
  exit 1
}

$Headers = @{
  Authorization = "Bearer $ApiKey"
  Accept        = "application/json"
}
$Base = "https://api.render.com/v1/services/$ServiceId"

switch ($Action) {
  "status" {
    $svc = Invoke-RestMethod -Uri $Base -Method Get -Headers $Headers
    $state = if ($svc.suspended -eq "suspended") { "OFF (SUSPENDED)" } else { "ONLINE (LIVE 24/7)" }
    $color = if ($svc.suspended -eq "suspended") { "Yellow" } else { "Green" }
    Write-Host "[STATUS] $($svc.name): $state" -ForegroundColor $color
    Write-Host "         URL: $($svc.serviceDetails.url)" -ForegroundColor Cyan
  }
  { $_ -in @("off", "suspend") } {
    Invoke-RestMethod -Uri "$Base/suspend" -Method Post -Headers $Headers | Out-Null
    Write-Host "[OFF] Cloud website SUSPENDED immediately. Nobody can access it until you turn it back ON." -ForegroundColor Yellow
  }
  { $_ -in @("on", "resume") } {
    Invoke-RestMethod -Uri "$Base/resume" -Method Post -Headers $Headers | Out-Null
    Write-Host "[ON] Cloud website RESUMED. It stays online 24/7 even when your IDE, internet, and laptop are turned OFF." -ForegroundColor Green
  }
}
