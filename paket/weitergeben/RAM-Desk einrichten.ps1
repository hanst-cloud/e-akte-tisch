# RAM-Desk einrichten: Verknüpfung „RAM-Desk“ auf der Windows-Oberfläche und im Startmenü, dann starten.
$ErrorActionPreference = 'Stop'
$paket = Split-Path -Parent $MyInvocation.MyCommand.Path
try {
  # Dateien aus dem Internet freigeben (sonst fragt Windows bei jedem Start nach)
  Get-ChildItem -Recurse -File $paket | Unblock-File -ErrorAction SilentlyContinue
  $starter = Join-Path $paket 'RAM-Desk starten.ps1'
  $icon = Join-Path $paket 'app\public\e-akte-tisch.ico'
  $sh = New-Object -ComObject WScript.Shell
  $ziele = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('Programs')) ''))
  foreach ($ordner in $ziele) {
    $lnk = $sh.CreateShortcut((Join-Path $ordner 'RAM-Desk.lnk'))
    $lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$starter`""
    $lnk.WorkingDirectory = $paket
    if (Test-Path $icon) { $lnk.IconLocation = $icon }
    $lnk.Description = 'RAM-Desk – die Akte auf dem Tisch'
    $lnk.Save()
  }
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show("RAM-Desk ist eingerichtet.`n`nAuf Ihrer Windows-Oberfläche liegt jetzt das Symbol »RAM-Desk«. RAM-Desk öffnet sich gleich.", 'RAM-Desk') | Out-Null
  & powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $starter
} catch {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show("Die Einrichtung hat nicht geklappt:`n$($_.Exception.Message)`n`nTipp: In der Claude-App sagen »RAM-Desk einrichten hat nicht geklappt«.", 'RAM-Desk') | Out-Null
}
