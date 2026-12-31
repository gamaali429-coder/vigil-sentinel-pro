@echo off
cd /d "%~dp0\.."
echo ====================================================================
echo  Vigil Sentinel Pro - Temporary Live Tunnel (Laptop Must Stay ON)
echo ====================================================================
where cloudflared >nul 2>nul
if errorlevel 1 (
  echo [INFO] Installing Cloudflare Tunnel (cloudflared) via winget...
  winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
)
echo [START] Opening public HTTPS link for http://localhost:3000 ...
echo         Press Ctrl+C in this window to shut the link OFF immediately.
echo         (For 24/7 uptime with laptop OFF, deploy using render.yaml!)
echo.
cloudflared tunnel --url http://localhost:3000
pause
