@echo off
rem Mesa Lista - doble clic: comprueba si este ordenador llega a Gemini
where node >nul 2>nul
if errorlevel 1 ( echo No encuentro Node.js. Ejecuta primero INSTALAR.bat & pause & exit /b )
node "%~dp0diagnostico.js"
echo.
pause
