@echo off
cd /d "%~dp0"
echo ====================================================================
echo  Vigil Sentinel Pro - Grading & Evaluation Setup
echo ====================================================================
if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo [SETUP] Created .env from .env.example
  echo         If your PostgreSQL password differs, edit DATABASE_URL in .env.
)
node scripts\init-secrets.mjs
echo [1/4] Installing Node.js dependencies...
call npm install
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)
echo [2/4] Pushing database schema to PostgreSQL (creates all tables)...
call npx drizzle-kit push --force
if errorlevel 1 (
  echo [ERROR] drizzle-kit push failed. Verify PostgreSQL is running and DATABASE_URL in .env is correct.
  pause
  exit /b 1
)
echo [3/4] Installing Python Vision Bridge dependencies...
if exist ".venv312\Scripts\python.exe" (
  ".venv312\Scripts\python.exe" -m pip install -r vision_service\requirements.txt
) else (
  python -m pip install -r vision_service\requirements.txt
)
echo [4/4] Activating Control evaluation account...
node scripts\seed-eval-account.mjs
echo.
echo Setup complete! Double-click start-evaluation.bat to launch.
pause
