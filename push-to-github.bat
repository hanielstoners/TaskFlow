@echo off
cd /d "%~dp0"
where git >nul 2>nul
if errorlevel 1 (
  echo Git is not installed. Get it from https://git-scm.com/download/win , install it, then run this again.
  goto end
)
echo Pushing TaskFlow to https://github.com/hanielstoners/TaskFlow.git
echo If a sign-in window appears, log in to GitHub there.
echo.
git remote remove origin >nul 2>nul
git remote add origin https://github.com/hanielstoners/TaskFlow.git
git branch -M main
git push -u origin main
echo.
echo If you see "rejected" above, the GitHub repo is not empty. Tell Claude and paste the message.
:end
echo.
echo Press any key to close this window.
pause >nul
