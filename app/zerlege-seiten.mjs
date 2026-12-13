// Zerlegen nach Seitenmerkmalen – für PDFs OHNE Inhaltsverzeichnis (z. B. eine Anlage, die selbst
// aus Schriftsatz + vielen Unteranlagen besteht, Anlagen nicht gestempelt und ohne Verzeichnis).
//
// Zwei Wege:
//  1) seitenMerkmale(daten) + vorschlagSegmente(...)  → bester automatischer Vorschlag (Seitenmerkmale).
//     Nur ein Vorschlag; die richtige Anlagenbezeichnung kann der Server nicht sicher erraten.
//  2) schreibeSegmente(daten, zielOrdner, segmente)   → zerlegt nach einer geprüften Liste von Abschnitten.
//     Diesen Weg nutzt Claude: Claude liest den Text, bestimmt Abschnitte und Bezeichnungen und ruft dies auf.
//
// Ein Abschnitt (segment): { titel, von, bis, art:'schriftsatz'|'anlage', kurz? }  (von/bis 1-basiert, einschließlich)

const warnen = console.warn, loggen = console.log;
console.warn = console.log = () => {};
const { getDocument, GlobalWorkerOptions } = await import('./vendor/pdfjs-node/pdf.min.mjs');
[console.warn, console.log] = [warnen, loggen];
import { PDFDocument } from './vendor/pdf-lib/pdf-lib.esm.min.js';
import { writeFile, readFile, rename, mkdir, stat } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { herkunftAus } from './pdfwerk.mjs';

GlobalWorkerOptions.workerSrc = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'vendor/pdfjs-node/pdf.worker.min.mjs')).href;

const sauber = (t) => String(t).replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Dokument';

/** Pro Seite: Maße, ob Scan ohne Text, erste Zeilen, erkannter laufender Kopf, Datum. */
export async function seitenMerkmale(daten) {
  const doc = await getDocument({ data: new Uint8Array(daten), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    const seiten = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = tc.items.filter((i) => (i.str ?? '').trim());
      const voll = tc.items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' ');
      const zeilen = voll.split('\n').map((z) => z.trim()).filter(Boolean);
      // laufender Kopf „Seite N zum Schriftsatz vom …“ o. Ä.
      const kopf = (zeilen[0] ?? '').replace(/\d+/g, '#').trim();
      seiten.push({ n, breite: Math.round(vp.width), hoehe: Math.round(vp.height), bild: items.length === 0,
        items: items.length, zeilen: zeilen.slice(0, 8), voll: voll.slice(0, 1500), kopf });
    }
    return { seiten: doc.numPages, pages: seiten };
  } finally { await doc.destroy(); }
}

/** Aus dem Schriftsatz-Text die Anlagenliste „… Anlage K n“ mit Datum/Stichwort (für die Zuordnung). */
export function anlagenReferenzen(text) {
  const refs = [];
  const re = /([^.;:\n]{0,80}?)\bAnlage\s*((?:BK|AST|AG|K|B|A)\s?\d{1,3}[a-z]?)\b/gi;
  let m;
  while ((m = re.exec(text))) {
    const vor = m[1].replace(/\s+/g, ' ').trim();
    const kurz = m[2].replace(/\s+/g, '').toUpperCase();
    const datum = (vor.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/) || [])[0] || null;
    if (!refs.some((r) => r.kurz === kurz)) refs.push({ kurz, vor, datum });
  }
  return refs;
}

/** Bester automatischer Vorschlag (Seitenmerkmale). Nur Vorschlag – Bezeichnungen bitte prüfen. */
export function vorschlagSegmente({ pages }) {
  const N = pages.length;
  // 1) Führenden Schriftsatz finden: Seiten mit laufendem Kopf „Seite # zum Schriftsatz …“ o. eigenem Briefkopf.
  const istKopf = (p) => /zum\s+schriftsatz|seite\s*#/i.test(p.kopf) || /zum\s+schriftsatz vom/i.test(p.voll);
  let schriftsatzBis = 0;
  if (istKopf(pages[0]) || /^S\.|^Seite/i.test(pages[0].kopf) === false) {
    // erste zusammenhängende Seiten, die den Schriftsatzkopf tragen
    let i = 0;
    while (i < N && (i === 0 || istKopf(pages[i]) || !pages[i].bild)) {
      if (i > 0 && !istKopf(pages[i])) break;
      i++;
    }
    schriftsatzBis = Math.max(1, i);
  }
  // Fallback: bis zur ersten klaren Anlagengrenze (Bildseite oder „Seite 1 von N“)
  if (schriftsatzBis < 1) schriftsatzBis = 1;

  const segmente = [{ titel: titelAus(pages[0]), von: 1, bis: schriftsatzBis, art: 'schriftsatz' }];
  // 2) Rest an starken Grenzen trennen: Bild↔Text-Wechsel oder „Seite 1 von N“.
  let start = schriftsatzBis + 1;
  for (let i = schriftsatzBis + 1; i <= N; i++) {
    const p = pages[i - 1], vor = pages[i - 2];
    const neuesDok = i === schriftsatzBis + 1 ? false
      : (p.bild !== vor.bild) || /\bseite\s*1\s*(von|\/)\s*\d+/i.test(p.voll) || /\bseite\s*1\s*von\s*\d+/i.test(p.zeilen.join(' '));
    if (neuesDok) { segmente.push({ titel: titelAus(pages[start - 1], start, i - 1), von: start, bis: i - 1, art: 'anlage' }); start = i; }
  }
  segmente.push({ titel: titelAus(pages[start - 1], start, N), von: start, bis: N, art: 'anlage' });
  return segmente;
}

function titelAus(p, von, bis) {
  if (p.bild) return `Anlage (Scan, S. ${von}${bis && bis !== von ? '–' + bis : ''})`;
  const z = (p.zeilen.find((x) => x.length > 8 && !/^seite\s/i.test(x)) || p.zeilen[0] || 'Anlage').slice(0, 70);
  return sauber(z);
}

// „2026-11-04 11.38“ + Titel → Dateiname
function dateiname(praefix, titel, vergeben) {
  let name = `${praefix ? praefix + ' ' : ''}${sauber(titel)}.pdf`;
  let n = name;
  for (let k = 2; vergeben.has(n.toLowerCase()); k++) n = name.replace(/\.pdf$/, ` (${k}).pdf`);
  vergeben.add(n.toLowerCase());
  return n;
}

/**
 * Zerlegt daten nach der geprüften Abschnittsliste in den zielOrdner.
 * opt: { praefix, quelleName }. Gibt { dokumente: {name:{bezeichnung,parent,ursprung,kurz?}}, dateien:[...] } zurück.
 * Der erste 'schriftsatz' ist der Kopf mit Büroklammer (parent=null); jede 'anlage' hängt daran.
 */
export async function schreibeSegmente(daten, zielOrdner, segmente, opt = {}) {
  const quelle = await PDFDocument.load(daten, { ignoreEncryption: true });
  const gesamt = quelle.getPageCount();
  const vergeben = new Set();
  const dokumente = {}; const dateien = [];
  let kopfDatei = null;
  // Text der ersten Seite jedes Abschnitts für die Herkunft
  const merk = await seitenMerkmale(daten);
  for (const s of segmente) {
    const von = Math.max(1, s.von), bis = Math.min(gesamt, s.bis);
    if (bis < von) continue;
    const neu = await PDFDocument.create();
    const idx = Array.from({ length: bis - von + 1 }, (_, k) => von - 1 + k);
    (await neu.copyPages(quelle, idx)).forEach((p) => neu.addPage(p));
    const name = dateiname(opt.praefix, s.titel, vergeben);
    await writeFile(join(zielOrdner, name), await neu.save());
    const text = (merk.pages[von - 1]?.voll) ?? '';
    const herkunft = s.art === 'schriftsatz' ? herkunftAus(text) : undefined;
    const eintrag = { bezeichnung: s.titel, ursprung: (opt.ursprungAb ?? 1) + von - 1 };
    if (s.art === 'schriftsatz' && !kopfDatei) { kopfDatei = name; dokumente[name] = { ...eintrag, parent: null, ...(herkunft ? { herkunft } : {}) }; }
    else dokumente[name] = { ...eintrag, parent: kopfDatei };
    dateien.push({ name, von, bis, art: s.art });
  }
  return { dokumente, dateien, kopf: kopfDatei };
}

async function freierPfad(pfad) {
  const ext = pfad.slice(pfad.lastIndexOf('.')); const stamm = pfad.slice(0, pfad.length - ext.length);
  let p = pfad;
  for (let i = 2; await stat(p).then(() => true, () => false); i++) p = `${stamm} (${i})${ext}`;
  return p;
}

/**
 * Zerlegt eine Datei EINER Akte an Ort und Stelle nach der geprüften Abschnittsliste:
 * schreibt die Teile in den Aktenordner, hängt die Anlagen an den Schriftsatz-Kopf (Büroklammer),
 * verschiebt das Original unsichtbar nach .original\ und trägt alles in tisch.json ein.
 * Das ist der Weg, den „Claude in der App“ und das Trennen einer Anlage ohne Verzeichnis nutzen.
 */
export async function zerlegeInAkte(ordner, datei, segmente) {
  const quelle = join(ordner, datei);
  const daten = await readFile(quelle);
  const tischPfad = join(ordner, 'tisch.json');
  let zustand; try { zustand = JSON.parse(await readFile(tischPfad, 'utf8')); } catch { zustand = { dokumente: {} }; }
  zustand.dokumente ??= {};
  const alt = zustand.dokumente[datei] ?? {};
  const praefix = (datei.match(/^\d{4}-\d{2}-\d{2}(?:[ _]\d{1,2}[.:]\d{2})?/) || [''])[0].replace(':', '.');
  const r = await schreibeSegmente(daten, ordner, segmente, { praefix, ursprungAb: alt.ursprung ?? 1 });

  // Original unsichtbar aufbewahren
  const original = await freierPfad(join(ordner, '.original', datei));
  await mkdir(dirname(original), { recursive: true });
  await rename(quelle, original);

  // tisch.json: alten Eintrag ersetzen, Anlagen, die am alten Dokument hingen, auf den neuen Kopf umhängen
  for (const [n, v] of Object.entries(zustand.dokumente)) if (v && v.parent === datei) v.parent = r.kopf;
  delete zustand.dokumente[datei];
  for (const [name, v] of Object.entries(r.dokumente)) zustand.dokumente[name] = v;
  // Position des neuen Kopfes vom alten Dokument übernehmen
  if (r.kopf && zustand.dokumente[r.kopf]) {
    if (alt.x != null) zustand.dokumente[r.kopf].x = alt.x;
    if (alt.y != null) zustand.dokumente[r.kopf].y = alt.y;
  }
  await writeFile(tischPfad + '.neu', JSON.stringify(zustand, null, 1), 'utf8');
  await rename(tischPfad + '.neu', tischPfad);
  return { ...r, original: basename(original) };
}
