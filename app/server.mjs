// Akten-Tisch – kleiner Server (nur Node 22, keine npm-Pakete).
// Liefert die Oberfläche, die PDFs einer Akte und speichert den Tischzustand (tisch.json im Aktenordner).
// Nur auf diesem Rechner erreichbar (127.0.0.1).
import http from 'node:http';
import { readFile, writeFile, readdir, stat, mkdir, rename, rm, copyFile, unlink } from 'node:fs/promises';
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
const aktenNr = (t) => (/^(\d{1,4})[-_/](\d{2})(?![\d-])/.exec(t.trim()) ?? []).slice(1, 3).join('/'); // „72-26_…“ → „72/26“ (RA-MICRO-Dateinamen)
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
      const ziel = await frei(join(ordner, praefix + (info.bezeichnung ?? n.replace(/^\d+(-\d+)?\s*/, '')).replace(/[<>:"/\\|?*]/g, ' ').slice(0, 90).trim() + '.pdf'));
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
setInterval(eingangAutomatik, 8000); setTimeout(eingangAutomatik, 2000);
// Laptop: alle 2 Minuten (im Kanzleinetz hin und zurück), Kanzleirechner: alle 10 Minuten nur Stand melden
setInterval(starteAbgleich, (ORT.rolle === 'laptop' ? 2 : 10) * 60 * 1000);

server.listen(PORT, HOST, () => console.log(`Akten-Tisch läuft: http://${HOST}:${PORT}  (Akten: ${AKTEN})`));
