// Word-Blätter (Hans 14.12.2026): Jede Word-Datei, die auf dem RAM-Desk entsteht (Schriftsatz, Notiz/Vermerk, Entwurf von
// Claude), liegt in <Akte>\Schriftsätze\ als echte .docx – und zugleich als Blatt auf dem Tisch. Das Blatt ist eine
// PDF-Ansicht im Aktenordner (Name mit Datum/Uhrzeit vorn wie alle Blätter); tisch.json: dokumente[<pdf>].word = '<name>.docx'.
// Wird die Word-Datei geändert (hier oder auf dem Laptop – der Abgleich bringt die .docx mit), zieht das Blatt nach.
// Umwandeln mit Word aus einer KOPIE (ramicro.ps1 -Modus umwandeln), nie in Hans' offenem Dokument.

import { readdir, stat, writeFile, rm } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { wordNachPdf } from './ramicro.mjs';

export const WORD_ORDNER = 'Schriftsätze';
const zz = (n) => String(n).padStart(2, '0');
const laeuft = new Map(); // Aktenordner → Promise (je Akte nur eine Umwandlung zur Zeit)
const fehlgeschlagen = new Map(); // .docx → Änderungszeit, bei der Word scheiterte (nicht alle 45 s neu versuchen)

/** Welche Word-Dateien brauchen ein (neues) Blatt? Trägt neue Blätter in zustand ein; liefert die Umwandlungsaufträge. */
export async function wordPlan(ordner, zustand) {
  let namen = [];
  try { namen = await readdir(join(ordner, WORD_ORDNER)); } catch { return { auftraege: [], geaendert: false }; }
  const docs = (zustand.dokumente ??= {});
  const zuBlatt = new Map(Object.entries(docs).filter(([, v]) => v?.word).map(([k, v]) => [v.word.toLowerCase(), k]));
  const vorhanden = new Set((await readdir(ordner)).map((n) => n.toLowerCase()));
  const auftraege = []; let geaendert = false;
  for (const n of namen.filter((x) => /\.docx$/i.test(x) && !x.startsWith('~$'))) {
    const quelle = join(ordner, WORD_ORDNER, n);
    const s = await stat(quelle).catch(() => null); if (!s || s.size < 200) continue; // gerade im Entstehen
    let blatt = zuBlatt.get(n.toLowerCase());
    if (!blatt) {
      const d = new Date(Math.min(s.birthtimeMs || s.mtimeMs, s.mtimeMs));
      const m = /^(\d{4}-\d{2}-\d{2})\s+(.*)\.docx$/i.exec(n);
      const stamm = m ? `${m[1]} ${zz(d.getHours())}.${zz(d.getMinutes())} ${m[2]}`
        : `${d.getFullYear()}-${zz(d.getMonth() + 1)}-${zz(d.getDate())} ${zz(d.getHours())}.${zz(d.getMinutes())} ${n.replace(/\.docx$/i, '')}`;
      blatt = `${stamm}.pdf`;
      // Blatt gleichen Namens ohne Word-Verknüpfung (z. B. Oberfläche hat sie mit altem Stand überschrieben) → übernehmen
      if (!(vorhanden.has(blatt.toLowerCase()) && !docs[blatt]?.word)) for (let i = 2; vorhanden.has(blatt.toLowerCase()); i++) blatt = `${stamm} (${i}).pdf`;
      vorhanden.add(blatt.toLowerCase());
      const titel = (m ? m[2] : n.replace(/\.docx$/i, '')).trim();
      const bezeichnung = `${zz(d.getDate())}.${zz(d.getMonth() + 1)}.${d.getFullYear()} ${zz(d.getHours())}:${zz(d.getMinutes())} - ${titel}`;
      docs[blatt] = { bezeichnung, ...(docs[blatt] ?? {}), word: n, parent: null, herkunft: 'eigen', neu: true };
      geaendert = true;
    }
    const b = await stat(join(ordner, blatt)).catch(() => null);
    if ((!b || b.mtimeMs < s.mtimeMs - 2000) && fehlgeschlagen.get(quelle) !== s.mtimeMs) auftraege.push({ quelle, ziel: join(ordner, blatt), blatt, mtime: s.mtimeMs });
  }
  return { auftraege, geaendert };
}

/** Umwandeln (im Hintergrund, je Akte einmal zur Zeit). fertig(blaetter) wird nach erfolgreicher Umwandlung gerufen. */
export function wordUmwandeln(ordner, auftraege, fertig) {
  if (!auftraege.length || laeuft.has(ordner)) return;
  const arbeit = (async () => {
    const liste = join(tmpdir(), `ramdesk-word-${Date.now()}.json`);
    await writeFile(liste, JSON.stringify(auftraege.map(({ quelle, ziel }) => ({ quelle, ziel }))), 'utf8');
    try {
      const w = await wordNachPdf(liste, (60 + 30 * auftraege.length) * 1000);
      const ok = (w.ergebnisse ?? []).map((e, i) => (e.ok ? auftraege[i].blatt : null)).filter(Boolean);
      for (const [i, e] of (w.ergebnisse ?? []).entries()) if (!e.ok) fehlgeschlagen.set(auftraege[i].quelle, auftraege[i].mtime), console.log('Word-Blatt nicht umgewandelt:', basename(auftraege[i].quelle), e.fehler);
      if (ok.length) await fertig(ok);
    } catch (e) { for (const a of auftraege) fehlgeschlagen.set(a.quelle, a.mtime); console.log('Word-Blatt:', e.message); }
    finally { await rm(liste, { force: true }); laeuft.delete(ordner); }
  })();
  laeuft.set(ordner, arbeit);
}
