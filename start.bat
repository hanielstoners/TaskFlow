@echo off
cd /d "%~dp0"
where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed yet. TaskFlow needs it to run.
  echo.
  echo   1. Go to https://nodejs.org and download the LTS version.
  echo   2. Install it, keeping the default options.
  echo   3. Close this window, then double-click start.bat again.
  goto end
)
if not exist node_modules\concurrently\dist\bin\concurrently.js (
  echo Some files are missing. Finishing setup, please wait...
  call npm install
)
start "" cmd /c "timeout /t 6 >nul & start http://localhost:5173"
call npm run dev
:end
echo.
echo Press any key to close this window.
pause >nul
