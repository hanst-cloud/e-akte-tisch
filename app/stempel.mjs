// Anlagenstempel nachträglich aufbringen (14.12.2026, Auftrag Hans: Anlagen K1–K8 der Klageschrift in AST1 waren ungestempelt).
// Stil wie die gestempelten Anlagen in den Akten: schwarzer Rahmen, fett „Anlage K1“, oben auf der ersten Seite,
// weiß hinterlegt (auch auf Scans lesbar). Das ungestempelte Original bleibt unsichtbar in `.original\ungestempelt\`.
import { PDFDocument, StandardFonts, rgb } from './vendor/pdf-lib/pdf-lib.esm.min.js';
import { readFile, writeFile, rename, mkdir, stat, copyFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';

/** Stempelt die erste Seite (bzw. `seiten`) eines PDF. Gibt die neuen Bytes zurück. */
export async function stempelPdf(daten, text, { seiten = [1] } = {}) {
  const doc = await PDFDocument.load(daten, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const groesse = 10;
  for (const nr of seiten) {
    const seite = doc.getPage(Math.min(Math.max(1, nr), doc.getPageCount()) - 1);
    const { width, height } = seite.getSize();
    const rot = seite.getRotation().angle % 360;
    const breiteText = font.widthOfTextAtSize(text, groesse);
    const w = breiteText + 16, h = groesse + 7;
    // Lage wie in den Akten: oben, etwas rechts der Mitte, ~22 pt vom oberen Rand (bei gedrehten Seiten umrechnen)
    const sichtBreite = rot === 90 || rot === 270 ? height : width;
    const sx = Math.round(sichtBreite * 0.5 - w / 2 + sichtBreite * 0.08), sy = 22;
    let x, y, drehung = 0;
    if (rot === 90) { x = sy + h; y = sx; drehung = 90; }
    else if (rot === 180) { x = width - sx; y = sy + h; drehung = 180; }
    else if (rot === 270) { x = width - sy - h; y = height - sx; drehung = 270; }
    else { x = sx; y = height - sy - h; }
    const opt = { rotate: { type: 'degrees', angle: drehung } };
    seite.drawRectangle({ x, y, width: w, height: h, color: rgb(1, 1, 1), borderColor: rgb(0, 0, 0), borderWidth: 1, ...opt });
    // Text innerhalb des Rahmens (Drehung um die Ecke x/y)
    const rad = (drehung * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const dx = 8, dy = 4.5;
    seite.drawText(text, { x: x + dx * cos - dy * sin, y: y + dx * sin + dy * cos, size: groesse, font, color: rgb(0, 0, 0), ...opt });
  }
  return Buffer.from(await doc.save({ useObjectStreams: true }));
}

/** Stempelt eine Datei im Aktenordner an Ort und Stelle; das ungestempelte Original wandert nach `.original\ungestempelt\`. */
export async function stempleDatei(ordner, datei, text) {
  const pfad = join(ordner, datei);
  const daten = await readFile(pfad);
  const neu = await stempelPdf(daten, text);
  const sicher = join(ordner, '.original', 'ungestempelt', datei);
  await mkdir(dirname(sicher), { recursive: true });
  try { await stat(sicher); } catch { await copyFile(pfad, sicher); } // erstes Original behalten
  await writeFile(pfad + '.neu', neu);
  await rename(pfad + '.neu', pfad);
  return { datei, text };
}

/** „Anlage K1 Dienstvertrag …“ → „Anlage K1“ (Stempeltext aus dem Titel) */
export function stempelText(titel) {
  const m = String(titel).match(/\b(?:Anlage\s*)?((?:BK|BB|AST|AG|K|B|A)\s?\d{1,3}[a-z]?)\b/i);
  return m ? `Anlage ${m[1].replace(/\s+/g, ' ').toUpperCase().replace(/^([A-Z]+)\s?(\d)/, '$1$2')}` : null;
}
