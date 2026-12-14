// RAM-Desk (früher E-Akte-Tisch/Akten-Tisch) – kleiner Server (nur Node 22, keine npm-Pakete).
// Liefert die Oberfläche, die PDFs einer Akte und speichert den Tischzustand (tisch.json im Aktenordner).
// Nur auf diesem Rechner erreichbar (127.0.0.1).
import http from 'node:http';
import { readFile, writeFile, readdir, stat, mkdir, rename, rm, copyFile, unlink } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, resolve, relative, extname, dirname, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liesGliederung, zerlege, liesText, liesTextPositionen } from './pdfwerk.mjs';
import { zerlegeInAkte, seitenMerkmale, vorschlagSegmente } from './zerlege-seiten.mjs';
import { wendeBefehleAn, setzeRelation } from './claude-befehle.mjs';
import { terminAus } from './termin.mjs';
import { ordneAkte } from './ordnen.mjs';
import { kopfAus, schriftsatzDocx } from './schriftsatz.mjs';
import { spawn } from 'node:child_process';
import { abgleichen, liesAlleStaende, RECHNER, bestimmeOrt, letzterAbgleich } from './abgleich.mjs';
import { baueBuch, bildAlsPdf } from './buch.mjs';
import { stempleDatei, stempelText } from './stempel.mjs';
import { holeAkte, aktenzeichen, liesRamicroAkte, liesRamicroOrdner, liesRubriken, rubrikListe, ordnerName, istProzessteil } from './ramicro.mjs';
import { createWriteStream } from 'node:fs';
import { wordPlan, wordUmwandeln } from './wordblatt.mjs';
import { liesBriefkopf, briefkopfAnwenden } from './briefkopf.mjs';
import { pipeline } from 'node:stream/promises';
const AUSGABE_ORDNER = 'Ausgabe', BEWEIS_ORDNER = 'Beweismittel';
const KEINE_AKTE = new Set([AUSGABE_ORDNER, BEWEIS_ORDNER, 'Schriftsätze']); // Unterordner einer Akte, keine eigenen Akten
const MEDIEN_TYPEN = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
  '.opus': 'audio/ogg', '.wma': 'audio/x-ms-wma', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.avi': 'video/x-msvideo', '.mkv': 'video/x-matroska', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp' };
const zz2 = (n) => String(n).padStart(2, '0');
const zeitstempel = () => { const j = new Date(); return `${j.getFullYear()}-${zz2(j.getMonth() + 1)}-${zz2(j.getDate())} ${zz2(j.getHours())}.${zz2(j.getMinutes())}`; };
const sauberName = (n) => basename(String(n ?? '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
async function freierName(ordner, name) {
  const ext = extname(name), st = name.slice(0, name.length - ext.length); let n = name;
  for (let i = 2; await stat(join(ordner, n)).then(() => true, () => false); i++) n = `${st} (${i})${ext}`;
  return n;
}
/** Word-Fenster rechts, Tisch-Fenster links (nur Windows): kleines PowerShell-Programm mit user32 */
function legeNebeneinander(datei) {
  return new Promise((ok) => {
    if (process.platform !== 'win32') return ok({ ok: false, fehler: 'nur unter Windows' });
    const stamm = basename(datei).replace(/\.docx$/i, '').replace(/'/g, "''");
    const ps = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Fenster { [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int hh, uint f);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[void][Fenster]::SetProcessDPIAware()
Add-Type -AssemblyName System.Windows.Forms
$f = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$halb = [int]($f.Width / 2)
$word = $null
for ($i = 0; $i -lt 40 -and -not $word; $i++) { $word = Get-Process WINWORD -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*${stamm}*' } | Select-Object -First 1; if (-not $word) { Start-Sleep -Milliseconds 500 } }
if (-not $word) { 'kein Word'; exit }
$tisch = Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { ($_.MainWindowTitle -like 'RAM-Desk*' -or $_.MainWindowTitle -like 'E-Akte-Tisch*') } | Select-Object -First 1
[void][Fenster]::ShowWindow($word.MainWindowHandle, 9)
[void][Fenster]::SetWindowPos($word.MainWindowHandle, [IntPtr]::Zero, $f.X + $halb, $f.Y, $f.Width - $halb, $f.Height, 0x40)
if ($tisch) { [void][Fenster]::ShowWindow($tisch.MainWindowHandle, 9); [void][Fenster]::SetWindowPos($tisch.MainWindowHandle, [IntPtr]::Zero, $f.X, $f.Y, $halb, $f.Height, 0x40) }
'ok'`;
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true });
    let aus = ''; p.stdout.on('data', (d) => (aus += d)); p.on('error', () => ok({ ok: false, fehler: 'PowerShell fehlt' }));
    p.on('close', () => ok(/ok\s*$/.test(aus.trim()) ? { ok: true } : { ok: false, fehler: aus.includes('kein Word') ? 'Word-Fenster nicht gefunden' : aus.trim().slice(-200) }));
  });
}
const EINSTELLUNGEN = () => join(AKTEN, '.e-akte-tisch', 'einstellungen.json');
// RAMDESK_QUELLE=ordner (Paket zum Weitergeben, 14.12.2026): kein RA-MICRO, kein Abgleich zweier Rechner, keine E-Mail-Rückfragen –
// Akten kommen aus dem Aktenordner oder per Hineinziehen.
const OHNE_RAMICRO = process.env.RAMDESK_QUELLE === 'ordner';
// „Claude in der App“: Hans tippt Aufträge, die eine Claude-Sitzung abarbeitet (offline gesammelt, kein Schlüssel).
const AUFTRAEGE = () => join(AKTEN, '.e-akte-tisch', 'claude-auftraege.json');
async function liesAuftraege() {
  try { const l = JSON.parse(await readFile(AUFTRAEGE(), 'utf8')); return Array.isArray(l) ? l : (l.auftraege ?? []); } catch { return []; }
}
async function schreibAuftraege(liste) {
  await mkdir(dirname(AUFTRAEGE()), { recursive: true });
  const nur = liste.slice(0, 200); // Verlauf begrenzen
  await writeFile(AUFTRAEGE() + '.neu', JSON.stringify(nur, null, 1), 'utf8');
  await rename(AUFTRAEGE() + '.neu', AUFTRAEGE());
}
// JSON-Körper lesen; kommt er nicht als UTF-8 (curl unter Windows schickt Umlaute im Windows-Zeichensatz), als Windows-1252 lesen
async function jsonKoerper(req, max = 64 * 1024, leerErlaubt = false) {
  const b = await koerper(req, max);
  let s; try { s = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { s = new TextDecoder('windows-1252').decode(b); }
  s = s.replace(/^\uFEFF/, ''); return JSON.parse(s || (leerErlaubt ? '{}' : s));
}
// Aufträge nacheinander ändern (Kasten, Claude-Sitzung und E-Mail-Abruf greifen gleichzeitig zu)
let auftragKette = Promise.resolve();
function mitAuftraegen(fn) {
  const p = auftragKette.then(async () => { const l = await liesAuftraege(); const r = await fn(l); await schreibAuftraege(l); return r; });
  auftragKette = p.catch(() => {});
  return p;
}
// ── Juristen-Team (14.12.2026): Aufgaben aus dem Kasten, Rückfrage aufs Handy per E-Mail, Antwort im Kasten/Diktat/E-Mail ──
const ARBEIT_FRIST_MIN = 45;                 // so lange darf ein Auftrag „in Arbeit“ sein, dann wird er wieder frei
const MARKE = (id) => `[RD-${id}]`;           // steht im Betreff der Rückfrage; eine Antwort-Mail mit dieser Marke wird zugeordnet
const azAus = (akte) => { const m = /(?:^|[\\/])(\d{1,5})-(\d{2})(?:_|\b)/.exec(String(akte ?? '')); return m ? `${Number(m[1])}/${m[2]}` : ''; };
/** Empfänger der Rückfrage: einstellungen.json „hansMail“, sonst die Adresse aus Günthers nachricht.ps1 (nie im Programmcode). */
async function hansMail() {
  try { const e = JSON.parse(await readFile(EINSTELLUNGEN(), 'utf8')); if (e.hansMail) return String(e.hansMail); } catch {}
  const od = process.env.OneDriveCommercial || process.env.OneDrive || '';
  try {
    const t = await readFile(join(od, 'A Claude', 'Günther', 'werkzeuge', 'nachricht.ps1'), 'utf8');
    const m = /^\s*\$an\s*=\s*'([^']+@[^']+)'/m.exec(t); if (m) return m[1];
  } catch {}
  return null;
}
function mailPs(args, stdinText) {
  return new Promise((ok) => {
    if (process.platform !== 'win32') return ok({ ok: false, fehler: 'E-Mail nur unter Windows (Outlook)' });
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HIER, 'mail.ps1'), ...args], { windowsHide: true });
    let aus = '', fehl = ''; const t = setTimeout(() => { try { p.kill(); } catch {} }, 90000);
    p.stdout.on('data', (d) => (aus += d)); p.stderr.on('data', (d) => (fehl += d));
    p.on('error', () => { clearTimeout(t); ok({ ok: false, fehler: 'PowerShell fehlt' }); });
    p.on('close', () => { clearTimeout(t); try { ok(JSON.parse(aus.trim().split(/\r?\n/).pop())); } catch { ok({ ok: false, fehler: (fehl || aus).trim().slice(-300) || 'keine Antwort' }); } });
  });
}
async function schickeRueckfrage(a) {
  const an = await hansMail();
  if (!an) return { ok: false, fehler: 'keine E-Mail-Adresse (einstellungen.json „hansMail“)' };
  const az = azAus(a.akte);
  const kurz = a.rueckfrage.frage.replace(/\s+/g, ' ').slice(0, 60);
  const betreff = `RAM-Desk: Rückfrage ${az || 'Akte'} – ${kurz}${a.rueckfrage.frage.length > 60 ? '…' : ''} ${MARKE(a.id)}`;
  const text = [`Rückfrage des Juristen-Teams zu Ihrer Aufgabe im RAM-Desk`, ``,
    `Akte: ${az || '–'}`, `Ihre Aufgabe: ${a.text}`, ``, `Frage:`, a.rueckfrage.frage, ``,
    `So antworten Sie (eins genügt):`, `– Auf diese E-Mail antworten (der Betreff muss ${MARKE(a.id)} behalten), oder`,
    `– im RAM-Desk im Kasten „Aufgaben“ ins Antwortfeld schreiben, oder`,
    `– diktieren: „Diktat für Günther – RAM-Desk ${az || '<Aktenzeichen>'}: …“.`, ``,
    `Danach arbeitet das Juristen-Team von selbst weiter.`].join('\r\n');
  const tmp = join(AKTEN, '.e-akte-tisch', `rueckfrage-${a.id}.txt`);
  await writeFile(tmp, '﻿' + text, 'utf8');
  const r = await mailPs(['-Modus', 'senden', '-An', an, '-Betreff', betreff, '-TextDatei', tmp]);
  await unlink(tmp).catch(() => {});
  return r.ok ? { ok: true, betreff } : r;
}
/** Antwort an einen Auftrag hängen und ihn wieder freigeben (Status „offen“, damit die nächste Sitzung weitermacht). */
function antwortDazu(a, text, quelle) {
  (a.antworten ??= []).push({ zeit: new Date().toISOString(), text: String(text).trim().slice(0, 4000), quelle });
  if (a.status === 'rueckfrage' || a.status === 'erledigt') { a.status = 'offen'; delete a.arbeitSeit; delete a.erledigtZeit; a.versuche = 0; }
}
// Antworten per E-Mail abholen: alle 2 Minuten, nur solange eine Rückfrage offen ist (liest nur den Posteingang).
let mailAbrufLaeuft = false;
async function holeMailAntworten() {
  if (mailAbrufLaeuft || process.platform !== 'win32') return;
  const offen = (await liesAuftraege()).filter((a) => a.status === 'rueckfrage' && a.rueckfrage?.gemailt);
  if (!offen.length) return;
  mailAbrufLaeuft = true;
  try {
    for (const a of offen) {
      const r = await mailPs(['-Modus', 'suchen', '-Marke', MARKE(a.id), '-Seit', a.rueckfrage.zeit]);
      if (!r.ok || !r.antworten?.length) continue;
      await mitAuftraegen((l) => {
        const x = l.find((y) => y.id === a.id); if (!x) return;
        x.mailGelesen ??= [];
        for (const m of r.antworten.sort((p, q) => p.zeit.localeCompare(q.zeit))) {
          if (x.mailGelesen.includes(m.eintrag) || !m.text) continue;
          x.mailGelesen.push(m.eintrag); antwortDazu(x, m.text, 'e-mail');
        }
      });
    }
  } finally { mailAbrufLaeuft = false; }
}
const ENTWURF_ORDNER = 'Schriftsätze';
const ramicroFehler = (e) => /network-related|Netzwerk|server was not found|nicht gefunden|ENOENT|SqlClient/i.test(e.message)
  ? 'RA-MICRO ist auf diesem Rechner nicht erreichbar – „Akte holen“ geht nur am Kanzleirechner.' : e.message;
// Datei mit dem zuständigen Programm (Word) öffnen – Windows über den Explorer, Mac über „open“
const oeffneMitWindows = (pfad) => spawn(process.platform === 'darwin' ? 'open' : 'explorer.exe', [pfad], { detached: true, stdio: 'ignore' }).unref();
async function entwuerfe(ordner) {
  const o = join(ordner, ENTWURF_ORDNER); let e = [];
  try { e = await readdir(o); } catch { return []; }
  const liste = [];
  for (const n of e.filter((n) => /\.docx$/i.test(n) && !n.startsWith('~$'))) {
    const s = await stat(join(o, n));
    liste.push({ datei: n, geaendert: s.mtime.toISOString(), inArbeit: e.includes('~$' + n.slice(2)) });
  }
  return liste.sort((a, b) => b.geaendert.localeCompare(a.geaendert));
}

const HIER = dirname(fileURLToPath(import.meta.url));
const OEFFENTLICH = join(HIER, 'public');
const PORT = Number(process.env.PORT ?? 4811);
const HOST = process.env.HOST ?? '127.0.0.1';
const GESTARTET = String(Date.now()); // neue Fassung → offene Fenster laden neu
// Akten: Kanzleirechner R:\Dokumente\Kanzlei\E-Akte-Tisch, Laptop R:\Dokumente S-H\E-Akte-Tisch (Hans 11.12.2026),
// sonst AKTEN_DIR bzw. OneDrive – siehe abgleich.mjs.
const ORT = bestimmeOrt();
const AKTEN = ORT.akten;
await mkdir(AKTEN, { recursive: true });

const TYPEN = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png' };

function innerhalb(basis, teil) {
  const p = resolve(basis, teil ?? '');
  if (p !== basis && !p.startsWith(basis + sep)) throw Object.assign(new Error('Pfad ungültig'), { code: 400 });
  return p;
}

async function istPdfOrdner(ordner) {
  const e = await readdir(ordner, { withFileTypes: true });
  return e.some((x) => x.isFile() && extname(x.name).toLowerCase() === '.pdf');
}

// Neue Akte aus einer PDF: eigener Ordner <Akten>\<Name> (Original unsichtbar in .original\);
// Gesamtakte mit Inhaltsverzeichnis wird gleich in Schriftsätze und Anlagen zerlegt.
async function neueAkte(name, daten) {
  const stamm = name.replace(/\.pdf$/i, '').replace(/\s*\(\d+\)$/, '').replace(/[<>:"/\\|?*]/g, ' ').trim().slice(0, 90) || 'Akte'; // „…(1)“ von RA-MICRO weg
  let ordner = join(AKTEN, stamm);
  for (let i = 2; await stat(ordner).then(() => true, () => false); i++) ordner = join(AKTEN, `${stamm} (${i})`);
  const original = join(ordner, '.original', name);
  await mkdir(dirname(original), { recursive: true });
  await writeFile(original, daten);
  let zerlegt = false;
  if ((await liesGliederung(daten)).eintraege.length > 1) {
    const teile = await zerlege(original, join(ordner, '.original'));
    for (const n of await readdir(teile)) await rename(join(teile, n), join(ordner, n));
    await rm(teile, { recursive: true, force: true });
    zerlegt = true;
  } else await copyFile(original, join(ordner, name));
  return { akte: relative(AKTEN, ordner).split(sep).join('/'), zerlegt, neueAkte: true };
}

// ---------- Eingang: PDFs, die Hans (z. B. aus RA-MICRO) lose in den Akten-Ordner legt ----------
const zz = (n) => String(n).padStart(2, '0');
const jetztPraefix = () => { const j = new Date(); return `${j.getFullYear()}-${zz(j.getMonth() + 1)}-${zz(j.getDate())} ${zz(j.getHours())}.${zz(j.getMinutes())} `; };
const aktenNr = (t) => (/^(\d{1,4})[-_/](\d{2})(?![\d-])/.exec(t.trim()) ?? []).slice(1, 3).join('/'); // „NN-JJ_…“ → „NN/JJ“ (RA-MICRO-Dateinamen)
async function frei(pfad) { const st = pfad.replace(/\.pdf$/i, ''); let p = pfad; for (let i = 2; await stat(p).then(() => true, () => false); i++) p = `${st} (${i}).pdf`; return p; }
async function verschiebe(von, nach) { await mkdir(dirname(nach), { recursive: true }); try { await rename(von, nach); } catch { await copyFile(von, nach); await unlink(von); } }

async function eingangListe() {
  const liste = [];
  for (const e of await readdir(AKTEN, { withFileTypes: true }).catch(() => [])) {
    if (!e.isFile() || extname(e.name).toLowerCase() !== '.pdf') continue;
    const pfad = join(AKTEN, e.name);
    const s = await stat(pfad);
    if (Date.now() - s.mtimeMs < 4000) continue; // wird vielleicht noch geschrieben
    let g = { seiten: 0, eintraege: [] };
    try { g = await liesGliederung(await readFile(pfad)); } catch { /* defekt oder gesperrt */ }
    const teile = g.eintraege.reduce((n, x) => n + 1 + x.kinder.length, 0);
    const nr = aktenNr(e.name);
    const passend = nr ? (await listeAkten()).filter((a) => a.id.split('/').some((t) => aktenNr(t) === nr)).map((a) => a.id) : [];
    liste.push({ datei: e.name, seiten: g.seiten, teile, passend,
      // Vorschlag: zur Akte mit derselben Aktennummer; sonst viele Teile = ganze Prozessakte → neue Akte
      vorschlag: passend.length ? 'akte' : teile > 8 ? 'neu' : 'akte' });
  }
  return liste;
}

// Automatik (Hans 11.12.2026: „in denselben Ordner hineinlegen“, Dateinamen aus RA-MICRO beginnen mit der Aktennummer):
// - Aktennummer passt zu genau einer Akte und höchstens 8 Teile → von selbst in diese Akte (NEU-Marke);
// - keine passende Akte und mehr als 8 Teile (ganze Prozessakte) → von selbst neue Akte;
// - alles andere (z. B. ganze Akte erneut exportiert) → Hinweis am Tisch, Hans entscheidet mit einem Klick.
const eingangErledigt = []; // { datei, akte, neueAkte, zeit } – die Oberfläche lädt danach neu
let eingangLaeuft = false;
async function eingangAutomatik() {
  if (eingangLaeuft) return; eingangLaeuft = true;
  try {
    for (const e of await eingangListe()) {
      let r = null;
      if (e.passend.length === 1 && e.teile <= 8) r = await eingangUebernehmen(e.datei, e.passend[0]);
      else if (!e.passend.length && e.teile > 8) r = await eingangUebernehmen(e.datei, null);
      if (r) { eingangErledigt.push({ datei: e.datei, akte: r.akte, neueAkte: !!r.neueAkte, zeit: Date.now() }); console.log('Eingang:', e.datei, '→', r.akte); }
    }
  } catch (err) { console.error('Eingang:', err.message); } finally { eingangLaeuft = false; }
  while (eingangErledigt.length && Date.now() - eingangErledigt[0].zeit > 10 * 60 * 1000) eingangErledigt.shift();
}

/** Lose PDF aus dem Eingang übernehmen: als neue Akte oder in eine bestehende Akte (mit Anlagen, falls Inhaltsverzeichnis). */
async function eingangUebernehmen(datei, zielAkte) {
  const pfad = innerhalb(AKTEN, basename(datei));
  const daten = await readFile(pfad);
  if (zielAkte == null) {
    const r = await neueAkte(basename(datei), daten);
    await verschiebe(pfad, join(AKTEN, '.e-akte-tisch', 'eingang-erledigt', jetztPraefix() + basename(datei)));
    return r;
  }
  const ordner = innerhalb(AKTEN, zielAkte);
  const zustand = await liesZustand(ordner); zustand.dokumente ??= {};
  const praefix = jetztPraefix(), neu = [];
  const g = await liesGliederung(daten);
  if (g.eintraege.length > 0 && g.eintraege.reduce((n, x) => n + 1 + x.kinder.length, 0) > 1) {
    // Schriftsatz mit Anlagen: zerlegen, Teile mit Datum vorn in die Akte, Anlagen an ihren Schriftsatz hängen
    const tmp = join(AKTEN, '.e-akte-tisch', 'tmp-' + Date.now());
    await mkdir(tmp, { recursive: true });
    await writeFile(join(tmp, basename(datei)), daten);
    const teile = await zerlege(join(tmp, basename(datei)), tmp);
    const t = JSON.parse(await readFile(join(teile, 'tisch.json'), 'utf8'));
    const umbenannt = new Map();
    for (const [n, info] of Object.entries(t.dokumente)) {
      // Teil trägt schon sein eigenes Datum („2025-09-04 10.15 …“, aus dem Inhaltsverzeichnis)? Dann bleibt es – sonst Eingangszeit vorn
      const ziel = await frei(join(ordner, /^\d{4}-\d{2}-\d{2}/.test(n) ? n
        : praefix + (info.bezeichnung ?? n.replace(/^\d+(-\d+)?\s*/, '')).replace(/[<>:"/\\|?*]/g, ' ').slice(0, 90).trim() + '.pdf'));
      await verschiebe(join(teile, n), ziel); umbenannt.set(n, basename(ziel));
    }
    for (const [n, info] of Object.entries(t.dokumente)) {
      const neuName = umbenannt.get(n);
      zustand.dokumente[neuName] = { bezeichnung: info.bezeichnung, parent: info.parent ? umbenannt.get(info.parent) ?? null : null, neu: true };
      neu.push(neuName);
    }
    await rm(tmp, { recursive: true, force: true });
  } else {
    const ziel = await frei(join(ordner, /^\d{4}-\d{2}-\d{2}/.test(basename(datei)) ? basename(datei) : praefix + basename(datei)));
    await writeFile(ziel, daten);
    zustand.dokumente[basename(ziel)] = { parent: null, neu: true };
    neu.push(basename(ziel));
  }
  await schreibZustand(ordner, zustand);
  await verschiebe(pfad, join(ordner, '.nachgereicht', basename(datei))); // Original bleibt (unsichtbar) bei der Akte
  return { akte: zielAkte, neu };
}

async function listeAkten() {
  const ergebnis = [];
  async function lauf(ordner, tiefe) {
    if (ordner !== AKTEN && await istPdfOrdner(ordner)) {
      const rel = relative(AKTEN, ordner).split(sep).join('/');
      ergebnis.push({ id: rel, name: rel === '' ? basename(AKTEN) : rel.replaceAll('/', ' › ') });
    }
    if (tiefe >= 3) return;
    for (const e of await readdir(ordner, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.') && !(ordner !== AKTEN && KEINE_AKTE.has(e.name))) await lauf(join(ordner, e.name), tiefe + 1);
    }
  }
  await mkdir(AKTEN, { recursive: true });
  await lauf(AKTEN, 0);
  return ergebnis.sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

async function liesZustand(ordner) {
  try { return JSON.parse(await readFile(join(ordner, 'tisch.json'), 'utf8')); } catch { return { dokumente: {} }; }
}
async function schreibZustand(ordner, zustand) {
  const ziel = join(ordner, 'tisch.json');
  await writeFile(ziel + '.neu', JSON.stringify(zustand, null, 1), 'utf8');
  await rename(ziel + '.neu', ziel);
}

const gliederungsCache = new Map(); // pfad -> {mtime, gliederung}
async function gliederungVon(pfad) {
  const s = await stat(pfad);
  const c = gliederungsCache.get(pfad);
  if (c && c.mtime === s.mtimeMs) return c;
  const g = await liesGliederung(await readFile(pfad));
  const eintrag = { mtime: s.mtimeMs, ...g };
  gliederungsCache.set(pfad, eintrag);
  return eintrag;
}

const textCache = new Map(); // pfad -> {mtime, text}
async function textVon(pfad) {
  const s = await stat(pfad);
  const c = textCache.get(pfad);
  if (c && c.mtime === s.mtimeMs) return c.text;
  const text = await liesText(await readFile(pfad));
  textCache.set(pfad, { mtime: s.mtimeMs, text });
  return text;
}

// Word-Blätter (Hans 14.12.2026): .docx in „Schriftsätze“ liegen als Blatt auf dem Tisch und ziehen nach Änderungen nach
async function wordBlaetter(id) {
  const ordner = innerhalb(AKTEN, id);
  const zustand = await liesZustand(ordner);
  const { auftraege, geaendert } = await wordPlan(ordner, zustand);
  if (geaendert) await schreibZustand(ordner, zustand);
  wordUmwandeln(ordner, auftraege, async (blaetter) => {
    for (const b of blaetter) eingangErledigt.push({ datei: b, akte: id, neueAkte: false, zeit: Date.now() }); // offene Fenster laden neu
    console.log('Word-Blatt:', id, blaetter.join(', '));
  });
  return zustand;
}
setInterval(async () => { try { for (const a of await listeAkten()) await wordBlaetter(a.id); } catch (e) { console.log('Word-Blätter:', e.message); } }, 45 * 1000);

// Rubrikname und -farbe in tisch.json wie die aktuelle RA-MICRO-Liste halten (14.12.2026: Farben waren mit vertauschtem Rot/Blau gespeichert)
async function rubrikenAuffrischen(ordner, zustand) {
  if (OHNE_RAMICRO) return;
  let liste; try { liste = await liesRubriken(); } catch { return; }
  if (!liste?.size) return; // Laptop: keine RA-MICRO-Daten – gespeicherte Werte bleiben
  let anders = false;
  for (const e of Object.values(zustand.dokumente ?? {})) {
    const r = e?.rubrik ? liste.get(String(e.rubrik).trim()) : null;
    if (r && (e.rubrikName !== r.name || e.rubrikFarbe !== r.farbe)) { e.rubrikName = r.name; e.rubrikFarbe = r.farbe; anders = true; }
  }
  if (anders) await schreibZustand(ordner, zustand);
}
async function ladeAkte(id) {
  const ordner = innerhalb(AKTEN, id);
  const zustand = await wordBlaetter(id).catch(() => liesZustand(ordner));
  await rubrikenAuffrischen(ordner, zustand);
  const dateien = (await readdir(ordner, { withFileTypes: true }))
    .filter((e) => e.isFile() && extname(e.name).toLowerCase() === '.pdf').map((e) => e.name);
  const infos = [];
  for (const d of dateien) {
    let seiten = 0, gliederung = 0, herkunft = 'gegner';
    try { const g = await gliederungVon(join(ordner, d)); seiten = g.seiten; gliederung = g.eintraege.length; herkunft = g.herkunft; } catch { /* defekte Datei */ }
    infos.push({ datei: d, seiten, gliederung, herkunft });
  }
  const dokumente = ordneAkte(infos, zustand);
  // Termin aus den Schreiben des Gerichts (in tisch.json von Hand festlegbar: "termin")
  let termin = zustand.termin ?? null;
  if (!termin) {
    const texte = [];
    for (const d of dokumente.filter((x) => x.art !== 'anlage' && x.herkunft === 'gericht')) {
      try { texte.push({ datei: d.datei, datum: (d.datum ?? '') + (d.zeit ?? ''), text: await textVon(join(ordner, d.datei)) }); } catch { /* ohne Text */ }
    }
    texte.sort((a, b) => a.datum.localeCompare(b.datum));
    termin = terminAus(texte);
  }
  return { id, name: id === '' ? basename(AKTEN) : id.split('/').pop(), dokumente, zustand, termin };
}

function json(res, code, daten) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(daten));
}
async function koerper(req, grenze = 500 * 1024 * 1024) {
  const teile = []; let n = 0;
  for await (const t of req) { n += t.length; if (n > grenze) throw Object.assign(new Error('Datei zu groß'), { code: 413 }); teile.push(t); }
  return Buffer.concat(teile);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const q = (k) => url.searchParams.get(k);
    if (url.pathname === '/api/stand') return json(res, 200, { stand: GESTARTET });
    if (url.pathname === '/api/akten' && req.method === 'GET') return json(res, 200, { ordner: AKTEN, akten: await listeAkten(), quelle: OHNE_RAMICRO ? 'ordner' : 'ramicro' });
    if (url.pathname.startsWith('/api/ramicro/') && OHNE_RAMICRO) return json(res, 404, { fehler: 'In dieser Fassung gibt es keine Verbindung zu RA-MICRO.' });
    if (url.pathname === '/api/briefkopf' && req.method === 'GET') return json(res, 200, { briefkopf: await liesBriefkopf(EINSTELLUNGEN()) });
    if (url.pathname === '/api/briefkopf' && req.method === 'PUT') {
      // beim ersten Start ausgefüllt: { titel, zeilen[] } → einstellungen.json „briefkopf“
      const b = await jsonKoerper(req, 32 * 1024);
      const zeilen = (Array.isArray(b.zeilen) ? b.zeilen : []).map((z) => String(z ?? '').slice(0, 120)).slice(0, 12);
      let e = {}; try { e = JSON.parse(await readFile(EINSTELLUNGEN(), 'utf8')); } catch { /* neu */ }
      e.briefkopf = { titel: String(b.titel ?? '').slice(0, 120), zeilen };
      if (!e.briefkopf.titel.trim()) delete e.briefkopf;
      await mkdir(dirname(EINSTELLUNGEN()), { recursive: true });
      await writeFile(EINSTELLUNGEN(), JSON.stringify(e, null, 1), 'utf8');
      await briefkopfAnwenden(EINSTELLUNGEN());
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/akte' && req.method === 'GET') return json(res, 200, await ladeAkte(q('id') ?? ''));
    if (url.pathname === '/api/pdf' && req.method === 'GET') {
      const pfad = innerhalb(innerhalb(AKTEN, q('akte') ?? ''), q('datei'));
      if (extname(pfad).toLowerCase() !== '.pdf') return json(res, 400, { fehler: 'keine PDF' });
      const s = await stat(pfad);
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': s.size, 'Cache-Control': 'no-cache' });
      return createReadStream(pfad).pipe(res);
    }
    if (url.pathname === '/api/zustand' && req.method === 'PUT') {
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      const zustand = await jsonKoerper(req, 5 * 1024 * 1024);
      for (const [k, v] of Object.entries((await liesZustand(ordner)).dokumente ?? {})) {
        if (v?.word && !(zustand.dokumente ??= {})[k]?.word && extname(k).toLowerCase() === '.pdf' && await stat(join(ordner, k)).then(() => true, () => false)) zustand.dokumente[k] = { ...(zustand.dokumente[k] ?? {}), word: v.word, herkunft: zustand.dokumente[k]?.herkunft ?? v.herkunft };
      }
      await schreibZustand(ordner, zustand);
      if (zustand.mitnehmen || ORT.rolle === 'laptop') bald();
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/zerlegen' && req.method === 'POST') {
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      const neu = await zerlege(innerhalb(ordner, q('datei')), ordner);
      return json(res, 200, { akte: relative(AKTEN, neu).split(sep).join('/') });
    }
    if (url.pathname === '/api/zerlegen-seiten' && req.method === 'POST') {
      // Zerlegen nach Seitenmerkmalen (ohne Inhaltsverzeichnis): eine Datei der Akte an Ort und Stelle
      // in Schriftsatz + Anlagen trennen. Mit "segmente" (von Claude geprüft) oder als Vorschlag.
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      const datei = basename(q('datei') ?? '');
      let segmente = null;
      try { const b = (await koerper(req, 1024 * 1024)).toString('utf8'); if (b.trim()) segmente = JSON.parse(b).segmente ?? JSON.parse(b); } catch { /* kein Körper */ }
      if (!Array.isArray(segmente) || !segmente.length) {
        const m = await seitenMerkmale(await readFile(innerhalb(ordner, datei)));
        segmente = vorschlagSegmente(m);
      }
      const r = await zerlegeInAkte(ordner, datei, segmente);
      return json(res, 200, { ok: true, dateien: r.dateien, kopf: r.kopf });
    }
    if (url.pathname === '/api/merkmale' && req.method === 'GET') {
      // Seitenmerkmale + automatischer Abschnittsvorschlag (für „Claude in der App“ / zum Prüfen)
      const m = await seitenMerkmale(await readFile(innerhalb(innerhalb(AKTEN, q('akte') ?? ''), basename(q('datei') ?? ''))));
      return json(res, 200, { seiten: m.seiten, vorschlag: vorschlagSegmente(m) });
    }
    if (url.pathname === '/api/text' && req.method === 'GET') {
      // Text einer Datei – für eine Claude-Sitzung, die „Befehle auf Zuruf“ erledigt (Stellen lesen, dann markieren)
      const pfad = innerhalb(innerhalb(AKTEN, q('akte') ?? ''), basename(q('datei') ?? ''));
      const daten = await readFile(pfad);
      if (q('positionen') === '1') return json(res, 200, { seiten: await liesTextPositionen(daten) });
      const text = await liesText(daten);
      return json(res, 200, { seiten: text.split(/\f/).length > 1 ? text.split(/\f/) : [text] });
    }
    if (url.pathname === '/api/claude/anmerkungen' && req.method === 'POST') {
      // Befehle auf Zuruf: Exzerpt, Lesezeichen, Haftnotiz, Markierung (auch „markierung-text“: Server findet die Stelle)
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      const b = await jsonKoerper(req, 2 * 1024 * 1024);
      const aktionen = Array.isArray(b) ? b : (b.aktionen ?? []);
      const r = await wendeBefehleAn(ordner, aktionen);
      return json(res, 200, { ok: true, ...r });
    }
    if (url.pathname === '/api/ramicro/ordner' && req.method === 'GET') {
      // Unterordner einer Akte in RA-MICRO mit Zahl der Dokumente (für die Auswahl beim Holen). Nur lesen.
      try {
        const r = await liesRamicroOrdner(q('az') ?? '');
        const a = aktenzeichen(q('az')); const nr = `${a.nr}/${String(a.jahr).slice(2)}`;
        const schon = (await listeAkten()).filter((x) => aktenNr(x.id.split('/')[0]) === nr).map((x) => x.id);
        const ordner = r.ordner.map((o) => ({ ...o, liegt: schon.some((id) => istProzessteil(o.name) ? !id.includes('/') : id.split('/').slice(1).join('/') === ordnerName(o.name)) }));
        return json(res, 200, { ...r, ordner, aufDemTisch: schon });
      } catch (e) { return json(res, 400, { fehler: ramicroFehler(e) }); }
    }
    if (url.pathname === '/api/ramicro/rubriken' && req.method === 'GET') return json(res, 200, { rubriken: await rubrikListe() });
    if (url.pathname === '/api/ramicro/akte' && req.method === 'GET') {
      // Vorschau: was liegt in RA-MICRO im Ordner (Standard Prozessteil)? Nur lesen.
      try { return json(res, 200, await liesRamicroAkte(q('az') ?? '', q('ordner') ?? 'Prozessteil')); }
      catch (e) { return json(res, 400, { fehler: e.message }); }
    }
    if (url.pathname === '/api/ramicro/holen' && req.method === 'POST') {
      // „Akte holen“: Prozessteil aus RA-MICROs Datenbank auf den Tisch (neue Akte oder Nachholen in die vorhandene)
      const b = await jsonKoerper(req, 64 * 1024, true);
      const a = aktenzeichen(b.az);
      if (!a) return json(res, 400, { fehler: 'Bitte das Aktenzeichen so eingeben: 12/34' });
      const nr = `${a.nr}/${String(a.jahr).slice(2)}`;
      // vorhandene Akte: gleiche Aktennummer im obersten Ordnernamen (auch wenn dort nur Unterordner-Tische liegen)
      const schon = (await listeAkten()).find((x) => aktenNr(x.id.split('/')[0]) === nr);
      const ordnerWahl = (Array.isArray(b.ordner) ? b.ordner : [b.ordner || 'Prozessteil']).filter(Boolean);
      const ergebnisse = [];
      try {
        // Ordner nacheinander (Word-Umwandlung je Ordner); ein Fehler in einem Ordner hält die anderen nicht auf
        for (const o of ordnerWahl) {
          try {
            const r = await holeAkte(AKTEN, b.az, { ziel: schon ? innerhalb(AKTEN, schon.id.split('/')[0]) : null, ordner: o });
            ergebnisse.push({ ok: true, ordnerName: o, ...r, id: relative(AKTEN, r.ordner).split(sep).join('/') });
          } catch (e) {
            if (ordnerWahl.length === 1) throw e;
            ergebnisse.push({ ok: false, ordnerName: o, fehler: ramicroFehler(e) });
          }
        }
        // Rückgabe wie bisher (erster Ordner) + alle Ergebnisse
        return json(res, 200, { ...ergebnisse.find((x) => x.ok), ok: true, ergebnisse });
      } catch (e) {
        return json(res, 400, { fehler: ramicroFehler(e) });
      }
    }
    if (url.pathname === '/api/claude/stempeln' && req.method === 'POST') {
      // Anlagenstempel nachholen: {dateien:[{datei, text?}]} – ohne text aus dem Titel („Anlage K1“). Original → .original\ungestempelt\
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      const b = await jsonKoerper(req, 1024 * 1024);
      const getan = [];
      for (const e of b.dateien ?? []) {
        const datei = sauberName(e.datei), text = e.text ?? stempelText(datei.replace(/\.pdf$/i, ''));
        if (!text) { getan.push({ datei, fehler: 'kein Stempeltext' }); continue; }
        getan.push(await stempleDatei(ordner, datei, text));
      }
      return json(res, 200, { ok: true, getan });
    }
    if (url.pathname === '/api/claude/relation' && req.method === 'POST') {
      // Relationstabelle (Punkt 4) füllen: {rubrum?, zeilen:[…], ersetzen?} – Hans bearbeitet sie danach am Tisch
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      const b = await jsonKoerper(req, 2 * 1024 * 1024);
      const r = await setzeRelation(ordner, b);
      return json(res, 200, { ok: true, ...r });
    }
    if (url.pathname === '/api/eingang' && req.method === 'GET') return json(res, 200, { offen: await eingangListe(), erledigt: eingangErledigt });
    if (url.pathname === '/api/eingang' && req.method === 'POST') {
      const ziel = q('ziel'); // Akten-ID oder „neu“
      return json(res, 200, await eingangUebernehmen(q('datei') ?? '', ziel === 'neu' ? null : ziel));
    }
    if (url.pathname === '/api/ablegen' && req.method === 'POST') {
      // einzelnes Dokument nachträglich in die geöffnete Akte legen (Name bekommt vorn Datum und Uhrzeit, wie aus der E-Akte)
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      let name = basename(q('name') ?? 'Dokument.pdf').replace(/[<>:"/\\|?*]/g, '_');
      if (extname(name).toLowerCase() !== '.pdf') return json(res, 400, { fehler: 'Nur PDF-Dateien' });
      const daten = await koerper(req);
      // Ganze Prozessakte (PDF mit Inhaltsverzeichnis)? Dann wird daraus eine neue Akte, auch wenn eine Akte offen ist.
      if ((await liesGliederung(daten)).eintraege.length > 1) return json(res, 200, await neueAkte(name, daten));
      if (!/^\d{4}-\d{2}-\d{2}/.test(name)) {
        const j = new Date(); const zz = (n) => String(n).padStart(2, '0');
        name = `${j.getFullYear()}-${zz(j.getMonth() + 1)}-${zz(j.getDate())} ${zz(j.getHours())}.${zz(j.getMinutes())} ${name}`;
      }
      const stamm = name.replace(/\.pdf$/i, '');
      for (let i = 2; await stat(join(ordner, name)).then(() => true, () => false); i++) name = `${stamm} (${i}).pdf`;
      await writeFile(join(ordner, name), daten);
      return json(res, 200, { datei: name });
    }
    if (url.pathname === '/api/hochladen' && req.method === 'POST') {
      const name = basename(q('name') ?? 'Akte.pdf').replace(/[<>:"/\\|?*]/g, '_');
      if (extname(name).toLowerCase() !== '.pdf') return json(res, 400, { fehler: 'Nur PDF-Dateien' });
      return json(res, 200, await neueAkte(name, await koerper(req)));
    }
    if (url.pathname === '/api/einstellungen' && req.method === 'GET') {
      try { return json(res, 200, JSON.parse(await readFile(EINSTELLUNGEN(), 'utf8'))); } catch { return json(res, 200, {}); }
    }
    if (url.pathname === '/api/einstellungen' && req.method === 'PUT') {
      const e = await jsonKoerper(req, 64 * 1024);
      await mkdir(dirname(EINSTELLUNGEN()), { recursive: true });
      await writeFile(EINSTELLUNGEN(), JSON.stringify(e, null, 1), 'utf8');
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/auftraege' && req.method === 'GET') return json(res, 200, { auftraege: await liesAuftraege() });
    if (url.pathname === '/api/auftrag' && req.method === 'POST') {
      // Hans tippt einen Auftrag für Claude. Wird gesammelt; eine Claude-Sitzung arbeitet ihn ab (offline, kein Schlüssel).
      const b = await jsonKoerper(req);
      const text = String(b.text ?? '').trim().slice(0, 2000);
      if (!text) return json(res, 400, { fehler: 'Kein Text' });
      const eintrag = { id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), zeit: new Date().toISOString(),
        akte: b.akte ?? null, text, status: 'offen', an: 'juristen', quelle: b.quelle === 'diktat' ? 'diktat' : 'kasten' };
      await mitAuftraegen((l) => { l.unshift(eintrag); });
      return json(res, 200, { ok: true, auftrag: eintrag });
    }
    if (url.pathname === '/api/auftrag' && req.method === 'PUT') {
      // Status ändern: von einer Claude-Sitzung ('in Arbeit'/'erledigt'/'abgelehnt' + antwort, oder 'rueckfrage' + frage)
      // oder von Hans (zurückziehen = 'abgelehnt')
      const b = await jsonKoerper(req);
      const r = await mitAuftraegen(async (l) => {
        const a = l.find((x) => x.id === b.id);
        if (!a) return { status: 404, fehler: 'Auftrag nicht gefunden' };
        if (b.status === 'rueckfrage') {
          const frage = String(b.frage ?? '').trim().slice(0, 2000);
          if (!frage) return { status: 400, fehler: 'Rückfrage ohne Frage' };
          a.status = 'rueckfrage'; delete a.arbeitSeit;
          a.rueckfrage = { frage, zeit: new Date().toISOString() };
          (a.verlauf ??= []).push({ zeit: a.rueckfrage.zeit, frage });
          if (b.mail !== false && !OHNE_RAMICRO) { // Paket: keine E-Mail, Rückfrage steht nur im Kasten
            const m = await schickeRueckfrage(a);
            a.rueckfrage.gemailt = !!m.ok; if (!m.ok) a.rueckfrage.mailFehler = m.fehler; else a.rueckfrage.betreff = m.betreff;
          }
          return { status: 200, ok: true, gemailt: a.rueckfrage.gemailt ?? false, mailFehler: a.rueckfrage.mailFehler };
        }
        if (b.status) a.status = String(b.status).slice(0, 20);
        if (a.status !== 'in Arbeit') delete a.arbeitSeit; else a.arbeitSeit ??= new Date().toISOString();
        if (b.antwort != null) a.antwort = String(b.antwort).slice(0, 4000);
        if (a.status === 'erledigt' || a.status === 'abgelehnt') a.erledigtZeit = new Date().toISOString();
        return { status: 200, ok: true };
      });
      const { status: st, ...rest } = r; return json(res, st, rest);
    }
    if (url.pathname === '/api/juristen/abholen' && req.method === 'POST') {
      // Für die selbsttätig gestartete Claude-Sitzung: nächsten freien Auftrag holen und als „in Arbeit“ belegen.
      // Hängt ein Auftrag länger als ARBEIT_FRIST_MIN in Arbeit (Sitzung abgebrochen), wird er wieder frei (höchstens 3 Versuche).
      const r = await mitAuftraegen((l) => {
        const jetzt = Date.now();
        for (const a of l) if (a.status === 'in Arbeit' && a.arbeitSeit && jetzt - Date.parse(a.arbeitSeit) > ARBEIT_FRIST_MIN * 60000) {
          if ((a.versuche ?? 1) >= 3) { a.status = 'abgelehnt'; a.antwort = 'Dreimal ohne Ergebnis abgebrochen – bitte neu stellen oder Günther fragen.'; a.erledigtZeit = new Date().toISOString(); }
          else { a.status = 'offen'; delete a.arbeitSeit; }
        }
        const frei = l.filter((a) => a.status === 'offen').sort((x, y) => x.zeit.localeCompare(y.zeit))[0];
        if (!frei) return { leer: true, rueckfragen: l.filter((a) => a.status === 'rueckfrage').length };
        frei.status = 'in Arbeit'; frei.arbeitSeit = new Date().toISOString(); frei.versuche = (frei.versuche ?? 0) + 1;
        return { auftrag: frei, aktenzeichen: azAus(frei.akte) };
      });
      return json(res, 200, r);
    }
    if (url.pathname === '/api/juristen/antwort' && req.method === 'POST') {
      // Antwort von Hans auf eine Rückfrage: aus dem Kasten (id) oder aus einem Diktat/einer E-Mail über Günther (id oder az).
      const b = await jsonKoerper(req);
      const text = String(b.text ?? '').trim();
      if (!text) return json(res, 400, { fehler: 'Keine Antwort' });
      const quelle = ['kasten', 'diktat', 'e-mail'].includes(b.quelle) ? b.quelle : 'kasten';
      const r = await mitAuftraegen((l) => {
        let a = b.id ? l.find((x) => x.id === b.id) : null;
        if (!a && b.az) {
          const az = String(b.az).replace('-', '/').replace(/^0+/, '');
          a = l.filter((x) => x.status === 'rueckfrage' && azAus(x.akte) === az).sort((x, y) => y.rueckfrage.zeit.localeCompare(x.rueckfrage.zeit))[0];
        }
        if (!a) return { status: 404, fehler: 'Keine offene Rückfrage gefunden' };
        antwortDazu(a, text, quelle);
        return { status: 200, ok: true, id: a.id };
      });
      const { status: st, ...rest } = r; return json(res, st, rest);
    }
    if (url.pathname === '/api/mitnehmen' && req.method === 'GET') {
      const id = q('akte') ?? '';
      const staende = (await liesAlleStaende(AKTEN)).map((s) => ({ rechner: s.rechner, name: s.name, hier: s.rechner === RECHNER, ...(s.akten[id] ?? { fehlt: true }) }));
      return json(res, 200, { rolle: ORT.rolle, letzterAbgleich, staende });
    }
    if (url.pathname === '/api/entwuerfe' && req.method === 'GET') return json(res, 200, await entwuerfe(innerhalb(AKTEN, q('akte') ?? '')));
    if (url.pathname === '/api/oeffnen' && req.method === 'POST') {
      const pfad = innerhalb(innerhalb(innerhalb(AKTEN, q('akte') ?? ''), ENTWURF_ORDNER), q('datei'));
      if (extname(pfad).toLowerCase() !== '.docx') return json(res, 400, { fehler: 'keine Word-Datei' });
      await stat(pfad); oeffneMitWindows(pfad);
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/schriftsatz' && req.method === 'POST') {
      const id = q('akte') ?? ''; const ordner = innerhalb(AKTEN, id);
      const titel = (q('titel') ?? '').replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
      const a = await ladeAkte(id);
      const eigene = a.dokumente.filter((d) => d.art !== 'anlage' && d.herkunft === 'eigen')
        .sort((x, y) => ((x.datum ?? '') + (x.zeit ?? '')).localeCompare((y.datum ?? '') + (y.zeit ?? '')));
      let text = '';
      for (const d of eigene.reverse()) {
        try { const t = await textVon(join(ordner, d.datei)); if (!text) text = t; if (/In dem Rechtsstreit/.test(t)) { text = t; break; } } catch { /* ohne Text */ }
      }
      // Musterakte (tisch.json "anonym": true): nur Briefkopf und „In dem Rechtsstreit …“, keine Angaben aus der Akte
      const kopf = a.zustand?.anonym ? {} : kopfAus(text, a.termin);
      const heute = new Date(); const tag = heute.toISOString().slice(0, 10);
      await mkdir(join(ordner, ENTWURF_ORDNER), { recursive: true });
      let name = `${tag} ${titel || 'Schriftsatz'}.docx`;
      for (let i = 2; await stat(join(ordner, ENTWURF_ORDNER, name)).then(() => true, () => false); i++) name = `${tag} ${titel || 'Schriftsatz'} (${i}).docx`;
      const pfad = join(ordner, ENTWURF_ORDNER, name);
      await writeFile(pfad, schriftsatzDocx({ kopf, titel, datum: heute, briefkopf: await liesBriefkopf(EINSTELLUNGEN()) }));
      if (q('oeffnen') !== 'nein') oeffneMitWindows(pfad);
      return json(res, 200, { datei: name, kopf });
    }
    if (url.pathname === '/api/akte-text' && req.method === 'GET') {
      // Punkt 5: „Claude geht auf alles auf dem Tisch ein“ – ganze Akte als Text + Struktur + Relation/Exzerpt/Notizen.
      const id = q('akte') ?? ''; const ordner = innerhalb(AKTEN, id);
      const a = await ladeAkte(id);
      const zd = a.zustand?.dokumente ?? {};
      const mitText = q('text') !== 'nein';
      const dokumente = [];
      for (const d of a.dokumente) {
        const s = zd[d.datei] ?? {};
        let text = '';
        if (mitText) { try { text = await textVon(join(ordner, d.datei)); } catch { text = ''; } }
        dokumente.push({
          datei: d.datei, titel: d.titel, art: d.art, parent: d.parent ?? null, herkunft: d.herkunft,
          datum: d.datum ?? null, zeit: d.zeit ?? null, seiten: d.seiten, bezeichnung: d.bezeichnung ?? null,
          teppich: !!s.teppich,
          markierungen: (s.markierungen ?? []).map((m) => ({ seite: m.seite })),
          notizen: (s.notizen ?? []).map((n) => ({ seite: n.seite, text: n.text ?? '' })),
          lesezeichen: s.lesezeichen ?? [], blatt: s.blatt ?? null, text,
        });
      }
      const titelVon = (datei) => a.dokumente.find((d) => d.datei === datei)?.titel ?? datei;
      const exzerpt = (a.zustand?.exzerpt ?? []).map((e) => ({ datei: e.datei, titel: titelVon(e.datei), seite: e.seite }));
      const einlagen = (a.zustand?.einlagen ?? []).map((e) => ({ titel: e.titel ?? '', kopf: !!e.kopf, html: e.html ?? '' }));
      return json(res, 200, { akte: a.name, id, termin: a.termin, anonym: !!a.zustand?.anonym,
        relation: a.zustand?.relation ?? { zeilen: [] }, exzerpt, einlagen, dokumente });
    }
    if (url.pathname === '/api/claude/schriftsatz' && req.method === 'POST') {
      // Punkt 5: Claude schreibt einen Schriftsatz-Entwurf (Briefkopf/Rubrum wie /api/schriftsatz, Text von Claude).
      const id = q('akte') ?? ''; const ordner = innerhalb(AKTEN, id);
      const b = await jsonKoerper(req, 4 * 1024 * 1024);
      const titel = String(b.titel ?? '').replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
      const absaetze = Array.isArray(b.absaetze) ? b.absaetze.slice(0, 500).map((p) => ({ text: String(p?.text ?? ''), stil: p?.stil })) : [];
      const a = await ladeAkte(id);
      const eigene = a.dokumente.filter((d) => d.art !== 'anlage' && d.herkunft === 'eigen')
        .sort((x, y) => ((x.datum ?? '') + (x.zeit ?? '')).localeCompare((y.datum ?? '') + (y.zeit ?? '')));
      let text = '';
      for (const d of eigene.reverse()) {
        try { const t = await textVon(join(ordner, d.datei)); if (!text) text = t; if (/In dem Rechtsstreit/.test(t)) { text = t; break; } } catch { /* ohne Text */ }
      }
      const kopf = a.zustand?.anonym ? {} : kopfAus(text, a.termin);
      const heute = new Date(); const tag = heute.toISOString().slice(0, 10);
      await mkdir(join(ordner, ENTWURF_ORDNER), { recursive: true });
      let name = `${tag} ${titel || 'Schriftsatz'}.docx`;
      for (let i = 2; await stat(join(ordner, ENTWURF_ORDNER, name)).then(() => true, () => false); i++) name = `${tag} ${titel || 'Schriftsatz'} (${i}).docx`;
      const pfad = join(ordner, ENTWURF_ORDNER, name);
      await writeFile(pfad, schriftsatzDocx({ kopf, titel, datum: heute, absaetze, briefkopf: await liesBriefkopf(EINSTELLUNGEN()) }));
      if (q('oeffnen') !== 'nein') oeffneMitWindows(pfad);
      return json(res, 200, { datei: name, kopf, absaetze: absaetze.length });
    }
    if (url.pathname === '/api/buch' && req.method === 'POST') {
      const id = q('akte') ?? ''; const ordner = innerhalb(AKTEN, id);
      const was = q('was') === 'exzerpt' ? 'exzerpt' : 'akte';
      const a = await ladeAkte(id);
      const { daten, seiten } = await baueBuch(ordner, a, was);
      await mkdir(join(ordner, AUSGABE_ORDNER), { recursive: true });
      const name = await freierName(join(ordner, AUSGABE_ORDNER), `${zeitstempel()} ${was === 'exzerpt' ? 'Exzerpt' : 'Akte'} ${sauberName(a.name)}.pdf`);
      const pfad = join(ordner, AUSGABE_ORDNER, name);
      await writeFile(pfad, daten);
      if (q('oeffnen') !== 'nein') oeffneMitWindows(pfad);
      return json(res, 200, { datei: name, seiten });
    }
    if (url.pathname === '/api/medien' && req.method === 'GET') {
      const ordner = join(innerhalb(AKTEN, q('akte') ?? ''), BEWEIS_ORDNER);
      const liste = [];
      for (const e of await readdir(ordner, { withFileTypes: true }).catch(() => [])) {
        if (!e.isFile() || !MEDIEN_TYPEN[extname(e.name).toLowerCase()]) continue;
        const s = await stat(join(ordner, e.name)); liste.push({ datei: e.name, groesse: s.size, geaendert: s.mtimeMs });
      }
      return json(res, 200, liste.sort((x, y) => x.datei.localeCompare(y.datei, 'de')));
    }
    if (url.pathname === '/api/medium' && req.method === 'GET') {
      const pfad = innerhalb(join(innerhalb(AKTEN, q('akte') ?? ''), BEWEIS_ORDNER), q('datei'));
      const typ = MEDIEN_TYPEN[extname(pfad).toLowerCase()]; if (!typ) return json(res, 400, { fehler: 'keine Ton-, Video- oder Bilddatei' });
      const s = await stat(pfad);
      const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (r) { // Vor- und Zurückspulen
        let von = r[1] === '' ? Math.max(0, s.size - Number(r[2])) : Number(r[1]);
        let bis = r[1] !== '' && r[2] !== '' ? Math.min(Number(r[2]), s.size - 1) : s.size - 1;
        if (von > bis || von >= s.size) { res.writeHead(416, { 'Content-Range': `bytes */${s.size}` }); return res.end(); }
        res.writeHead(206, { 'Content-Type': typ, 'Content-Length': bis - von + 1, 'Content-Range': `bytes ${von}-${bis}/${s.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
        return createReadStream(pfad, { start: von, end: bis }).pipe(res);
      }
      res.writeHead(200, { 'Content-Type': typ, 'Content-Length': s.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
      return createReadStream(pfad).pipe(res);
    }
    if (url.pathname === '/api/medium' && req.method === 'POST') {
      const ordner = join(innerhalb(AKTEN, q('akte') ?? ''), BEWEIS_ORDNER);
      const name0 = sauberName(q('name')); if (!MEDIEN_TYPEN[extname(name0).toLowerCase()]) return json(res, 400, { fehler: 'Nur Ton-, Video- und Bilddateien' });
      await mkdir(ordner, { recursive: true });
      const name = await freierName(ordner, name0);
      await pipeline(req, createWriteStream(join(ordner, name + '.teil')));
      await rename(join(ordner, name + '.teil'), join(ordner, name));
      return json(res, 200, { datei: name });
    }
    if (url.pathname === '/api/standbild' && req.method === 'POST') {
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      const jpeg = await koerper(req, 60 * 1024 * 1024);
      const quelleName = sauberName(q('quelle')); const zeit = Number(q('zeit'));
      const t = Number.isFinite(zeit) ? `${Math.floor(zeit / 60)}:${String(Math.floor(zeit % 60)).padStart(2, '0')}` : '';
      const unterschrift = `Aus den Beweismitteln: ${quelleName}${t ? ', Stelle ' + t : ''} – aufgelegt am ${new Date().toLocaleString('de-DE')}`;
      const name = await freierName(ordner, `${zeitstempel()} ${sauberName(q('name')) || 'Standbild'}.pdf`);
      await writeFile(join(ordner, name), await bildAlsPdf(jpeg, unterschrift));
      return json(res, 200, { datei: name });
    }
    if (url.pathname === '/api/nebeneinander' && req.method === 'POST') return json(res, 200, await legeNebeneinander(q('datei') ?? ''));
    // statische Dateien
    let pfad = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const datei = innerhalb(OEFFENTLICH, '.' + pfad);
    const inhalt = await readFile(datei);
    res.writeHead(200, { 'Content-Type': TYPEN[extname(datei).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(inhalt);
  } catch (e) {
    const code = e.code === 'ENOENT' ? 404 : (typeof e.code === 'number' ? e.code : 500);
    if (code === 500) console.error(e);
    json(res, code, { fehler: e.message });
  }
});

function starteAbgleich() { abgleichen(ORT); }
let baldTimer = null;
function bald() { clearTimeout(baldTimer); baldTimer = setTimeout(starteAbgleich, 5000); }
setInterval(eingangAutomatik, 8000); setTimeout(eingangAutomatik, 2000);
if (!OHNE_RAMICRO) {
  setTimeout(starteAbgleich, 3000);
  setInterval(() => holeMailAntworten().catch((e) => console.error('Mail-Abruf:', e.message)), 2 * 60 * 1000);
  // Laptop: alle 2 Minuten (im Kanzleinetz hin und zurück), Kanzleirechner: alle 10 Minuten nur Stand melden
  setInterval(starteAbgleich, (ORT.rolle === 'laptop' ? 2 : 10) * 60 * 1000);
}

// Starter und Verknüpfungen selbst erneuern (14.12.2026): Ist „RAM-Desk einrichten.ps1“ in OneDrive neuer als die letzte
// Einrichtung dieses Rechners, wird sie still ausgeführt (ohne Neustart). Anlass: K-P hatte noch Starter/Icon vom 13.12. früh.
function einrichtungPruefen() {
  if (process.platform !== 'win32' || process.env.PORT || process.env.AKTEN_DIR) return; // nur der echte Tisch, nicht Probeserver
  const programm = resolve(HIER, '..');
  if (!/E-Akte-Tisch-Programm$/i.test(programm)) return; // läuft nicht aus dem fest eingerichteten Programmordner
  const od = process.env.OneDriveCommercial ?? process.env.OneDrive; if (!od) return;
  const skript = join(od, 'A Claude', 'Apps', 'E-Akte-Tisch', 'RAM-Desk einrichten.ps1');
  (async () => {
    try {
      const s = await stat(skript);
      let bisher = 0; try { bisher = Date.parse((await readFile(join(programm, 'eingerichtet.txt'), 'utf8')).replace(/^\uFEFF/, '').trim()) || 0; } catch { /* nie */ }
      if (s.mtimeMs <= bisher + 1000) return;
      console.log('Einrichtung ist neuer – Starter und Verknüpfungen werden erneuert');
      const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', skript, '-OhneNeustart'], { windowsHide: true });
      let aus = ''; p.stdout.on('data', (d) => (aus += d)); p.stderr.on('data', (d) => (aus += d));
      p.on('close', (c) => console.log(`Einrichtung erneuert (Code ${c}): ${aus.trim().slice(-300)}`));
    } catch { /* OneDrive nicht da – nichts tun */ }
  })();
}
setTimeout(einrichtungPruefen, 5000);

await briefkopfAnwenden(EINSTELLUNGEN());
server.listen(PORT, HOST, () => console.log(`RAM-Desk läuft: http://${HOST}:${PORT}  (Akten: ${AKTEN})`));
