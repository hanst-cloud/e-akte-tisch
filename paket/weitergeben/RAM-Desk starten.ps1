# RAM-Desk starten (Paket zum Weitergeben): Server unsichtbar starten, falls er nicht läuft, dann das Fenster öffnen.
# Die Akten liegen im Ordner „Akten“ neben dieser Datei – oder dort, wo „Aktenordner.txt“ (eine Zeile) hinzeigt.
$ErrorActionPreference = 'SilentlyContinue'
$paket = Split-Path -Parent $MyInvocation.MyCommand.Path
$node = Join-Path $paket 'app\laufzeit\node.exe'
$akten = Join-Path $paket 'Akten'
$wahl = Join-Path $paket 'Aktenordner.txt'
if (Test-Path $wahl) { $z = (Get-Content -Raw -Encoding UTF8 $wahl).Trim(); if ($z) { $akten = [Environment]::ExpandEnvironmentVariables($z) } }
$port = if ($env:RAMDESK_PORT) { $env:RAMDESK_PORT } else { '4811' }   # RAMDESK_PORT nur zum Ausprobieren
$adresse = "http://127.0.0.1:$port/"

function Laeuft { try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 ($adresse + 'api/stand'); $true } catch { $false } }

if (-not (Laeuft)) {
  if (-not (Test-Path $node)) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show("Das Programm fehlt: $node`nBitte die ZIP-Datei vollständig entpacken.", 'RAM-Desk') | Out-Null
    exit 1
  }
  New-Item -ItemType Directory -Force $akten | Out-Null
  $env:AKTEN_DIR = $akten
  $env:RAMDESK_QUELLE = 'ordner'
  $env:PORT = $port
  $log = Join-Path $paket 'start.log'
  Start-Process -FilePath $node -ArgumentList 'server.mjs' -WorkingDirectory (Join-Path $paket 'app') -WindowStyle Hidden `
    -RedirectStandardOutput $log -RedirectStandardError ($log + '.fehler')
  for ($i = 0; $i -lt 40 -and -not (Laeuft); $i++) { Start-Sleep -Milliseconds 500 }
  if (-not (Laeuft)) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show("RAM-Desk startet nicht. Näheres steht in:`n$log.fehler`n`nTipp: In der Claude-App sagen »RAM-Desk startet nicht«.", 'RAM-Desk') | Out-Null
    exit 1
  }
}

$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($edge) { Start-Process $edge "--app=$adresse" } else { Start-Process $adresse }
