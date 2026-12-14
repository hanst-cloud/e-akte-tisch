# Baut „RAM-Desk zum Weitergeben“ (ohne RA-MICRO, ohne Daten von Hans) und RAM-Desk.zip daneben.
# Aufruf: powershell -NoProfile -ExecutionPolicy Bypass -File paket-bauen.ps1 [-Ziel <Ordner>]
param([string]$Ziel = '')
$ErrorActionPreference = 'Stop'
if (-not $Ziel) { $od = if ($env:OneDriveCommercial) { $env:OneDriveCommercial } else { $env:OneDrive }; $Ziel = Join-Path $od 'RAM-Desk zum Weitergeben' }
$hier = Split-Path -Parent $MyInvocation.MyCommand.Path
$projekt = Resolve-Path (Join-Path $hier '..\..')
$app = Join-Path $projekt 'app'
$node = Join-Path $app 'laufzeit\node.exe'

# Nur einen eigenen, früher gebauten Paketordner leeren (Marke .ramdesk-paket), nie etwas anderes
if (Test-Path $Ziel) {
  if (-not (Test-Path (Join-Path $Ziel '.ramdesk-paket'))) { throw "$Ziel gibt es schon und ist kein gebautes Paket – nichts überschrieben." }
  Get-ChildItem -Force $Ziel | Remove-Item -Recurse -Force
}
New-Item -ItemType Directory -Force $Ziel | Out-Null
Set-Content -Path (Join-Path $Ziel '.ramdesk-paket') -Value (Get-Date -Format s)

# 1. Programm ohne Werkzeuge, ohne Briefkopf von Hans, ohne Mac-Laufzeit
robocopy $app (Join-Path $Ziel 'app') /E /XD werkzeuge mac .original /XF briefkopf.json mail.ps1 *.log *.neu /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy Fehler $LASTEXITCODE" }

# 2. Einrichtung, Start, Hinweise für Claude
foreach ($d in 'RAM-Desk einrichten.cmd', 'RAM-Desk einrichten.ps1', 'RAM-Desk starten.ps1', 'CLAUDE.md') { Copy-Item (Join-Path $hier $d) $Ziel }

# 3. Erfundene Musterakte (+ eine Gesamtakte zum Ausprobieren des Hineinziehens)
$tmp = Join-Path $env:TEMP ('ramdesk-muster-' + [guid]::NewGuid().ToString('n'))
& $node (Join-Path $app 'werkzeuge\beispielakte.mjs') $tmp | Out-Null
New-Item -ItemType Directory -Force (Join-Path $Ziel 'Akten') | Out-Null
Move-Item (Join-Path $tmp 'Beispielakte Einzeldateien (erfunden)') (Join-Path $Ziel 'Akten\Musterakte (erfunden)')
Move-Item (Join-Path $tmp 'Beispiel Gesamtakte (erfunden).pdf') (Join-Path $Ziel 'Zum Ausprobieren - ganze Akte auf den Tisch ziehen (erfunden).pdf')
Remove-Item -Recurse -Force $tmp

# 4. Anleitung als PDF (Edge ohne Fenster)
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$pdf = Join-Path $Ziel 'Anleitung RAM-Desk.pdf'
$quelle = 'file:///' + ((Join-Path $hier 'anleitung.html') -replace '\\', '/')
$profil = Join-Path $env:TEMP ("ramdesk-edge-" + [guid]::NewGuid().ToString("n"))
Start-Process -FilePath $edge -Wait -WindowStyle Hidden -ArgumentList @("--headless=new", "--disable-gpu", "--no-pdf-header-footer", "--user-data-dir=`"$profil`"", "--print-to-pdf=`"$pdf`"", "`"$quelle`"")
Remove-Item -Recurse -Force $profil -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 30 -and -not (Test-Path $pdf); $i++) { Start-Sleep -Milliseconds 500 }

# 5. ZIP daneben (Inhalt des Ordners, damit „Alle extrahieren“ einen Ordner „RAM-Desk“ ergibt)
$zip = Join-Path (Split-Path -Parent $Ziel) 'RAM-Desk.zip'
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Get-ChildItem -Force $Ziel | Where-Object Name -ne '.ramdesk-paket' | ForEach-Object FullName) -DestinationPath $zip -CompressionLevel Optimal
"Paket: $Ziel"
"ZIP:   $zip  ($([math]::Round((Get-Item $zip).Length / 1MB, 1)) MB)"
"PDF:   $pdf"
