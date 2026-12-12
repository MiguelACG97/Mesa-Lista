@echo off
rem Mesa Lista - doble clic para quitar el servidor (no borra tus juegos preparados)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1" -Quitar
