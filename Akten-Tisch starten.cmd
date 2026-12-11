@echo off
rem Startet den Akten-Tisch (falls er noch nicht laeuft) und oeffnet ihn in Edge.
rem Laeuft auf jedem Rechner mit diesem OneDrive: das Programm liegt in app\laufzeit\node.exe.
set NODE=%~dp0app\laufzeit\node.exe
if not exist "%NODE%" set NODE=C:\Entwicklung\nodejs22\node.exe
set ADRESSE=http://127.0.0.1:4811/
if not exist "%NODE%" (
  echo Das Programm fuer den Akten-Tisch fehlt noch auf diesem Rechner.
  echo Bitte in OneDrive den Ordner "A Claude\Apps\E-Akte-Tisch" auf "Immer auf diesem Geraet behalten" stellen
  echo und einen Moment warten, bis er fertig heruntergeladen ist.
  pause
  exit /b 1
)
curl.exe -s -o nul %ADRESSE%api/akten
if errorlevel 1 (
  start "Akten-Tisch (dieses Fenster offen lassen)" /min /d "%~dp0app" "%NODE%" server.mjs
  ping -n 3 127.0.0.1 >nul
)
start "" msedge --app=%ADRESSE%?neu=%RANDOM%%RANDOM%
