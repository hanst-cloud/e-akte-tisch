# RAM-Desk (früher „E-Akte-Tisch“, umbenannt 14.12.2026) fest auf diesem Rechner einrichten (Kanzleirechner und Laptop gleich).
# - Programm liegt danach in C:\Entwicklung\E-Akte-Tisch-Programm (Ordnername bleibt vorerst; läuft ohne Internet und ohne OneDrive).
# - Der Tisch startet unsichtbar mit Windows (Autostart) und hält „Mitnehmen“-Akten auf diesem Rechner fest.
# - Verknüpfung „RAM-Desk“ auf der Windows-Oberfläche, mit eigenem Icon.
# Bei jedem Start holt sich das Programm neuere Fassungen aus OneDrive. Seit 14.12.2026 erneuert der Server auch
# Starter und Verknüpfungen von selbst, sobald diese Datei neuer ist als die letzte Einrichtung (Anlass: K-P hatte noch
# Starter und Edge-Icon vom 13.12. früh, weil das nur über „reparieren“ ankam).
param([switch]$OhneNeustart)
$ErrorActionPreference = 'Stop'
$quelle = Split-Path -Parent $MyInvocation.MyCommand.Path
$ziel = 'C:\Entwicklung\E-Akte-Tisch-Programm'
$name = 'RAM-Desk'
New-Item -ItemType Directory -Force $ziel | Out-Null

# 1. Programm kopieren (ohne laufenden Server zu stören: /XO, neuere Dateien gewinnen)
robocopy "$quelle\app" "$ziel\app" /E /XO /XD werkzeuge /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
if (-not (Test-Path "$ziel\app\laufzeit\node.exe")) { throw 'node.exe fehlt – OneDrive noch nicht fertig?' }

# 2. Hintergrund-Start (aktualisieren, Server unsichtbar starten)
$hinter = @"
# Startet RAM-Desk unsichtbar, falls er nicht schon läuft. Holt vorher neuere Programmteile aus OneDrive.
`$ziel = '$ziel'
`$od = if (`$env:OneDriveCommercial) { `$env:OneDriveCommercial } else { `$env:OneDrive }
`$quelle = Join-Path `$od 'A Claude\Apps\E-Akte-Tisch\app'
`$laeuft = Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue
# Neuere Programmteile holen – ein Fehler dabei darf den Start nie verhindern (13.12.2026).
try {
  if (Test-Path "`$quelle\server.mjs") {
    `$neuer = Get-ChildItem `$quelle -Recurse -File -ErrorAction SilentlyContinue | Where-Object { `$_.FullName -notmatch '\\(werkzeuge|laufzeit)\\' } |
      Where-Object { `$z = `$_.FullName.Replace(`$quelle, "`$ziel\app"); -not (Test-Path `$z) -or (Get-Item `$z).LastWriteTime -lt `$_.LastWriteTime }
    if (`$neuer) {
      # Höchstens 90 s: hängt OneDrive (Datei nicht heruntergeladen), bleibt die alte Fassung (Anlass K-P, 13.12.2026).
      `$rc = Start-Process -PassThru -WindowStyle Hidden -FilePath robocopy.exe ``
        -ArgumentList ('"' + `$quelle + '" "' + `$ziel + '\app" /E /XO /XD werkzeuge laufzeit /R:1 /W:1 /NFL /NDL /NJH /NJS /NP')
      if (`$rc.WaitForExit(90000)) {
        if (`$laeuft) { Stop-Process -Id `$laeuft[0].OwningProcess -Force; `$laeuft = `$null; Start-Sleep 1 }
      } else { Stop-Process -Id `$rc.Id -Force -ErrorAction SilentlyContinue }
    }
  }
} catch { }
if (-not `$laeuft) {
  # Ausgabe des Servers (Start und Fehlermeldungen) nach start.log – bleibt auf diesem Rechner.
  Start-Process -WindowStyle Hidden -FilePath "`$env:SystemRoot\System32\cmd.exe" -WorkingDirectory "`$ziel\app" ``
    -ArgumentList ('/c ""' + `$ziel + '\app\laufzeit\node.exe" server.mjs > "' + `$ziel + '\start.log" 2>&1"')
  Start-Sleep 2
}
"@
[IO.File]::WriteAllText("$ziel\im-hintergrund-starten.ps1", $hinter, (New-Object Text.UTF8Encoding $true))

# 3. Öffnen für die Verknüpfung: startet den Tisch, wartet höchstens 40 s und öffnet ein App-Fenster.
#    Edge über den vollen Pfad; klappt das nicht (z. B. Edge mitten im Update, K-P 14.12.2026 09:19), Standardbrowser.
$oeffnen = @"
`$ziel = '$ziel'
`$p = Start-Process -PassThru -WindowStyle Hidden -FilePath "`$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" ``
  -ArgumentList ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + `$ziel + '\im-hintergrund-starten.ps1"')
`$anfang = Get-Date; `$bis = `$anfang.AddSeconds(40); `$da = `$false
while ((Get-Date) -lt `$bis) {
  # Läuft der Tisch schon, nach spätestens 8 s öffnen, auch wenn das Holen neuer Teile noch dauert (Seite lädt danach von selbst neu).
  `$frei = `$p.HasExited -or ((Get-Date) - `$anfang).TotalSeconds -gt 8
  if (`$frei -and (Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue)) { `$da = `$true; break }
  Start-Sleep -Milliseconds 500
}
if (-not `$da -and (Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue)) { `$da = `$true }
if (`$da) {
  `$url = "http://127.0.0.1:4811/?neu=`$(Get-Random)"
  `$edge = @("`${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "`$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path `$_ } | Select-Object -First 1
  try { if (-not `$edge) { throw 'kein Edge' }; Start-Process -FilePath `$edge -ArgumentList "--app=`$url" -ErrorAction Stop }
  catch { Start-Process `$url }
}
else {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show("RAM-Desk ist nicht angesprungen.``n``nBitte im OneDrive-Ordner 'A Claude > Apps > E-Akte-Tisch' die Datei 'RAM-Desk reparieren' doppelt anklicken.", 'RAM-Desk') | Out-Null
}
"@
[IO.File]::WriteAllText("$ziel\oeffnen.ps1", $oeffnen, (New-Object Text.UTF8Encoding $true))
$cmd = "@echo off`r`npowershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$ziel\oeffnen.ps1`"`r`n"
[IO.File]::WriteAllText("$ziel\$name starten.cmd", $cmd, [Text.Encoding]::ASCII)
Remove-Item "$ziel\E-Akte-Tisch starten.cmd" -ErrorAction SilentlyContinue   # alter Name

# 4. Verknüpfungen: Windows-Oberfläche und Autostart (alte Namen „Akten-Tisch“/„E-Akte-Tisch“ entfernen)
$sh = New-Object -ComObject WScript.Shell
$desk = [Environment]::GetFolderPath('Desktop')
$start = [Environment]::GetFolderPath('Startup')
foreach ($alt in @((Join-Path $desk 'Akten-Tisch.lnk'), (Join-Path $desk 'E-Akte-Tisch.lnk'), (Join-Path $start 'E-Akte-Tisch (Hintergrund).lnk'))) {
  Remove-Item $alt -ErrorAction SilentlyContinue
}
# Eigenes Icon (Blatt mit Lesezeichen im App-Grün); fehlt es einmal, Edge-Zeichen als Rückfall.
$ikon = "$ziel\app\public\e-akte-tisch.ico"
$ikonOrt = if (Test-Path $ikon) { "$ikon,0" } else { "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe,0" }
$l = $sh.CreateShortcut((Join-Path $desk "$name.lnk"))
$l.TargetPath = "$ziel\$name starten.cmd"; $l.WorkingDirectory = $ziel; $l.WindowStyle = 7
$l.IconLocation = $ikonOrt; $l.Description = "$name öffnen"; $l.Save()
# Startmenü (dort lässt er sich auch an die Taskleiste anheften)
$menue = Join-Path ([Environment]::GetFolderPath('Programs')) "$name.lnk"
Remove-Item (Join-Path ([Environment]::GetFolderPath('Programs')) 'E-Akte-Tisch.lnk') -ErrorAction SilentlyContinue
$m = $sh.CreateShortcut($menue)
$m.TargetPath = "$ziel\$name starten.cmd"; $m.WorkingDirectory = $ziel; $m.WindowStyle = 7
$m.IconLocation = $ikonOrt; $m.Description = "$name öffnen"; $m.Save()
# An die Taskleiste angeheftete alte Verknüpfung (falls Hans eine hat): umbenennen und neues Icon
$leiste = "$env:APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
Get-ChildItem $leiste -Filter *.lnk -ErrorAction SilentlyContinue | Where-Object { $sh.CreateShortcut($_.FullName).TargetPath -like "$ziel\*" } | ForEach-Object {
  $t = $sh.CreateShortcut($_.FullName); $t.TargetPath = "$ziel\$name starten.cmd"; $t.IconLocation = $ikonOrt; $t.Save()
}
$auto = $sh.CreateShortcut((Join-Path $start "$name (Hintergrund).lnk"))
$auto.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$auto.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$ziel\im-hintergrund-starten.ps1`""
$auto.WindowStyle = 7; $auto.Description = "$name im Hintergrund (Mitnehmen-Akten holen)"; $auto.Save()

# Merken, welche Fassung dieser Datei eingerichtet ist (der Server vergleicht das bei jedem Start).
[IO.File]::WriteAllText("$ziel\eingerichtet.txt", (Get-Item $MyInvocation.MyCommand.Path).LastWriteTimeUtc.ToString('o'))

# 5. Alten Tisch beenden und neuen starten (nicht, wenn der Server selbst die Einrichtung angestoßen hat)
if (-not $OhneNeustart) {
  $alt = Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue
  if ($alt) { Stop-Process -Id $alt[0].OwningProcess -Force; Start-Sleep 1 }
  & powershell -NoProfile -ExecutionPolicy Bypass -File "$ziel\im-hintergrund-starten.ps1"
}
$p = (Get-NetTCPConnection -LocalPort 4811 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
"$name eingerichtet auf $env:COMPUTERNAME. Tisch läuft aus: " + $(if ($p) { (Get-Process -Id $p).Path } else { '(noch nicht gestartet)' })
