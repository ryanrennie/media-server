@echo off
cd /d "%~dp0"

call pm2 describe local-media-server >nul 2>&1
if %errorlevel%==0 (
    call pm2 restart local-media-server
) else (
    call pm2 start server.js --name local-media-server --cwd "%~dp0." --max-memory-restart 1G
)

call pm2 save
call pm2 list
pause