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
echo.
echo  Open in browser  : http://localhost:3000
echo  Control Email    : organizer@vigilai.pro
echo  Control Password : VSP-mQxYre7DjRLF
echo  View Email       : viewer@vigilai.pro
echo  View Password    : VSP-kR7nP2wX9qLm
echo  Access Scope     : Control & View Roles Only (Admin Excluded)
echo  Watermark ID     : VSP-GRADE-AEE022B490F5
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-vigil.ps1" -Mode http
pause
