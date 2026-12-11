// „Für den Termin mitnehmen“: Jeder Rechner holt markierte Akten fest auf die eigene Festplatte (OneDrive „Immer auf
// diesem Gerät behalten“ + jede Datei einmal lesen) und meldet seinen Stand in einer eigenen Datei je Rechner.
// So schreiben zwei Rechner nie in dieselbe Datei.
import { readFile, writeFile, readdir, stat, mkdir, rename, open } from 'node:fs/promises';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { spawn } from 'node:child_process';

export const RECHNER = hostname().toUpperCase();
export const rechnerName = (h) =>
  /KANZLEI/i.test(h) ? 'Kanzleirechner' : /SPECTRE|^S-H$/i.test(h) ? 'Laptop' : h;

const geprueft = new Map(); // Pfad → "Größe|Änderung" der zuletzt vollständig gelesenen Fassung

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

async function dateienIn(ordner) {
  const liste = [];
  for (const e of await readdir(ordner, { withFileTypes: true })) {
    const p = join(ordner, e.name);
    if (e.isDirectory()) liste.push(...(await dateienIn(p)));
    else if (e.isFile() && !e.name.startsWith('~$')) liste.push(p);
  }
  return liste;
}

/** Holt eine Akte vollständig auf diesen Rechner. Ergebnis: { dateien, fehlend } */
export async function holeAkte(ordner) {
  await anheften(ordner);
  const dateien = await dateienIn(ordner);
  let fehlend = 0;
  for (const p of dateien) {
    try {
      const s = await stat(p); const kennung = `${s.size}|${s.mtimeMs}`;
      if (geprueft.get(p) === kennung) continue;
      await liesGanz(p); geprueft.set(p, kennung);
    } catch { fehlend++; }
  }
  return { dateien: dateien.length, fehlend };
}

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

let laeuft = false;
/** Ein Durchlauf über alle Akten mit „mitnehmen“. listeAkten/liesZustand kommen vom Server. */
export async function abgleichen(akten, listeAkten, liesZustand) {
  if (laeuft) return; laeuft = true;
  try {
    const stand = {};
    for (const a of await listeAkten()) {
      const ordner = join(akten, ...a.id.split('/').filter(Boolean));
      const z = await liesZustand(ordner);
      if (!z.mitnehmen) continue;
      const r = await holeAkte(ordner);
      stand[a.id] = { ...r, fertig: r.fehlend === 0, geprueft: new Date().toISOString() };
    }
    const ziel = statusDatei(akten);
    await mkdir(join(akten, '.e-akte-tisch'), { recursive: true });
    const neu = JSON.stringify(stand, null, 1);
    let alt = ''; try { alt = await readFile(ziel, 'utf8'); } catch { /* neu */ }
    // nur schreiben, wenn sich etwas geändert hat (Zeitstempel allein zählen nicht) – spart OneDrive-Abgleiche
    const ohneZeit = (t) => t.replace(/"geprueft": "[^"]*"/g, '');
    if (ohneZeit(alt) !== ohneZeit(neu) || !alt) { await writeFile(ziel + '.neu', neu, 'utf8'); await rename(ziel + '.neu', ziel); }
  } catch (e) { console.error('Abgleich:', e.message); } finally { laeuft = false; }
}
