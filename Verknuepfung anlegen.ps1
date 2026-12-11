# Legt auf diesem Rechner die Verknüpfung „Akten-Tisch“ auf der Windows-Oberfläche an
# und stellt Programm- und Aktenordner auf „Immer auf diesem Gerät behalten“ (auch ohne Internet im Gericht nutzbar).
$hier = Split-Path -Parent $MyInvocation.MyCommand.Path
$od = if ($env:OneDriveCommercial) { $env:OneDriveCommercial } else { $env:OneDrive }
$akten = Join-Path $od 'Akten-Tisch Akten'
attrib +P "$hier" /S /D | Out-Null
if (Test-Path $akten) { attrib +P "$akten" /S /D | Out-Null }
# OneDrive holt die Dateien nach attrib +P nicht immer von selbst (Laptop 10.12.2026): jede Datei einmal lesen.
foreach ($o in @($hier, $akten)) { if (Test-Path $o) { Get-ChildItem $o -Recurse -File | ForEach-Object { try { [IO.File]::OpenRead($_.FullName).Close() } catch {} } } }
$sh = New-Object -ComObject WScript.Shell
$lnk = $sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Akten-Tisch.lnk'))
$lnk.TargetPath = Join-Path $hier 'Akten-Tisch starten.cmd'
$lnk.WorkingDirectory = $hier
$lnk.WindowStyle = 7
$lnk.IconLocation = "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe,0"
$lnk.Description = 'Akten-Tisch öffnen'
$lnk.Save()
"Verknüpfung angelegt; Ordner werden auf diesem Gerät behalten. Node: " + (Test-Path (Join-Path $hier 'app\laufzeit\node.exe'))
