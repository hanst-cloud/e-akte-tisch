// PDF-Arbeiten auf dem Server: Inhaltsverzeichnis (PDF-Lesezeichen) lesen und eine Gesamtakte zerlegen.
// pdf.js meldet beim Laden fehlende Zeichen-Bausteine (wir zeichnen auf dem Server nicht) – diese Meldungen unterdrücken.
const [warnen, loggen] = [console.warn, console.log];
console.warn = console.log = () => {};
const { getDocument, GlobalWorkerOptions } = await import('./vendor/pdfjs-node/pdf.min.mjs');
[console.warn, console.log] = [warnen, loggen];
import { PDFDocument } from './vendor/pdf-lib/pdf-lib.esm.min.js';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

GlobalWorkerOptions.workerSrc = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'vendor/pdfjs-node/pdf.worker.min.mjs')).href;

// Woran die eigenen Schriftsätze zu erkennen sind (Briefkopf) – kommt aus dem Briefkopf der Kanzlei (briefkopf.mjs), nicht aus dem Code.
let EIGENE_MERKMALE = [];
export function setzeEigeneMerkmale(liste) { EIGENE_MERKMALE = liste; }
const GERICHT = /\b(Amts|Land|Oberlandes|Arbeits|Landesarbeits|Sozial|Landessozial|Verwaltungs|Oberverwaltungs|Finanz|Familien)gericht\b|Bundesgerichtshof|Bundesarbeitsgericht|Bundessozialgericht/i;
/** 'eigen' | 'gericht' | 'gegner' (ohne Text, z. B. Scan: 'gegner' als Vermutung) */
export function herkunftAus(text) {
  if (EIGENE_MERKMALE.some((m) => m.test(text))) return 'eigen';
  const anGericht = /\bAn (das|den|die)\s+(\S+\s+){0,2}\S*(gericht|Gericht|gerichtshof)\b/.test(text); // Schriftsatz an das Gericht
  const gerichtlich = /\b(BESCHLUSS|Beschluss|Verfügung|PROTOKOLL|Protokoll|URTEIL|Urteil|Ladung|Terminsbestimmung|Geschäftsstelle|Urkundsbeamt\w*|Richter(in)?)\b/.test(text);
  if (!anGericht && gerichtlich && GERICHT.test(text)) return 'gericht';
  return 'gegner';
}

/** Ganzer Text eines PDF mit Zeilenumbrüchen (für die Termin-Erkennung) */
export async function liesText(daten) {
  const doc = await getDocument({ data: new Uint8Array(daten), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    let t = '';
    for (let n = 1; n <= doc.numPages; n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      t += tc.items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' ') + '\n';
    }
    return t;
  } finally { await doc.destroy(); }
}

/** Pro Seite die Textstücke mit Kasten als Seitenanteil (0..1, y von oben) – damit Claude Stellen markieren kann.
 *  Rückgabe: [{ n, breite, hoehe, items: [{ s, x, y, w, h }] }] */
export async function liesTextPositionen(daten) {
  const doc = await getDocument({ data: new Uint8Array(daten), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    const seiten = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const [pw, ph] = [vp.width, vp.height];
      const tc = await page.getTextContent();
      const items = [];
      for (const it of tc.items) {
        const s = it.str ?? ''; if (!s.trim()) continue;
        const tr = it.transform; // [a,b,c,d,e,f]: e,f = Grundlinie links unten
        const hPt = it.height || Math.hypot(tr[1], tr[3]) || 10;
        const wPt = it.width || (s.length * hPt * 0.5);
        const x = tr[4] / pw, w = wPt / pw;
        const y = Math.max(0, (ph - tr[5] - hPt) / ph), h = Math.min(1, (hPt * 1.3) / ph);
        items.push({ s, x: Math.max(0, x), y, w: Math.min(w, 1 - x), h, hasEOL: !!it.hasEOL });
      }
      seiten.push({ n, breite: Math.round(pw), hoehe: Math.round(ph), items });
    }
    return seiten;
  } finally { await doc.destroy(); }
}

/** Liest Seitenzahl und zweistufiges Inhaltsverzeichnis: [{titel, seite (ab 0), kinder:[…]}] */
export async function liesGliederung(daten) {
  const doc = await getDocument({ data: new Uint8Array(daten), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    const roh = (await doc.getOutline()) ?? [];
    async function seiteVon(dest) {
      try {
        const d = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
        if (!Array.isArray(d)) return null;
        return typeof d[0] === 'number' ? d[0] : await doc.getPageIndex(d[0]);
      } catch { return null; }
    }
    async function baum(liste) {
      const aus = [];
      for (const e of liste) {
        const seite = await seiteVon(e.dest);
        const kinder = e.items?.length ? await baum(e.items) : [];
        if (seite === null && !kinder.length) continue;
        aus.push({ titel: (e.title || '').trim() || 'Ohne Titel', seite: seite ?? kinder[0].seite, kinder });
      }
      return aus.sort((a, b) => a.seite - b.seite);
    }
    // Hüllen-Ebenen überspringen (RA-MICRO: „Akte“ › „Prozessteil“ › Dokumente › Anlagen)
    let eintraege = await baum(roh);
    while (eintraege.length === 1 && eintraege[0].kinder.length) eintraege = eintraege[0].kinder;
    // nur zwei Ebenen: Dokument und seine Anlagen
    eintraege = eintraege.map((e) => ({ ...e, kinder: e.kinder.map((k) => ({ ...k, kinder: [] })) }));
    // Text der ersten Seite (für die Herkunft: eigene Kanzlei, Gegner, Gericht)
    let text = '';
    try { const tc = await (await doc.getPage(1)).getTextContent(); text = tc.items.map((i) => i.str ?? '').join(' ').replace(/\s+/g, ' ').slice(0, 3000); } catch { /* ohne Text */ }
    return { seiten: doc.numPages, eintraege, herkunft: herkunftAus(text) };
  } finally { await doc.destroy(); }
}

// „08.12.2026 16:04 - Klageänderung“ (RA-MICRO) → „2026-12-08 16.04 Klageänderung.pdf“ (sortiert nach Datum)
function dateiname(s, i) {
  const m = s.titel.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?\s*-?\s*(.*)$/);
  const rest = sauber((m ? m[6] : s.titel).replace(/\.pdf$/i, '').replace(/_/g, ' '));
  if (!m) return `${String(i + 1).padStart(3, '0')} ${rest}.pdf`;
  const zeit = m[4] ? ` ${m[4].padStart(2, '0')}.${m[5]}` : '';
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}${zeit} ${rest}.pdf`;
}
function eindeutig(name, vergeben) {
  let n = name;
  for (let k = 2; vergeben.has(n.toLowerCase()); k++) n = name.replace(/\.pdf$/, ` (${k}).pdf`);
  vergeben.add(n.toLowerCase());
  return n;
}

const sauber = (t) => t.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Dokument';

/** Zerlegt eine Gesamtakte anhand ihres Inhaltsverzeichnisses in einen neuen Ordner neben der Datei. */
export async function zerlege(pfad, basisOrdner) {
  const daten = await readFile(pfad);
  const { seiten, eintraege } = await liesGliederung(daten);
  if (eintraege.length < 2) throw Object.assign(new Error('Diese PDF hat kein brauchbares Inhaltsverzeichnis. Zerlegen nach Seitenmerkmalen kommt als Nächstes.'), { code: 422 });
  const quelle = await PDFDocument.load(daten, { ignoreEncryption: true });

  // Abschnitte bilden: Schriftsatz (bis zur ersten Anlage), dann jede Anlage
  const starts = [];
  eintraege.forEach((e, i) => {
    starts.push({ titel: e.titel, seite: e.seite, ebene: 0, gruppe: i + 1 });
    e.kinder.forEach((k, j) => starts.push({ titel: k.titel, seite: k.seite, ebene: 1, gruppe: i + 1, nr: j + 1 }));
  });
  starts.sort((a, b) => a.seite - b.seite || a.ebene - b.ebene);
  if (starts[0].seite > 0) starts.unshift({ titel: 'Vorblatt', seite: 0, ebene: 0, gruppe: 0 });

  let ziel = join(basisOrdner, sauber(basename(pfad, '.pdf')) + ' (zerlegt)');
  for (let n = 2; ; n++) { try { await access(ziel); ziel = join(basisOrdner, sauber(basename(pfad, '.pdf')) + ` (zerlegt ${n})`); } catch { break; } }
  await mkdir(ziel, { recursive: true });

  const tisch = { dokumente: {}, quelle: basename(pfad) };
  const kopfDatei = new Map();
  const vergeben = new Set();
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i];
    const ende = (i + 1 < starts.length ? starts[i + 1].seite : seiten) - 1;
    if (ende < s.seite) continue; // leerer Abschnitt (zwei Einträge auf derselben Seite)
    const neu = await PDFDocument.create();
    const idx = Array.from({ length: ende - s.seite + 1 }, (_, k) => s.seite + k);
    (await neu.copyPages(quelle, idx)).forEach((p) => neu.addPage(p));
    const name = eindeutig(dateiname(s, i), vergeben);
    await writeFile(join(ziel, name), await neu.save());
    const eintrag = { bezeichnung: s.titel, ursprung: s.seite + 1 };
    if (s.ebene === 0) { kopfDatei.set(s.gruppe, name); tisch.dokumente[name] = { ...eintrag, parent: null }; }
    else tisch.dokumente[name] = { ...eintrag, parent: kopfDatei.get(s.gruppe) ?? null };
  }
  await writeFile(join(ziel, 'tisch.json'), JSON.stringify(tisch, null, 1), 'utf8');
  return ziel;
}
