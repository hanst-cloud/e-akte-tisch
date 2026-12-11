// Wo liegen die Akten, und wie kommen sie zwischen Kanzleirechner und Laptop hin und her? (seit 11.12.2026)
//
// Kanzleirechner (K-P): Akten in R:\Dokumente\Kanzlei\E-Akte-Tisch (verschlüsseltes R:, tägliche Sicherung).
// Laptop (S-H, erkennbar an R:\Dokumente S-H): R:\Dokumente ist dort nur die Spiegelkopie von K-P (Hardware Kanzlei,
//   Mo–Fr 10 und 16 Uhr, robocopy /MIR – was man dort ändert, wird gelöscht). Darum arbeitet der Tisch auf dem Laptop in
//   R:\Dokumente S-H\E-Akte-Tisch und gleicht selbst ab:
//   - im Kanzleinetz (\\KANZLEI-PC\R24 erreichbar): beide Richtungen, alle 2 Minuten – holt die Akten mit „Mitnehmen“,
//     bringt alles, was auf dem Laptop entstanden ist (Mitschriften, Notizen, Schriftsätze, neue Akten), zurück;
//   - sonst: holt „Mitnehmen“-Akten aus der Spiegelkopie (nur lesen).
//   Regel je Datei: die neuere gewinnt (Änderungszeit, 2 s Spielraum). Eine tisch.json, die überschrieben wird, kommt
//   vorher nach <Akten>\.e-akte-tisch\alt\. In Word geöffnete Schriftsätze bleiben unberührt.
//   Löschen (seit 11.12.2026, Hans: die Akten auf dem Tisch sind ohnehin Duplikate aus RA-MICRO): Der Laptop merkt sich in
//   .e-akte-tisch\abgleich-<RECHNER>.json, was nach dem letzten Abgleich auf beiden Seiten lag. Fehlt davon später eine
//   Datei auf einer Seite und ist sie auf der anderen unverändert, wird sie dort auch gelöscht; fehlt der ganze
//   Aktenordner, verschwindet die Akte auch auf der anderen Seite (tisch.json vorher nach alt\). Gelöscht wird nur im
//   Kanzleinetz; aus der Spiegelkopie wird nur geholt (eine auf dem Laptop gelöschte Datei wird dabei nicht zurückgeholt).
//   Ist ein Ordner nicht lesbar (Netz weg, R: nicht da), wird in diesem Durchlauf nichts gelöscht.
// AKTEN_DIR gesetzt (z. B. Paket für Kollegen) oder kein R: vorhanden: Akten wie bisher (ggf. OneDrive), ohne Netzabgleich.
import { readFile, writeFile, readdir, stat, mkdir, rename, open, copyFile, utimes, rm, rmdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { hostname } from 'node:os';
import { spawn } from 'node:child_process';
import net from 'node:net';

export const RECHNER = (process.env.E_AKTE_RECHNER ?? hostname()).toUpperCase();
export const rechnerName = (h) =>
  /KANZLEI/i.test(h) ? 'Kanzleirechner' : /SPECTRE|^S-H$|LAPTOP/i.test(h) ? 'Laptop' : h;

/** Ort der Akten und Rolle dieses Rechners. */
export function bestimmeOrt() {
  const env = process.env;
  if (env.E_AKTE_ROLLE === 'laptop') // Probebetrieb: Laptop nachstellen
    return { rolle: 'laptop', akten: resolve(env.AKTEN_DIR), netz: env.E_AKTE_NETZ ?? null, spiegel: env.E_AKTE_SPIEGEL ?? null };
  if (env.AKTEN_DIR) return { rolle: 'einzeln', akten: resolve(env.AKTEN_DIR) };
  if (process.platform === 'win32' && existsSync('R:\\Dokumente S-H'))
    return { rolle: 'laptop', akten: 'R:\\Dokumente S-H\\E-Akte-Tisch',
      netz: '\\\\KANZLEI-PC\\R24\\Dokumente\\Kanzlei\\E-Akte-Tisch', spiegel: 'R:\\Dokumente\\Kanzlei\\E-Akte-Tisch' };
  if (process.platform === 'win32' && existsSync('R:\\Dokumente\\Kanzlei'))
    return { rolle: 'kanzlei', akten: 'R:\\Dokumente\\Kanzlei\\E-Akte-Tisch' };
  const od = env.OneDriveCommercial ?? env.OneDrive;
  return { rolle: 'einzeln', akten: resolve(od ? join(od, 'Akten-Tisch Akten') : 'C:/Entwicklung/Testakte') };
}

// ---------- Hilfen ----------
const istOrdner = (p) => stat(p).then((s) => s.isDirectory(), () => false);

/** Alle Dateien eines Aktenordners: relativer Pfad → { mtime, gesperrt } (ohne .e-akte-tisch, Word-Sperrdateien).
 *  null, wenn etwas nicht lesbar war. Fehlt nur der Aktenordner selbst, die Wurzel aller Akten (aktenWurzel) ist aber
 *  da, ist die Akte dort nicht (mehr) vorhanden: leere Liste mit liste.fehlt = true. */
async function dateienIn(wurzel, aktenWurzel = null) {
  const liste = new Map();
  let fehler = false;
  async function lauf(ordner) {
    let e;
    try { e = await readdir(ordner, { withFileTypes: true }); } catch (err) {
      if (ordner === wurzel && err.code === 'ENOENT' && aktenWurzel && (await istOrdner(aktenWurzel))) liste.fehlt = true;
      else fehler = true;
      return;
    }
    const sperren = new Set(e.filter((x) => x.isFile() && x.name.startsWith('~$')).map((x) => x.name.slice(2)));
    for (const x of e) {
      const p = join(ordner, x.name);
      if (x.isDirectory()) { if (x.name !== '.e-akte-tisch') await lauf(p); continue; }
      if (!x.isFile() || x.name.startsWith('~$') || x.name.endsWith('.neu')) continue;
      const s = await stat(p).catch(() => null);
      if (s) liste.set(p.slice(wurzel.length + 1), { mtime: s.mtimeMs, gesperrt: sperren.has(x.name.slice(2)) || sperren.has(x.name) }); // Word: „~$“ statt der ersten 2 Zeichen, bei kurzen Namen davor
    }
  }
  await lauf(wurzel);
  return fehler ? null : liste;
}

/** Leere Ordner von ordner aufwärts entfernen, höchstens bis unter grenze (rmdir scheitert an nicht leeren Ordnern). */
async function leereOrdnerWeg(ordner, grenze) {
  while (ordner.length > grenze.length && ordner.startsWith(grenze)) {
    try { await rmdir(ordner); } catch { return; }
    ordner = dirname(ordner);
  }
}

async function kopiere(von, nach, sicherung) {
  await mkdir(dirname(nach), { recursive: true });
  if (sicherung && existsSync(nach)) { await mkdir(dirname(sicherung), { recursive: true }); await copyFile(nach, sicherung).catch(() => {}); }
  const s = await stat(von);
  await copyFile(von, nach + '.neu');
  await utimes(nach + '.neu', s.atime, s.mtime);
  await rename(nach + '.neu', nach);
}

const zeitstempel = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);

/** Gleicht einen Aktenordner ab. beide=false: nur von quelle nach hier, nichts löschen.
 *  wurzeln = { hier, quelle }: Wurzeln aller Akten auf beiden Seiten. vorher: { rel → mtime } nach dem letzten Abgleich.
 *  Ergebnis: { n: Zahl der Kopien/Löschungen, bekannt: neuer Stand (null = Akte ist weg) }. */
async function gleicheOrdner(hier, quelle, beide, altOrdner, akteName, wurzeln, vorher) {
  const [a, b] = await Promise.all([dateienIn(hier, wurzeln.hier), dateienIn(quelle, wurzeln.quelle)]);
  if (!a || !b) return { n: 0, bekannt: vorher }; // etwas nicht lesbar: diesmal nichts tun
  const sicherung = (rel) => join(altOrdner, `${akteName.replace(/[\\/]/g, '_')} ${zeitstempel()} ${rel.replace(/[\\/]/g, '_')}`);
  const kennt = vorher ?? {};

  // Ganzer Aktenordner auf einer Seite gelöscht, war schon abgeglichen → auf der anderen Seite auch weg.
  if (beide && Object.keys(kennt).length && a.fehlt !== b.fehlt) {
    const [weg, liste, wurzel] = a.fehlt ? [quelle, b, wurzeln.quelle] : [hier, a, wurzeln.hier];
    if ([...liste.values()].some((x) => x.gesperrt)) return { n: 0, bekannt: vorher }; // in Word offen: später
    if (liste.has('tisch.json')) await kopiere(join(weg, 'tisch.json'), sicherung('tisch.json (Akte geloescht)')).catch(() => {});
    try { await rm(weg, { recursive: true, force: true }); } catch (e) { console.error('Akte löschen', akteName, e.message); return { n: 0, bekannt: vorher }; }
    await leereOrdnerWeg(dirname(weg), wurzel);
    return { n: liste.size, bekannt: null };
  }

  const bekannt = {};
  let n = 0;
  for (const rel of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(rel), y = b.get(rel), k = kennt[rel];
    if (x?.gesperrt || y?.gesperrt) { if (k !== undefined) bekannt[rel] = k; continue; }
    const unveraendert = (d) => k !== undefined && d.mtime <= k + 2000;
    const sich = rel.endsWith('tisch.json') ? sicherung(rel) : null;
    try {
      if (x && !y && unveraendert(x)) { // auf der anderen Seite gelöscht
        if (beide) { if (sich) await kopiere(join(hier, rel), sich).catch(() => {}); await rm(join(hier, rel), { force: true }); await leereOrdnerWeg(dirname(join(hier, rel)), hier); n++; }
        else bekannt[rel] = k; // Spiegelkopie hinkt nach: nichts löschen
      } else if (y && !x && unveraendert(y)) { // hier gelöscht
        if (beide) { if (sich) await kopiere(join(quelle, rel), sich).catch(() => {}); await rm(join(quelle, rel), { force: true }); await leereOrdnerWeg(dirname(join(quelle, rel)), quelle); n++; }
        else bekannt[rel] = k; // offline: nicht wieder holen, im Kanzleinetz dann drüben löschen
      } else if (y && (!x || y.mtime > x.mtime + 2000)) { await kopiere(join(quelle, rel), join(hier, rel), x ? sich : null); n++; bekannt[rel] = y.mtime; }
      else if (beide && x && (!y || x.mtime > y.mtime + 2000)) { await kopiere(join(hier, rel), join(quelle, rel), y ? sich : null); n++; bekannt[rel] = x.mtime; }
      else if (x && y) bekannt[rel] = Math.max(x.mtime, y.mtime);
      else if (k !== undefined) bekannt[rel] = k;
    } catch (e) { console.error('Abgleich', rel, e.message); if (k !== undefined) bekannt[rel] = k; }
  }
  return { n, bekannt };
}

/** Ist der Ordner erreichbar? Bei \\RECHNER\… erst kurzer Netztest (hängt so nie lange), dann Ordner ansehen. */
function erreichbar(pfad) {
  if (!pfad) return Promise.resolve(false);
  const ordnerDa = () => stat(pfad).then((s) => s.isDirectory(), () => false);
  const m = /^\\\\([^\\]+)\\/.exec(pfad);
  if (!m) return ordnerDa();
  return new Promise((ok) => {
    const s = net.connect({ host: m[1], port: 445 });
    const ende = (r) => { s.destroy(); ok(r); };
    s.setTimeout(2500, () => ende(false));
    s.on('error', () => ende(false));
    s.on('connect', () => { s.destroy(); ordnerDa().then(ok); });
  });
}

/** Aktenordner (enthalten PDFs) unter einer Wurzel, als relative Pfade */
async function aktenOrdner(wurzel) {
  const liste = [];
  async function lauf(o, rel) {
    let e = []; try { e = await readdir(o, { withFileTypes: true }); } catch { return; }
    if (rel && e.some((x) => x.isFile() && /\.pdf$/i.test(x.name))) liste.push(rel);
    for (const x of e) if (x.isDirectory() && !x.name.startsWith('.') && x.name !== 'Schriftsätze') await lauf(join(o, x.name), rel ? join(rel, x.name) : x.name);
  }
  await lauf(wurzel, '');
  return liste;
}
const mitnehmen = async (ordner) => { try { return !!JSON.parse(await readFile(join(ordner, 'tisch.json'), 'utf8')).mitnehmen; } catch { return false; } };

// ---------- Stand je Rechner (eine Datei je Rechner, damit nie zwei in dieselbe schreiben) ----------
export function statusDatei(akten, rechner = RECHNER) { return join(akten, '.e-akte-tisch', `mitnehmen-${rechner}.json`); }

export async function liesAlleStaende(akten) {
  const o = join(akten, '.e-akte-tisch'); const staende = [];
  let namen = []; try { namen = await readdir(o); } catch { return staende; }
  for (const n of namen) {
    const m = n.match(/^mitnehmen-(.+)\.json$/); if (!m) continue;
    try { staende.push({ rechner: m[1], name: rechnerName(m[1]), akten: JSON.parse(await readFile(join(o, n), 'utf8')) }); } catch { /* halb geschrieben */ }
  }
  return staende;
}

async function schreibeStand(akten, stand, nurBeiAenderung) {
  const ziel = statusDatei(akten);
  await mkdir(dirname(ziel), { recursive: true });
  const ohneZeit = (s) => JSON.stringify(s, (k, v) => (k === 'geprueft' ? undefined : v));
  let alt = null; try { alt = JSON.parse(await readFile(ziel, 'utf8')); } catch { /* neu */ }
  if (alt && nurBeiAenderung && ohneZeit(alt) === ohneZeit(stand)) return ziel;
  await writeFile(ziel + '.neu', JSON.stringify(stand, null, 1), 'utf8'); await rename(ziel + '.neu', ziel);
  return ziel;
}

// ---------- OneDrive (nur Rolle „einzeln“ mit Akten in OneDrive): Dateien fest auf die Platte holen ----------
function anheften(ordner) {
  if (process.platform !== 'win32') return Promise.resolve();
  return new Promise((ok) => {
    const p = spawn('attrib.exe', ['+P', '-U', join(ordner, '*'), '/S', '/D'], { stdio: 'ignore', windowsHide: true });
    p.on('exit', ok); p.on('error', ok);
  });
}
async function liesGanz(pfad) {
  const f = await open(pfad, 'r');
  try { const puffer = Buffer.alloc(1 << 20); while ((await f.read(puffer, 0, puffer.length, null)).bytesRead > 0); } finally { await f.close(); }
}

// ---------- ein Durchlauf ----------
let laeuft = false;
export let letzterAbgleich = null; // { zeit, quelle, kopiert }

export async function abgleichen(ort) {
  if (laeuft) return; laeuft = true;
  try {
    const stand = {};
    const jetzt = new Date().toISOString();
    const id = (rel) => rel.split(/[\\/]/).join('/');
    if (ort.rolle === 'laptop') {
      const live = await erreichbar(ort.netz);
      const quelle = live ? ort.netz : (await erreichbar(ort.spiegel)) ? ort.spiegel : null;
      let kopiert = 0;
      if (quelle) {
        const alt = join(ort.akten, '.e-akte-tisch', 'alt');
        const auswahl = new Set(await aktenOrdner(ort.akten)); // was schon hier liegt, bleibt im Abgleich
        for (const a of await aktenOrdner(quelle)) if (await mitnehmen(join(quelle, a))) auswahl.add(a);
        const merkDatei = join(ort.akten, '.e-akte-tisch', `abgleich-${RECHNER}.json`);
        let vorher = {}; try { vorher = JSON.parse(await readFile(merkDatei, 'utf8')); } catch { /* erster Abgleich */ }
        const nachher = {};
        for (const a of auswahl) {
          const r = await gleicheOrdner(join(ort.akten, a), join(quelle, a), live, alt, a, { hier: ort.akten, quelle }, vorher[id(a)]);
          kopiert += r.n;
          if (r.bekannt && Object.keys(r.bekannt).length) nachher[id(a)] = r.bekannt;
          if ((await mitnehmen(join(quelle, a))) || (await mitnehmen(join(ort.akten, a)))) {
            const d = (await dateienIn(join(ort.akten, a))) ?? new Map(), q = (await dateienIn(join(quelle, a))) ?? new Map();
            const fehlend = [...q.keys()].filter((r) => !d.has(r) || d.get(r).mtime + 2000 < q.get(r).mtime).length;
            stand[id(a)] = { dateien: d.size, fehlend, fertig: fehlend === 0, geprueft: jetzt };
          }
        }
        if (JSON.stringify(nachher) !== JSON.stringify(vorher)) {
          await mkdir(dirname(merkDatei), { recursive: true });
          await writeFile(merkDatei + '.neu', JSON.stringify(nachher), 'utf8'); await rename(merkDatei + '.neu', merkDatei);
        }
        const e = (w) => join(w, '.e-akte-tisch', 'einstellungen.json'); // Tischfarbe
        const x = await stat(e(ort.akten)).catch(() => null), y = await stat(e(quelle)).catch(() => null);
        if (y && (!x || y.mtimeMs > x.mtimeMs + 2000)) await kopiere(e(quelle), e(ort.akten)).catch(() => {});
        else if (live && x && (!y || x.mtimeMs > y.mtimeMs + 2000)) await kopiere(e(ort.akten), e(quelle)).catch(() => {});
      }
      const datei = await schreibeStand(ort.akten, stand, false);
      if (live) {
        await kopiere(datei, statusDatei(ort.netz)).catch((err) => console.error('Stand melden:', err.message));
        for (const n of await readdir(join(ort.netz, '.e-akte-tisch')).catch(() => []))
          if (/^mitnehmen-.+\.json$/.test(n) && n !== `mitnehmen-${RECHNER}.json`)
            await kopiere(join(ort.netz, '.e-akte-tisch', n), join(ort.akten, '.e-akte-tisch', n)).catch(() => {});
      }
      letzterAbgleich = { zeit: jetzt, quelle: quelle ? (live ? 'kanzleinetz' : 'spiegel') : null, kopiert };
    } else {
      for (const a of await aktenOrdner(ort.akten)) {
        const o = join(ort.akten, a);
        if (!(await mitnehmen(o))) continue;
        const d = (await dateienIn(o)) ?? new Map(); let fehlend = 0;
        if (/OneDrive/i.test(ort.akten)) {
          await anheften(o);
          for (const rel of d.keys()) { try { await liesGanz(join(o, rel)); } catch { fehlend++; } }
        }
        stand[id(a)] = { dateien: d.size, fehlend, fertig: fehlend === 0, geprueft: jetzt };
      }
      await schreibeStand(ort.akten, stand, true);
      letzterAbgleich = { zeit: jetzt };
    }
  } catch (e) { console.error('Abgleich:', e.message); } finally { laeuft = false; }
}
