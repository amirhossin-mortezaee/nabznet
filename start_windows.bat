@echo off
chcp 65001 >nul
title نبض نت — مدیریت هوشمند حجم اینترنت
cd /d "%~dp0"

where node >nul 2>&1
if %errorlevel%==0 (
  echo در حال راه‌اندازی سرور زنده نبض نت...
  start "" /min cmd /c "timeout /t 1 /nobreak >nul & start http://localhost:8765"
  node server.js
) else (
  echo Node.js پیدا نشد؛ نسخه وب آفلاین باز می‌شود.
  echo برای پایش زنده سرعت و همگام‌سازی موبایل، Node.js را از nodejs.org نصب کنید.
  start "" "%~dp0web\index.html"
)
pause
