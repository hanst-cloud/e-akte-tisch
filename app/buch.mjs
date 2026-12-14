// „Das Buch“: die zerlegte Akte (oder das Exzerpt) wieder als eine PDF – mit allen Bearbeitungen vom Tisch.
// Markierungen → farbige Flächen, Haftnotizen → PDF-Notizen (gelbe Zettel in jedem PDF-Programm), Lesezeichen und
// Dokumente → Inhaltsverzeichnis (linke Leiste), Einlegeblätter → eigene, deutlich gekennzeichnete Seiten,
// Blattzahlen → Stempel oben rechts, Exzerpt-Seiten → Stempel mit Dokument und Seite. Nur pdf-lib, keine Pakete.
import { PDFDocument, StandardFonts, rgb, degrees, BlendMode, PDFName, PDFHexString, PDFNull, PDFNumber } from './vendor/pdf-lib/pdf-lib.esm.min.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const deDatum = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const farbe = (hex) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '') ?? [0, 'ff', 'eb', '3b']; return rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255); };

/** Blattzahlen wie in der Oberfläche (tisch.js, blattLabels) */
export function blattLabels(blatt, seiten) {
  if (!blatt) return null;
  const marken = blatt.marken ?? {}, out = [];
  let n = (blatt.ab ?? 1) - 1, letzteVorder = false;
  for (let p = 1; p <= seiten; p++) {
    const m = marken[p] ?? {};
    if (m.blatt != null) { n = m.blatt - 1; letzteVorder = false; }
    const rueck = m.rueck ? true : m.vorder || m.blatt != null ? false : (blatt.rueck && letzteVorder);
    if (rueck && n >= 1) { out.push(n + 'R'); letzteVorder = false; } else { n++; out.push(String(n)); letzteVorder = true; }
  }
  return out;
}

export function htmlZuText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<\/td>/gi, '  ')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
}

/** Lage auf der Seite: Anteil (von links oben, wie angezeigt) → PDF-Koordinaten; beachtet gedrehte Seiten */
function umrechner(seite) {
  const { x, y, width: w, height: h } = seite.getCropBox();
  const rot = ((seite.getRotation().angle % 360) + 360) % 360;
  const punkt = (fx, fy) => rot === 90 ? [x + fy * w, y + fx * h] : rot === 180 ? [x + (1 - fx) * w, y + fy * h]
    : rot === 270 ? [x + (1 - fy) * w, y + (1 - fx) * h] : [x + fx * w, y + (1 - fy) * h];
  const rechteck = (fx, fy, fw, fh) => {
    const [a, b] = punkt(fx, fy), [c, d] = punkt(fx + fw, fy + fh);
    return { x: Math.min(a, c), y: Math.min(b, d), width: Math.abs(c - a), height: Math.abs(d - b) };
  };
  const breite = rot === 90 || rot === 270 ? h : w; // so breit, wie die Seite angezeigt wird
  return { punkt, rechteck, rot, breite };
}

/** Text mit Rahmen (Stempel) an einer Stelle der angezeigten Seite; ax/ay: Anteil, rechts = true → rechtsbündig */
function stempel(seite, font, text, { fx, fy, rechts = false, groesse = 9, farbeText = rgb(0.64, 0.15, 0.1) }) {
  const u = umrechner(seite);
  const b = font.widthOfTextAtSize(text, groesse) + 10, hoehe = groesse + 7;
  const linksAnteil = rechts ? fx - b / u.breite : fx;
  const [px, py] = u.punkt(linksAnteil, fy);
  // Ursprung unten links des Kastens: in Anzeigerichtung um die Kastenhöhe nach unten
  const r = degrees(u.rot);
  const versatz = { 0: [0, -hoehe], 90: [hoehe, 0], 180: [0, hoehe], 270: [-hoehe, 0] }[u.rot] ?? [0, -hoehe];
  const ox = px + versatz[0], oy = py + versatz[1];
  seite.drawRectangle({ x: ox, y: oy, width: b, height: hoehe, rotate: r, color: rgb(1, 1, 1), opacity: 0.9, borderColor: farbeText, borderWidth: 1.2 });
  const tv = { 0: [5, 4], 90: [-4, 5], 180: [-5, -4], 270: [4, -5] }[u.rot] ?? [5, 4];
  seite.drawText(text, { x: ox + tv[0], y: oy + tv[1], size: groesse, font, color: farbeText, rotate: r });
}

function bereinige(font) { // nur Zeichen, die die eingebaute Schrift kennt
  const ok = new Map();
  return (t) => [...String(t ?? '')].map((c) => {
    if (c === '\n') return c;
    if (!ok.has(c)) { try { font.widthOfTextAtSize(c, 10); ok.set(c, true); } catch { ok.set(c, false); } }
    return ok.get(c) ? c : c === '\t' ? ' ' : '?';
  }).join('');
}

/** Haftnotiz: sichtbar aufgeklebt (durchscheinend, druckbar) und zusätzlich als PDF-Notiz; am Rand = beschriftetes Lesezeichen */
function haftnotiz(doc, seite, n, fonts) {
  const u = umrechner(seite);
  const f = farbe(n.farbe ?? '#f1c40f');
  const hell = rgb(f.red * 0.42 + 0.58, f.green * 0.42 + 0.58, f.blue * 0.42 + 0.55);
  const w = n.w ?? 0.24;
  if (n.rand || u.rot !== 0 || !fonts) {
    const fx = n.rand === 'links' ? 0.01 : n.rand === 'rechts' ? 0.98 : n.x;
    const [px, py] = u.punkt(Math.min(0.98, Math.max(0.01, fx)), Math.min(0.98, Math.max(0.01, n.y)));
    const annot = doc.context.obj({
      Type: 'Annot', Subtype: 'Text', Name: n.rand ? 'Key' : 'Note', Open: false,
      Rect: [px - 10, py - 10, px + 10, py + 10],
      Contents: PDFHexString.fromText(n.text || ''), T: PDFHexString.fromText(n.rand ? 'Lesezeichen' : 'Haftnotiz'),
      C: [f.red, f.green, f.blue], F: 4,
    });
    seite.node.addAnnot(doc.context.register(annot));
    if (n.rand && fonts) { // farbiger Streifen mit Beschriftung am Rand
      const { width: B, height: H, x: x0, y: y0 } = seite.getCropBox();
      const text = bereinige(fonts.fett)(String(n.text ?? '').split('\n')[0]).slice(0, 34) || 'Lesezeichen';
      const gr = 8, bw = Math.min(B * 0.4, fonts.fett.widthOfTextAtSize(text, gr) + 10), y = y0 + (1 - n.y) * H - 14;
      if (u.rot === 0) {
        const x = n.rand === 'links' ? x0 : x0 + B - bw;
        seite.drawRectangle({ x, y, width: bw, height: 13, color: f, opacity: 0.9 });
        seite.drawText(text, { x: x + 5, y: y + 3.5, size: gr, font: fonts.fett, color: rgb(1, 1, 1), maxWidth: bw - 8 });
      }
    }
    return;
  }
  const { width: B, height: H, x: x0, y: y0 } = seite.getCropBox();
  const gr = Math.max(6.5, B * 0.0165 * 0.95), zeile = gr * 1.3, breite = w * B;
  const sauber = bereinige(fonts.normal);
  const zeilen = [];
  for (const absatz of sauber(n.text ?? '').split('\n')) {
    let z = '';
    for (const wort of absatz.split(/ +/)) { const p = z ? z + ' ' + wort : wort; if (fonts.normal.widthOfTextAtSize(p, gr) > breite - 8 && z) { zeilen.push(z); z = wort; } else z = p; }
    zeilen.push(z);
  }
  const hoehe = Math.max(gr * 3, zeilen.length * zeile + 10) + 4;
  const x = x0 + n.x * B, oben = y0 + (1 - n.y) * H;
  seite.drawRectangle({ x, y: oben - hoehe, width: breite, height: hoehe, color: hell, opacity: 0.85 });
  seite.drawRectangle({ x, y: oben - 4, width: breite, height: 4, color: f, opacity: 0.95 });
  zeilen.forEach((t, i) => seite.drawText(t, { x: x + 4, y: oben - 8 - (i + 1) * zeile + 3, size: gr, font: fonts.normal, color: rgb(0.17, 0.13, 0.06) }));
}

function zeichneBearbeitungen(seite, zustandDok, nr) {
  for (const m of (zustandDok?.markierungen ?? []).filter((m) => m.seite === nr)) {
    seite.drawRectangle({ ...umrechner(seite).rechteck(m.x, m.y, m.w, m.h), color: farbe(m.farbe), opacity: 0.45, blendMode: BlendMode.Multiply });
  }
}

/** Einlegeblatt als eigene Seite(n) (A4), deutlich gekennzeichnet; Notiz mit Kopf (Stempel, Überschrift, Teilnehmer) und Bildern */
async function einlageSeite(doc, fonts, e, ordner) {
  const sauber = bereinige(fonts.normal), sauberF = bereinige(fonts.fett);
  const W = 595.28, H = 841.89, links = 56, breite = W - links - 50, dunkel = rgb(0.17, 0.13, 0.06);
  let seite, y, erste = null;
  const neueSeite = () => {
    seite = doc.addPage([W, H]); erste ??= seite;
    seite.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 0.985, 0.9) });
    seite.drawRectangle({ x: 0, y: 0, width: 10, height: H, color: rgb(0.88, 0.69, 0) });
    seite.drawRectangle({ x: 0, y: 806, width: W, height: 36, color: rgb(0.88, 0.69, 0) });
    seite.drawText('Eingelegtes Blatt (eigene Notiz) – nicht Teil der Akte', { x: 28, y: 819, size: 12, font: fonts.fett, color: dunkel });
    y = 770;
  };
  neueSeite();
  const absatz = (text, { font = fonts.normal, groesse = 11.5, farbe: f = dunkel, s = sauber } = {}) => {
    const zeile = groesse * 1.43;
    for (const abs of s(text).split('\n')) {
      let z = '';
      const raus = (t) => { if (y < 50) neueSeite(); seite.drawText(t, { x: links, y, size: groesse, font, color: f }); y -= zeile; };
      for (const w of abs.split(/ +/)) { const p = z ? z + ' ' + w : w; if (font.widthOfTextAtSize(p, groesse) > breite && z) { raus(z); z = w; } else z = p; }
      raus(z);
    }
  };
  if (e.kopf) {
    const t = new Date(e.erstellt ?? Date.now());
    const stempelText = sauberF(`erstellt am ${t.toLocaleDateString('de-DE')}, ${t.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`);
    const sb = fonts.fett.widthOfTextAtSize(stempelText, 9) + 12;
    seite.drawRectangle({ x: links, y: y - 4, width: sb, height: 16, borderColor: rgb(0.64, 0.15, 0.1), borderWidth: 1.2 });
    seite.drawText(stempelText, { x: links + 6, y: y + 1, size: 9, font: fonts.fett, color: rgb(0.64, 0.15, 0.1) });
    y -= 30;
    absatz(e.titel || 'Notiz vom ' + t.toLocaleDateString('de-DE'), { font: fonts.fett, groesse: 16, s: sauberF });
    if (e.teilnehmer?.length) absatz('Teilnehmer: ' + e.teilnehmer.join(', '), { groesse: 11 });
    y -= 8;
  }
  // Text und Bilder in ihrer Reihenfolge
  const teile = String(e.html ?? '').split(/(<img\b[^>]*>)/i);
  for (const teil of teile) {
    const bildDatei = /^<img\b[^>]*data-datei="([^"]+)"/i.exec(teil)?.[1];
    if (bildDatei) {
      try {
        const name = bildDatei.replace(/&amp;/g, '&').replace(/&quot;/g, '"');
        const daten = await readFile(join(ordner, 'Beweismittel', name.replace(/[\\/]/g, '_')));
        const bild = /\.png$/i.test(name) ? await doc.embedPng(daten) : await doc.embedJpg(daten);
        const f = Math.min(breite / bild.width, 300 / bild.height, 1.5);
        const w = bild.width * f, h = bild.height * f;
        if (y - h < 50) neueSeite();
        seite.drawImage(bild, { x: links, y: y - h, width: w, height: h });
        y -= h + 8;
      } catch { absatz('[Bild: ' + bildDatei + ']'); }
      continue;
    }
    const text = htmlZuText(teil.replace(/⏱\uFE0F?\s*/g, 'Stelle '));
    if (text) absatz(text);
  }
  return erste;
}

/** Inhaltsverzeichnis (Outline) aus einer Liste { titel, seite: PDFPage, kinder: [...] } */
function inhaltsverzeichnis(doc, eintraege) {
  if (!eintraege.length) return;
  const ctx = doc.context;
  const wurzelRef = ctx.nextRef();
  const baue = (liste, elternRef) => {
    const refs = liste.map(() => ctx.nextRef());
    let gesamt = 0;
    liste.forEach((e, i) => {
      const d = { Title: PDFHexString.fromText(e.titel), Parent: elternRef, Dest: ctx.obj([e.seite.ref, PDFName.of('XYZ'), PDFNull, PDFNull, PDFNull]) };
      if (i > 0) d.Prev = refs[i - 1];
      if (i < liste.length - 1) d.Next = refs[i + 1];
      if (e.kinder?.length) { const k = baue(e.kinder, refs[i]); d.First = k.erste; d.Last = k.letzte; d.Count = PDFNumber.of(-k.anzahl); }
      ctx.assign(refs[i], ctx.obj(d));
      gesamt += 1;
    });
    return { erste: refs[0], letzte: refs[refs.length - 1], anzahl: gesamt };
  };
  const k = baue(eintraege, wurzelRef);
  ctx.assign(wurzelRef, ctx.obj({ Type: 'Outlines', First: k.erste, Last: k.letzte, Count: PDFNumber.of(k.anzahl) }));
  doc.catalog.set(PDFName.of('Outlines'), wurzelRef);
  doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

/**
 * akte: Ergebnis von ladeAkte (dokumente, zustand, name); ordner: Aktenordner; was: 'akte' | 'exzerpt'
 * Liefert die fertige PDF (Uint8Array) und die Seitenzahl.
 */
export async function baueBuch(ordner, akte, was) {
  const z = akte.zustand ?? {}; const zd = z.dokumente ?? {};
  const doc = await PDFDocument.create();
  doc.setTitle(`${was === 'exzerpt' ? 'Exzerpt' : 'Akte'} ${akte.name}`); doc.setCreator('E-Akte-Tisch'); doc.setProducer('E-Akte-Tisch');
  const fonts = { normal: await doc.embedFont(StandardFonts.Helvetica), fett: await doc.embedFont(StandardFonts.HelveticaBold) };
  const sauber = bereinige(fonts.fett);
  const quellen = new Map();
  const quelle = async (datei) => { if (!quellen.has(datei)) quellen.set(datei, await PDFDocument.load(await readFile(join(ordner, datei)), { ignoreEncryption: true })); return quellen.get(datei); };
  const dok = (datei) => akte.dokumente.find((d) => d.datei === datei);
  const titelVon = (d) => `${d.titel}${d.datum ? ' vom ' + deDatum(d.datum) : ''}`;
  const gliederung = [];

  if (was === 'exzerpt') {
    for (const x of (z.exzerpt ?? []).filter((x) => dok(x.datei))) {
      const d = dok(x.datei); const q = await quelle(x.datei);
      if (x.seite < 1 || x.seite > q.getPageCount()) continue;
      const [seite] = await doc.copyPages(q, [x.seite - 1]); doc.addPage(seite);
      zeichneBearbeitungen(seite, zd[x.datei], x.seite);
      const bl = blattLabels(zd[x.datei]?.blatt, q.getPageCount());
      stempel(seite, fonts.fett, sauber(`${titelVon(d)} · S. ${x.seite}${bl ? ' · Bl. ' + bl[x.seite - 1] : ''}`), { fx: 0.03, fy: 0.02, groesse: 9 });
      for (const n of (zd[x.datei]?.notizen ?? []).filter((n) => n.seite === x.seite)) haftnotiz(doc, seite, n, fonts);
      gliederung.push({ titel: `${d.titel}, S. ${x.seite}`, seite });
    }
  } else {
    const weg = (d) => !!zd[d.datei]?.teppich;
    const haupt = akte.dokumente.filter((d) => d.art !== 'anlage' && !weg(d));
    const folge = [];
    const mitAnlagen = (h) => { folge.push(h); for (const a of akte.dokumente.filter((a) => a.art === 'anlage' && a.parent === h.datei && !weg(a))) mitAnlagen(a); };
    for (const h of haupt) mitAnlagen(h);
    for (const d of akte.dokumente) if (!weg(d) && !folge.includes(d)) folge.push(d);
    const einlagen = (z.einlagen ?? []).filter((e) => !e.teppich && e.in);
    for (const d of folge) {
      let q; try { q = await quelle(d.datei); } catch { continue; }
      const n = q.getPageCount(), s = zd[d.datei] ?? {};
      const bl = blattLabels(s.blatt, n);
      const kopien = await doc.copyPages(q, q.getPageIndices());
      const eintrag = { titel: d.art === 'anlage' ? `  ${d.titel}` : titelVon(d), seite: null, kinder: [] };
      for (let p = 0; p <= n; p++) {
        for (const e of einlagen.filter((e) => e.in.datei === d.datei && e.in.nach === p)) {
          const es = await einlageSeite(doc, fonts, e, ordner); eintrag.seite ??= es;
          eintrag.kinder.push({ titel: `Eingelegt: ${e.titel || 'Einlegeblatt'}`, seite: es });
        }
        if (p === n) break;
        const seite = kopien[p]; doc.addPage(seite); eintrag.seite ??= seite;
        zeichneBearbeitungen(seite, s, p + 1);
        if (bl) stempel(seite, fonts.fett, `Bl. ${bl[p]}`, { fx: 0.97, fy: 0.02, rechts: true, groesse: 11, farbeText: rgb(0.11, 0.25, 0.47) });
        for (const nz of (s.notizen ?? []).filter((x) => x.seite === p + 1)) {
          haftnotiz(doc, seite, nz, fonts);
          if (nz.rand) eintrag.kinder.push({ titel: `Lesezeichen S. ${p + 1}: ${String(nz.text ?? '').split('\n')[0].slice(0, 60)}`, seite });
        }
        const lz = (s.lesezeichen ?? []).find((l) => l.seite === p + 1);
        if (lz) eintrag.kinder.push({ titel: `Lesezeichen S. ${p + 1}${bl ? ' (Bl. ' + bl[p] + ')' : ''}`, seite });
      }
      eintrag.kinder.sort((a, b) => doc.getPages().indexOf(a.seite) - doc.getPages().indexOf(b.seite));
      if (eintrag.seite) gliederung.push(eintrag);
    }
    // lose Einlegeblätter vom Arbeitstisch kommen ans Ende
    for (const e of (z.einlagen ?? []).filter((e) => !e.teppich && !e.in && !e.entwurf)) {
      const es = await einlageSeite(doc, fonts, e, ordner); gliederung.push({ titel: `Eigenes Blatt: ${e.titel || 'Einlegeblatt'}`, seite: es });
    }
  }
  if (!doc.getPageCount()) throw Object.assign(new Error(was === 'exzerpt' ? 'Das Exzerpt ist noch leer.' : 'Die Akte ist leer.'), { code: 400 });
  inhaltsverzeichnis(doc, gliederung);
  return { daten: await doc.save(), seiten: doc.getPageCount() };
}

/** Standbild bzw. Foto als eine PDF-Seite (A4, hoch oder quer), darunter, woher es stammt */
export async function bildAlsPdf(jpeg, unterschrift) {
  const doc = await PDFDocument.create();
  doc.setCreator('E-Akte-Tisch'); doc.setProducer('E-Akte-Tisch');
  const bild = await doc.embedJpg(jpeg);
  const quer = bild.width > bild.height;
  const [W, H] = quer ? [841.89, 595.28] : [595.28, 841.89];
  const seite = doc.addPage([W, H]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const rand = 36, unten = 40;
  const f = Math.min((W - 2 * rand) / bild.width, (H - 2 * rand - unten) / bild.height);
  const w = bild.width * f, h = bild.height * f;
  seite.drawImage(bild, { x: (W - w) / 2, y: rand + unten + (H - 2 * rand - unten - h) / 2, width: w, height: h });
  seite.drawText(bereinige(font)(unterschrift).slice(0, 140), { x: rand, y: rand, size: 10, font, color: rgb(0.25, 0.25, 0.25) });
  return doc.save();
}
