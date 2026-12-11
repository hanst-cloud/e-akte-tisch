# E-Akte-Tisch fest auf diesem Rechner einrichten (Kanzleirechner und Laptop gleich).
# - Programm liegt danach in C:\Entwicklung\E-Akte-Tisch-Programm (läuft ohne Internet und ohne OneDrive).
# - Der Tisch startet unsichtbar mit Windows (Autostart) und hält „Mitnehmen“-Akten auf diesem Rechner fest.
# - Verknüpfung „E-Akte-Tisch“ auf der Windows-Oberfläche.
# Bei jedem Start holt sich das Programm neuere Fassungen aus OneDrive, falls verfügbar.
$ErrorActionPreference = 'Stop'
$quelle = Split-Path -Parent $MyInvocation.MyCommand.Path
$ziel = 'C:\Entwicklung\E-Akte-Tisch-Programm'
New-Item -ItemType Directory -Force $ziel | Out-Null

# 1. Programm kopieren
robocopy "$quelle\app" "$ziel\app" /E /XD werkzeuge /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
if (-not (Test-Path "$ziel\app\laufzeit\node.exe")) { throw 'node.exe fehlt – OneDrive noch nicht fertig?' }

# 2. Hintergrund-Start (aktualisieren, Server unsichtbar starten)
$hinter = @"
# Startet den E-Akte-Tisch unsichtbar, falls er nicht schon läuft. Holt vorher neuere Programmteile aus OneDrive.
`$ziel = '$ziel'
`$od = if (`$env:OneDriveCommercial) { `$env:OneDriveCommercial } else { `$env:OneDrive }
`$quelle = Join-Path `$od 'A Claude\Apps\E-Akte-Tisch\app'
`$laeuft = Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue
if (Test-Path "`$quelle\server.mjs") {
  `$neuer = Get-ChildItem `$quelle -Recurse -File -ErrorAction SilentlyContinue | Where-Object { `$_.FullName -notmatch '\\werkzeuge\\' } |
    Where-Object { `$z = `$_.FullName.Replace(`$quelle, "`$ziel\app"); -not (Test-Path `$z) -or (Get-Item `$z).LastWriteTime -lt `$_.LastWriteTime }
  if (`$neuer) {
    robocopy `$quelle "`$ziel\app" /E /XO /XD werkzeuge /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if (`$laeuft) { Stop-Process -Id `$laeuft[0].OwningProcess -Force; `$laeuft = `$null; Start-Sleep 1 }
  }
}
if (-not `$laeuft) {
  Start-Process -WindowStyle Hidden -FilePath "`$ziel\app\laufzeit\node.exe" -ArgumentList 'server.mjs' -WorkingDirectory "`$ziel\app"
  Start-Sleep 2
}
"@
[IO.File]::WriteAllText("$ziel\im-hintergrund-starten.ps1", $hinter, (New-Object Text.UTF8Encoding $true))

# 3. Startdatei für die Verknüpfung
$cmd = "@echo off`r`npowershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$ziel\im-hintergrund-starten.ps1`"`r`nstart `"`" msedge --app=http://127.0.0.1:4811/?neu=%RANDOM%%RANDOM%`r`n"
[IO.File]::WriteAllText("$ziel\E-Akte-Tisch starten.cmd", $cmd, [Text.Encoding]::ASCII)

# 4. Verknüpfungen: Windows-Oberfläche und Autostart
$sh = New-Object -ComObject WScript.Shell
$desk = [Environment]::GetFolderPath('Desktop')
Remove-Item (Join-Path $desk 'Akten-Tisch.lnk') -ErrorAction SilentlyContinue
$l = $sh.CreateShortcut((Join-Path $desk 'E-Akte-Tisch.lnk'))
$l.TargetPath = "$ziel\E-Akte-Tisch starten.cmd"; $l.WorkingDirectory = $ziel; $l.WindowStyle = 7
$l.IconLocation = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe,0"; $l.Description = 'E-Akte-Tisch öffnen'; $l.Save()
$auto = $sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'E-Akte-Tisch (Hintergrund).lnk'))
$auto.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$auto.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$ziel\im-hintergrund-starten.ps1`""
$auto.WindowStyle = 7; $auto.Description = 'E-Akte-Tisch im Hintergrund (Mitnehmen-Akten holen)'; $auto.Save()

# 5. Alten Tisch (aus OneDrive gestartet) beenden und neuen starten
$alt = Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue
if ($alt) { Stop-Process -Id $alt[0].OwningProcess -Force; Start-Sleep 1 }
& powershell -NoProfile -ExecutionPolicy Bypass -File "$ziel\im-hintergrund-starten.ps1"
$p = (Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
"Eingerichtet auf $env:COMPUTERNAME. Tisch läuft aus: " + (Get-Process -Id $p).Path
