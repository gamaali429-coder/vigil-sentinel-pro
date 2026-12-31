@echo off
cd /d "%~dp0"
echo ====================================================================
echo  Vigil Sentinel Pro - Supervisor Grading & Live Evaluation
echo ====================================================================
node scripts\verify-manifest.mjs
if errorlevel 1 (
  echo [BLOCKED] Startup stopped because package files were altered.
  pause
  exit /b 5
)
set DISABLE_QUICK_DEMO_LOGIN=true
echo.
echo  Open in browser : http://localhost:3000
echo  Control Email   : organizer@vigilai.pro
echo  Control Password: VSP-mQxYre7DjRLF
echo  Access Scope    : Control Role Only (Admin Quick Login Disabled)
echo  Watermark ID    : VSP-GRADE-AEE022B490F5
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-vigil.ps1" -Mode http
pause
