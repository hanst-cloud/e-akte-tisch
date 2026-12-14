# RAM-Desk ↔ RA-MICRO, NUR LESEN (14.12.2026, Auftrag d von Hans über Günther).
# Liest aus RA-MICROs SQL-Server (Instanz RAMICRO2025, Datenbanken RAMICRO und raEloakte) die Dokumente eines
# E-Akten-Ordners (z. B. „Prozessteil“) und wandelt Word-/RTF-Dateien in PDF um (E-Mails .msg: msg.mjs, ohne Outlook) – immer aus einer KOPIE.
# Es wird nichts in RA-MICRO, seiner Datenbank oder seinen Dateien geändert (nur SELECT, ApplicationIntent=ReadOnly).
# Aufruf: powershell -File ramicro.ps1 -Modus akte -Nr 12 -Jahr 2034 [-Ordner Prozessteil]
#         powershell -File ramicro.ps1 -Modus umwandeln -Liste <json-datei mit [{quelle, ziel}]>
# Ausgabe: JSON (UTF-8) auf stdout.
param(
  [ValidateSet('akte', 'umwandeln', 'pruefen')][string]$Modus = 'pruefen',
  [int]$Nr = 0, [int]$Jahr = 0, [string]$Ordner = 'Prozessteil',
  [string]$Liste = '',
  [string]$Instanz = '.\RAMICRO2025'
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false

function Abfrage([string]$db, [string]$sql, [hashtable]$p = @{}) {
  $c = New-Object System.Data.SqlClient.SqlConnection "Server=$Instanz;Database=$db;Integrated Security=true;Connect Timeout=8;ApplicationIntent=ReadOnly"
  $c.Open()
  try {
    $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 60
    $cmd.CommandText = "SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; " + $sql
    foreach ($k in $p.Keys) { [void]$cmd.Parameters.AddWithValue($k, $p[$k]) }
    $r = $cmd.ExecuteReader(); $zeilen = @()
    while ($r.Read()) {
      $o = [ordered]@{}
      for ($i = 0; $i -lt $r.FieldCount; $i++) { $v = $r.GetValue($i); if ($v -is [DBNull]) { $v = $null } elseif ($v -is [datetime]) { $v = $v.ToString('yyyy-MM-ddTHH:mm:ss') }; $o[$r.GetName($i)] = $v }
      $zeilen += [pscustomobject]$o
    }
    $r.Close(); return , $zeilen
  } finally { $c.Close() }
}

try {
  if ($Modus -eq 'pruefen') {
    $db = Abfrage 'master' "select name from sys.databases where name in ('RAMICRO','raEloakte')"
    @{ ok = ($db.Count -eq 2); datenbanken = @($db | ForEach-Object { $_.name }) } | ConvertTo-Json -Compress
    exit
  }
  if ($Modus -eq 'akte') {
    $j2 = $Jahr % 100; $j4 = if ($Jahr -lt 100) { 2000 + $Jahr } else { $Jahr }
    $akte = Abfrage 'RAMICRO' "select top 1 sAktenNummer as nummer, sAktenKurzBezeichnung as kurz, sGerichtsstand as gericht from tblAkten where iLaufendeNummer=@nr and iAktenjahrgang in (@j2,@j4) and isnull(yIDUnterakte,0)=0" @{ '@nr' = $Nr; '@j2' = $j2; '@j4' = $j4 }
    # Ordner (Knoten) der E-Akte: erste Ebene IDParentNode = 'A\\<Jahr>\<Nr>\0'; dazu jeder Knoten, in dem ein Dokument der Akte liegt
    $doksJe = Abfrage 'raEloakte' "select isnull(IDNode,0) as id, count(*) as n from tblElo_AktenArchiv where AktenNr=@nr and Jahrgang in (@j2,@j4) and isnull(UAkte,0)=0 group by isnull(IDNode,0)" @{ '@nr' = $Nr; '@j2' = $j2; '@j4' = $j4 }
    $mitDoks = @($doksJe | ForEach-Object { [int]$_.id } | Where-Object { $_ -ne 0 })
    $extra = if ($mitDoks.Count) { " or n.IDNode in (" + ($mitDoks -join ',') + ")" } else { '' }
    $knoten = Abfrage 'raEloakte' "select n.IDNode as id, ltrim(rtrim(t.Text)) as name from tblElo_TreeNodes n left join tblElo_Text t on t.IDText=n.IDNodeText where n.IDParentNode=@p$extra" @{ '@p' = "A\\$j4\$Nr\0" }
    $ordnerListe = @($knoten | ForEach-Object { $id = [int]$_.id; $z = @($doksJe | Where-Object { [int]$_.id -eq $id }); [pscustomobject]@{ id = $id; name = $($n = (($_.name -replace '\s+', ' ').Trim()); if ($n) { $n } else { 'Ordner ohne Namen ' + $id }); dokumente = $(if ($z.Count) { [int]$z[0].n } else { 0 }) } })
    $ohne = @($doksJe | Where-Object { [int]$_.id -eq 0 })
    if ($ohne.Count) { $ordnerListe += [pscustomobject]@{ id = 0; name = '(ohne Unterordner)'; dokumente = [int]$ohne[0].n } }
    # Gewählter Ordner (Leerzeichen zählen nicht doppelt: „Q  Tasche“ = „Q Tasche“)
    $soll = ($Ordner -replace '\s+', ' ').Trim()
    $wahl = @($ordnerListe | Where-Object { $_.name -eq $soll })
    $doks = @()
    if ($wahl.Count) {
      $ids = ($wahl | ForEach-Object { [int]$_.id }) -join ','
      $doks = Abfrage 'raEloakte' "select Nr as nr, ltrim(rtrim(isnull(Rubrik,''))) as rubrik, isnull(ParentDoc,0) as parent, Version as version, EinfDatum as eingefuegt, Dateiname as datei, Bemerkung as titel, Quelle as quelle, Status as status, isnull(IDNode,0) as knoten, isnull(ArchivID,0) as archiv from tblElo_AktenArchiv where AktenNr=@nr and Jahrgang in (@j2,@j4) and isnull(UAkte,0)=0 and isnull(IDNode,0) in ($ids) order by Version" @{ '@nr' = $Nr; '@j2' = $j2; '@j4' = $j4 }
    }
    @{ ok = $true; akte = $(if ($akte.Count) { $akte[0] } else { $null }); ordner = @($ordnerListe); dokumente = @($doks) } | ConvertTo-Json -Depth 5 -Compress
    exit
  }
  if ($Modus -eq 'umwandeln') {
    # [{quelle, ziel}] – quelle wird zuerst in einen Arbeitsordner kopiert; Word/Outlook arbeiten nur mit der Kopie.
    $auftraege = Get-Content -Raw -Encoding UTF8 $Liste | ConvertFrom-Json
    $tmp = Join-Path $env:TEMP ('ramdesk-' + [guid]::NewGuid().ToString('n')); New-Item -ItemType Directory $tmp | Out-Null
    $word = $null; $erg = @()
    try {
      foreach ($a in $auftraege) {
        $ext = [IO.Path]::GetExtension($a.quelle).ToLower()
        $kopie = Join-Path $tmp ('q' + $erg.Count + $ext)
        try {
          Copy-Item -LiteralPath $a.quelle -Destination $kopie
          if (-not $word) {
            $vorher = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
            $word = New-Object -ComObject Word.Application; $word.Visible = $false; $word.DisplayAlerts = 0
            # eigene Word-Instanz melden, damit RAM-Desk sie bei Zeitüberschreitung beenden kann (nie Hans' Word)
            $eigen = Get-Process WINWORD -ErrorAction SilentlyContinue | Where-Object { $vorher -notcontains $_.Id } | Select-Object -First 1
            if ($eigen) { [Console]::Error.WriteLine("WORDPID $($eigen.Id)") }
          }
          # ConfirmConversions=false, ReadOnly=true, AddToRecentFiles=false
          $doc = $word.Documents.Open($kopie, $false, $true, $false, '', '', $true, '', '', 0, 0, $false, $false, 0, $true)
          $doc.ExportAsFixedFormat($a.ziel, 17)                         # 17 = PDF
          $doc.Close(0); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($doc)
          $erg += @{ ziel = $a.ziel; ok = $true }
        } catch { $erg += @{ ziel = $a.ziel; ok = $false; fehler = $_.Exception.Message } }
      }
    } finally {
      if ($word) { try { if ($word.Documents.Count -eq 0) { $word.Quit(0) } } catch { }; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word) }
      Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }
    @{ ok = $true; ergebnisse = @($erg) } | ConvertTo-Json -Depth 4 -Compress
    exit
  }
} catch {
  @{ ok = $false; fehler = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}
