// Briefkopf der Kanzlei (für Schriftsätze und um eigene Schriftsätze zu erkennen) – nie im Programmcode.
// Reihenfolge: einstellungen.json „briefkopf“ (beim ersten Start ausgefüllt) → app\briefkopf.json (nicht im Git, nicht im Paket) → keiner.
// Form: { titel: 'Max Muster | Rechtsanwalt', zeilen: ['Kanzlei …', '', 'Straße', 'PLZ Ort', 'Telefon …', 'E-Mail …'], merkmale?: [Regex-Texte] }
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setzeEigeneMerkmale } from './pdfwerk.mjs';

const DATEI = join(dirname(fileURLToPath(import.meta.url)), 'briefkopf.json');
const woertlich = (s) => new RegExp(String(s).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i');

export async function liesBriefkopf(einstellungenDatei) {
  try { const e = JSON.parse(await readFile(einstellungenDatei, 'utf8')); if (e.briefkopf?.titel) return e.briefkopf; } catch { /* keine */ }
  try { return JSON.parse((await readFile(DATEI, 'utf8')).replace(/^\uFEFF/, '')); } catch { return null; }
}
/** Merkmale eigener Schriftsätze setzen: ausdrücklich angegebene (Regex-Texte) oder Titelzeile und Kanzleiname wörtlich */
export async function briefkopfAnwenden(einstellungenDatei) {
  const b = await liesBriefkopf(einstellungenDatei);
  let m = [];
  if (b?.merkmale?.length) m = b.merkmale.map((s) => new RegExp(s, 'i'));
  else if (b) m = [b.titel, b.zeilen?.[0]].filter((s) => s && s.trim().length > 4 && !s.startsWith('[')).map(woertlich);
  setzeEigeneMerkmale(m);
  return b;
}
