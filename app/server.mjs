// Akten-Tisch – kleiner Server (nur Node 22, keine npm-Pakete).
// Liefert die Oberfläche, die PDFs einer Akte und speichert den Tischzustand (tisch.json im Aktenordner).
// Nur auf diesem Rechner erreichbar (127.0.0.1).
import http from 'node:http';
import { readFile, writeFile, readdir, stat, mkdir, rename } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, resolve, relative, extname, dirname, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liesGliederung, zerlege, liesText } from './pdfwerk.mjs';
import { terminAus } from './termin.mjs';
import { ordneAkte } from './ordnen.mjs';
import { kopfAus, schriftsatzDocx } from './schriftsatz.mjs';
import { spawn } from 'node:child_process';
import { abgleichen, liesAlleStaende, RECHNER, bestimmeOrt, letzterAbgleich } from './abgleich.mjs';
const EINSTELLUNGEN = () => join(AKTEN, '.e-akte-tisch', 'einstellungen.json');
const ENTWURF_ORDNER = 'Schriftsätze';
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
  '.ttf': 'font/ttf', '.json': 'application/json' };

function innerhalb(basis, teil) {
  const p = resolve(basis, teil ?? '');
  if (p !== basis && !p.startsWith(basis + sep)) throw Object.assign(new Error('Pfad ungültig'), { code: 400 });
  return p;
}

async function istPdfOrdner(ordner) {
  const e = await readdir(ordner, { withFileTypes: true });
  return e.some((x) => x.isFile() && extname(x.name).toLowerCase() === '.pdf');
}

// Neue Akte aus einer PDF: eigener Ordner unter <Akten>\Eingang; Gesamtakte mit Inhaltsverzeichnis wird gleich zerlegt.
async function neueAkte(name, daten) {
  const ordner = join(AKTEN, 'Eingang', name.replace(/\.pdf$/i, ''));
  await mkdir(ordner, { recursive: true });
  await writeFile(join(ordner, name), daten);
  if ((await liesGliederung(daten)).eintraege.length > 1) {
    const neu = await zerlege(join(ordner, name), ordner);
    return { akte: relative(AKTEN, neu).split(sep).join('/'), zerlegt: true, neueAkte: true };
  }
  return { akte: relative(AKTEN, ordner).split(sep).join('/'), zerlegt: false, neueAkte: true };
}

async function listeAkten() {
  const ergebnis = [];
  async function lauf(ordner, tiefe) {
    if (await istPdfOrdner(ordner)) {
      const rel = relative(AKTEN, ordner).split(sep).join('/');
      ergebnis.push({ id: rel, name: rel === '' ? basename(AKTEN) : rel.replaceAll('/', ' › ') });
    }
    if (tiefe >= 3) return;
    for (const e of await readdir(ordner, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.')) await lauf(join(ordner, e.name), tiefe + 1);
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

async function ladeAkte(id) {
  const ordner = innerhalb(AKTEN, id);
  const dateien = (await readdir(ordner, { withFileTypes: true }))
    .filter((e) => e.isFile() && extname(e.name).toLowerCase() === '.pdf').map((e) => e.name);
  const zustand = await liesZustand(ordner);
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
    if (url.pathname === '/api/akten' && req.method === 'GET') return json(res, 200, { ordner: AKTEN, akten: await listeAkten() });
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
      const zustand = JSON.parse((await koerper(req, 5 * 1024 * 1024)).toString('utf8'));
      await schreibZustand(ordner, zustand);
      if (zustand.mitnehmen || ORT.rolle === 'laptop') bald();
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/zerlegen' && req.method === 'POST') {
      const ordner = innerhalb(AKTEN, q('akte') ?? '');
      const neu = await zerlege(innerhalb(ordner, q('datei')), ordner);
      return json(res, 200, { akte: relative(AKTEN, neu).split(sep).join('/') });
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
      const e = JSON.parse((await koerper(req, 64 * 1024)).toString('utf8'));
      await mkdir(dirname(EINSTELLUNGEN()), { recursive: true });
      await writeFile(EINSTELLUNGEN(), JSON.stringify(e, null, 1), 'utf8');
      return json(res, 200, { ok: true });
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
      await writeFile(pfad, schriftsatzDocx({ kopf, titel, datum: heute }));
      if (q('oeffnen') !== 'nein') oeffneMitWindows(pfad);
      return json(res, 200, { datei: name, kopf });
    }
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
setTimeout(starteAbgleich, 3000);
// Laptop: alle 2 Minuten (im Kanzleinetz hin und zurück), Kanzleirechner: alle 10 Minuten nur Stand melden
setInterval(starteAbgleich, (ORT.rolle === 'laptop' ? 2 : 10) * 60 * 1000);

server.listen(PORT, HOST, () => console.log(`Akten-Tisch läuft: http://${HOST}:${PORT}  (Akten: ${AKTEN})`));
