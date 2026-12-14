# RAM-Desk: Rückfrage des Juristen-Teams als E-Mail an Hans (aufs Handy) und Antworten darauf finden (14.12.2026).
# Über Hans' eigenes Outlook (wie Günthers nachricht.ps1). Nur an Hans selbst, nie an Dritte.
#   -Modus senden  -An <adresse> -Betreff <text> -TextDatei <utf8-datei>   → {"ok":true}
#   -Modus suchen  -Marke "[RD-…]" -Seit <ISO-Zeit>                         → {"ok":true,"antworten":[{eintrag,zeit,text}]}
# „suchen“ liest nur (Posteingang, Betreff enthält die Marke); es wird nichts verschoben, gelöscht oder als gelesen markiert.
param(
  [ValidateSet('senden', 'suchen')][string]$Modus = 'suchen',
  [string]$An = '', [string]$Betreff = '', [string]$TextDatei = '',
  [string]$Marke = '', [string]$Seit = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
try {
  $o = New-Object -ComObject Outlook.Application
  if ($Modus -eq 'senden') {
    $m = $o.CreateItem(0)
    $m.To = $An; $m.Subject = $Betreff
    $m.Body = Get-Content -Raw -Encoding UTF8 $TextDatei
    $m.Importance = 2
    $m.Send()
    @{ ok = $true } | ConvertTo-Json -Compress
    exit
  }
  $abZeit = [datetime]::Parse($Seit).ToLocalTime()
  $ein = $o.Session.GetDefaultFolder(6)   # Posteingang
  $filter = "[ReceivedTime] >= '" + $abZeit.AddMinutes(-1).ToString('g') + "'"
  $erg = @()
  foreach ($it in $ein.Items.Restrict($filter)) {
    try {
      if ($it.Class -ne 43) { continue }                        # nur E-Mails
      if (-not $it.Subject -or -not $it.Subject.Contains($Marke)) { continue }
      if ($it.Subject.TrimStart().StartsWith('RAM-Desk:')) { continue }   # die Rückfrage selbst (geht an Hans' eigenes Postfach)
      $text = [string]$it.Body
      # nur die neue Antwort, nicht die zitierte Rückfrage
      $schnitt = [regex]::Match($text, '(?m)^\s*(-{2,}\s*(Ursprüngliche Nachricht|Original Message)|Von:\s|From:\s|Am .{5,80} schrieb|On .{5,80} wrote|Gesendet von|_{5,})')
      if ($schnitt.Success) { $text = $text.Substring(0, $schnitt.Index) }
      $erg += @{ eintrag = $it.EntryID; zeit = $it.ReceivedTime.ToString('o'); text = $text.Trim() }
    } catch { }
  }
  @{ ok = $true; antworten = @($erg) } | ConvertTo-Json -Depth 3 -Compress
} catch {
  @{ ok = $false; fehler = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}
