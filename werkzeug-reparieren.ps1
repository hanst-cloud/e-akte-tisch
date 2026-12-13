# E-Akte-Tisch prüfen und neu einrichten (Doppelklick auf „E-Akte-Tisch reparieren.cmd“).
# Schreibt das Ergebnis nach „Pruefung\<RECHNER> <Zeit>.txt“ in diesem OneDrive-Ordner, damit Claude es auf dem
# anderen Rechner lesen kann. Enthält keine Akteninhalte (nur Pfade, Programme, Startmeldungen). Angelegt 13.12.2026.
$ErrorActionPreference = 'Continue'
$hier = Split-Path -Parent $MyInvocation.MyCommand.Path
$ziel = 'C:\Entwicklung\E-Akte-Tisch-Programm'
$zeilen = New-Object System.Collections.Generic.List[string]
function Notiere($t) { $zeilen.Add([string]$t); Write-Host $t }
function Port { Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 }

Write-Host ''
Write-Host 'E-Akte-Tisch wird geprüft und neu eingerichtet. Bitte dieses Fenster offen lassen (etwa 1 Minute).' -ForegroundColor Yellow
Write-Host ''
Notiere "Rechner: $env:COMPUTERNAME   Zeit: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
Notiere '--- Vorher ---'
Notiere "Programmordner da: $(Test-Path $ziel)   node.exe da: $(Test-Path "$ziel\app\laufzeit\node.exe")   server.mjs da: $(Test-Path "$ziel\app\server.mjs")"
Notiere "im-hintergrund-starten.ps1 da: $(Test-Path "$ziel\im-hintergrund-starten.ps1")   Startdatei da: $(Test-Path "$ziel\E-Akte-Tisch starten.cmd")"
try {
  $sh = New-Object -ComObject WScript.Shell
  $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'E-Akte-Tisch.lnk'
  if (Test-Path $lnk) { Notiere "Verknüpfung zeigt auf: $($sh.CreateShortcut($lnk).TargetPath)" } else { Notiere "Verknüpfung fehlt: $lnk" }
  $auto = Join-Path ([Environment]::GetFolderPath('Startup')) 'E-Akte-Tisch (Hintergrund).lnk'
  Notiere "Autostart da: $(Test-Path $auto)"
} catch { Notiere "Verknüpfung prüfen: $($_.Exception.Message)" }
$p = Port
if ($p) { $pr = Get-Process -Id $p.OwningProcess -ErrorAction SilentlyContinue; Notiere "Port 4811 belegt von: $($pr.Path) (gestartet $($pr.StartTime))" }
else { Notiere 'Port 4811: nichts läuft' }
$haenger = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'im-hintergrund-starten|oeffnen\.ps1' }
foreach ($h in $haenger) { Notiere "Startskript läuft noch: PID $($h.ProcessId), seit $($h.CreationDate)" }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  ForEach-Object { Notiere "node.exe läuft: $($_.ExecutablePath)  seit $($_.CreationDate)" }
$edge = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe' -ErrorAction SilentlyContinue).'(default)'
Notiere "Edge: $edge"
Notiere "R: da: $(Test-Path 'R:\')   E-Akte-Tisch auf R: da: $(Test-Path 'R:\Dokumente\Kanzlei\E-Akte-Tisch')   OneDriveCommercial: $env:OneDriveCommercial"
if (Test-Path "$ziel\app\laufzeit\node.exe") { Notiere "node -v: $(& "$ziel\app\laufzeit\node.exe" -v 2>&1)" }

# Hängende Startskripte beenden (nur unsere eigenen)
foreach ($h in $haenger) { Stop-Process -Id $h.ProcessId -Force -ErrorAction SilentlyContinue }

Notiere '--- Neu einrichten ---'
& powershell -NoProfile -ExecutionPolicy Bypass -File "$hier\E-Akte-Tisch einrichten.ps1" 2>&1 | ForEach-Object { Notiere "$_" }

$bis = (Get-Date).AddSeconds(15)
while (-not (Port) -and (Get-Date) -lt $bis) { Start-Sleep -Milliseconds 500 }
$ok = [bool](Port)
Notiere "--- Nachher: Tisch läuft: $ok ---"
if (-not $ok) {
  # Server einmal sichtbar starten und seine Meldungen festhalten (nur Startmeldungen, keine Eingangsdateien)
  $aus = Join-Path $env:TEMP 'e-akte-tisch-test-aus.txt'; $err = Join-Path $env:TEMP 'e-akte-tisch-test-err.txt'
  try {
    $t = Start-Process -PassThru -WindowStyle Hidden -FilePath "$ziel\app\laufzeit\node.exe" -ArgumentList 'server.mjs' `
      -WorkingDirectory "$ziel\app" -RedirectStandardOutput $aus -RedirectStandardError $err
    Start-Sleep 8
    if (-not $t.HasExited) { Stop-Process -Id $t.Id -Force } else { Notiere "Server beendet mit Code $($t.ExitCode)" }
    Get-Content $aus, $err -ErrorAction SilentlyContinue | Where-Object { $_ -notmatch '^Eingang' } | Select-Object -First 40 | ForEach-Object { Notiere "  $_" }
  } catch { Notiere "Probestart: $($_.Exception.Message)" }
}

$ordner = Join-Path $hier 'Pruefung'
New-Item -ItemType Directory -Force $ordner | Out-Null
$datei = Join-Path $ordner ("$env:COMPUTERNAME " + (Get-Date -Format 'yyyy-MM-dd HH.mm') + '.txt')
[IO.File]::WriteAllLines($datei, $zeilen, (New-Object Text.UTF8Encoding $true))

Write-Host "Prüfergebnis: $datei"
if ($env:E_AKTE_STILL) { return }   # Probelauf durch Claude: keine Meldung, kein Fenster
Add-Type -AssemblyName PresentationFramework
if ($ok) {
  Start-Process msedge "--app=http://127.0.0.1:4811/?neu=$(Get-Random)"
  [System.Windows.MessageBox]::Show("Repariert. Der E-Akte-Tisch öffnet sich jetzt.`n`nKünftig wieder über die Verknüpfung 'E-Akte-Tisch' auf der Windows-Oberfläche.", 'E-Akte-Tisch') | Out-Null
} else {
  [System.Windows.MessageBox]::Show("Das hat noch nicht geklappt.`n`nClaude sieht sich das Prüfergebnis jetzt an. Bitte Claude Bescheid geben.", 'E-Akte-Tisch') | Out-Null
}
