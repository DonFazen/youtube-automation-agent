@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node >nul 2>&1 || goto missing
where npm >nul 2>&1 || goto missing
if /i "%~1"=="--check" (
  call npm run studio -- --check
) else (
  call npm run studio
)
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo Install Node.js 24 with npm, then run this launcher again.
:failed
popd
if /i "%~1"=="--check" exit /b 1
pause
exit /b 1
