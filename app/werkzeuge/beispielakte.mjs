// Erzeugt eine ERFUNDENE Beispiel-Prozessakte zum Testen des Tisches.
// Aufruf: node werkzeuge/beispielakte.mjs <Zielordner>
// Ergebnis: Einzeldateien (wie aus der E-Akte) und zusätzlich eine Gesamtakte.pdf mit PDF-Lesezeichen.
import { PDFDocument, StandardFonts, rgb, PDFName, PDFString, PDFNumber, PDFArray } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ziel = process.argv[2];
if (!ziel) { console.error('Zielordner fehlt'); process.exit(1); }
mkdirSync(ziel, { recursive: true });

const GERICHT = 'Amtsgericht Musterstadt';
const AZ = '12 C 345/26';
const SATZ = 'Dies ist ein erfundener Beispieltext für den Akten-Tisch. Er enthält keine echten Personen oder Daten. ';

const dokumente = [
  { datum: '2026-03-02', titel: 'Klageschrift', art: 'schriftsatz', seiten: 7, anlagen: [
    ['K1', 'Mietvertrag', 4], ['K2', 'Übergabeprotokoll Einzug', 2], ['K3', 'Quittung Kaution', 1],
    ['K4', 'Kündigungsschreiben', 1], ['K5', 'Übergabeprotokoll Auszug', 2], ['K6', 'Fotos Wohnung', 3],
    ['K7', 'Aufforderungsschreiben', 1], ['K8', 'Antwort Vermieter', 1], ['K9', 'Kontoauszug', 1], ['K10', 'Mahnung', 1] ] },
  { datum: '2026-03-20', titel: 'Verfügung des Gerichts', art: 'gericht', seiten: 1, anlagen: [] },
  { datum: '2026-04-17', titel: 'Klageerwiderung', art: 'schriftsatz', seiten: 5, anlagen: [
    ['B1', 'Kostenvoranschlag Parkett', 2], ['B2', 'Fotos Parkett', 2], ['B3', 'E-Mail Hausverwaltung', 1] ] },
  { datum: '2026-05-22', titel: 'Replik', art: 'schriftsatz', seiten: 3, anlagen: [['K11', 'Stellungnahme Handwerker', 1]] },
  { datum: '2026-06-12', titel: 'Duplik', art: 'schriftsatz', seiten: 2, anlagen: [] },
  { datum: '2026-07-08', titel: 'Protokoll der mündlichen Verhandlung', art: 'gericht', seiten: 2, anlagen: [] },
  { datum: '2026-08-05', titel: 'Urteil', art: 'gericht', seiten: 8, anlagen: [] },
];

async function baueDokument(titel, unter, seiten, kopf) {
  const pdf = await PDFDocument.create();
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= seiten; i++) {
    const p = pdf.addPage([595, 842]);
    p.drawText(kopf, { x: 60, y: 790, size: 10, font: f, color: rgb(0.3, 0.3, 0.3) });
    p.drawText(`Az. ${AZ}`, { x: 440, y: 790, size: 10, font: f, color: rgb(0.3, 0.3, 0.3) });
    if (i === 1) {
      p.drawText(titel, { x: 60, y: 720, size: 26, font: fb });
      if (unter) p.drawText(unter, { x: 60, y: 690, size: 13, font: f });
    } else {
      p.drawText(`${titel} – Fortsetzung`, { x: 60, y: 740, size: 13, font: fb });
    }
    let y = i === 1 ? 640 : 700;
    for (let z = 0; z < 22 && y > 90; z++) {
      const t = (z === 0 ? `${i}. ` : '') + SATZ.slice(0, 85 - (z % 4) * 9);
      p.drawText(t, { x: 60, y, size: 11, font: f });
      y -= 24;
    }
    p.drawText(`Seite ${i} von ${seiten}`, { x: 260, y: 40, size: 10, font: f });
  }
  return pdf;
}

const einzel = []; // [dateiname, PDFDocument, ebene, titel]
for (const d of dokumente) {
  const kopf = d.art === 'gericht' ? GERICHT : 'Rechtsanwälte Beispiel & Partner';
  const pdf = await baueDokument(d.titel, `vom ${d.datum.split('-').reverse().join('.')}`, d.seiten, kopf);
  const name = `${d.datum} ${d.titel}.pdf`;
  einzel.push([name, pdf, 0, d.titel]);
  for (const [nr, t, s] of d.anlagen) {
    const a = await baueDokument(`Anlage ${nr}`, t, s, 'Anlage zum Schriftsatz vom ' + d.datum.split('-').reverse().join('.'));
    einzel.push([`${d.datum} Anlage ${nr} ${t}.pdf`, a, 1, `Anlage ${nr} ${t}`]);
  }
}

const ordnerEinzel = join(ziel, 'Beispielakte Einzeldateien (erfunden)');
mkdirSync(ordnerEinzel, { recursive: true });
for (const [name, pdf] of einzel) writeFileSync(join(ordnerEinzel, name), await pdf.save());

// Gesamtakte mit zweistufigen PDF-Lesezeichen (Schriftsatz > Anlagen)
const gesamt = await PDFDocument.create();
const eintraege = []; // {titel, seite, kinder:[]}
for (const [, pdf, ebene, titel] of einzel) {
  const start = gesamt.getPageCount();
  const kopien = await gesamt.copyPages(pdf, pdf.getPageIndices());
  kopien.forEach((k) => gesamt.addPage(k));
  if (ebene === 0) eintraege.push({ titel, seite: start, kinder: [] });
  else eintraege[eintraege.length - 1].kinder.push({ titel, seite: start, kinder: [] });
}
const ctx = gesamt.context;
const seitenRefs = gesamt.getPages().map((p) => p.ref);
const outlinesRef = ctx.nextRef();
function baueEbene(liste, elternRef) {
  const refs = liste.map(() => ctx.nextRef());
  liste.forEach((e, i) => {
    const dict = ctx.obj({});
    dict.set(PDFName.of('Title'), PDFString.of(e.titel));
    dict.set(PDFName.of('Parent'), elternRef);
    const dest = PDFArray.withContext(ctx);
    dest.push(seitenRefs[e.seite]); dest.push(PDFName.of('Fit'));
    dict.set(PDFName.of('Dest'), dest);
    if (i > 0) dict.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < liste.length - 1) dict.set(PDFName.of('Next'), refs[i + 1]);
    if (e.kinder.length) {
      const k = baueEbene(e.kinder, refs[i]);
      dict.set(PDFName.of('First'), k[0]);
      dict.set(PDFName.of('Last'), k[k.length - 1]);
      dict.set(PDFName.of('Count'), PDFNumber.of(-e.kinder.length));
    }
    ctx.assign(refs[i], dict);
  });
  return refs;
}
const oben = baueEbene(eintraege, outlinesRef);
const outlines = ctx.obj({});
outlines.set(PDFName.of('Type'), PDFName.of('Outlines'));
outlines.set(PDFName.of('First'), oben[0]);
outlines.set(PDFName.of('Last'), oben[oben.length - 1]);
outlines.set(PDFName.of('Count'), PDFNumber.of(oben.length));
ctx.assign(outlinesRef, outlines);
gesamt.catalog.set(PDFName.of('Outlines'), outlinesRef);
writeFileSync(join(ziel, 'Beispiel Gesamtakte (erfunden).pdf'), await gesamt.save());
console.log(`${einzel.length} Einzeldateien, Gesamtakte mit ${gesamt.getPageCount()} Seiten`);
