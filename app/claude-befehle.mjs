// Befehle auf Zuruf (Punkt 3): eine Claude-Sitzung legt Exzerpt-Seiten an, setzt Lesezeichen, Haftnotizen und
// Textmarkierungen – atomar in die tisch.json der Akte. Bei „markierung-text“ findet der Server die Stelle selbst
// (so muss die Claude-Sitzung keine Pixel ausrechnen: „markiere ‚offensichtlich unwirksam‘ auf Seite 3“).
import { readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { liesTextPositionen } from './pdfwerk.mjs';

// Farben wie in der Oberfläche (tisch.js)
const FARBEN = ['#d64541', '#e67e22', '#f1c40f', '#27ae60', '#2e86de'];      // Lesezeichen, Haftnotizen
const MARKFARBEN = ['#ffeb3b', '#8bc34a', '#f48fb1', '#81d4fa', '#ffb74d'];  // Textmarker
const HAFT_BREITE = 0.24;
const neueId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const farbeVon = (f, liste, grund) => (typeof f === 'number' ? liste[f] ?? liste[grund] : (typeof f === 'string' && /^#/.test(f)) ? f : liste[grund]);
const norm = (t) => (t ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Findet eine Textstelle auf einer Seite und gibt die Kästen (Seitenanteil) zurück, zeilenweise zusammengefasst. */
export function findeStellen(items, suche) {
  const ns = norm(suche); if (!ns) return [];
  let nv = '', map = [], prevSpace = true;
  items.forEach((it, i) => {
    for (const ch of (it.s + ' ').toLowerCase()) {
      if (/\s/.test(ch)) { if (prevSpace) continue; nv += ' '; map.push(i); prevSpace = true; }
      else { nv += ch; map.push(i); prevSpace = false; }
    }
  });
  const rects = [];
  let from = 0, idx;
  while ((idx = nv.indexOf(ns, from)) !== -1 && rects.length < 40) {
    const dabei = [...new Set(map.slice(idx, idx + ns.length))].map((i) => items[i]).filter(Boolean);
    from = idx + Math.max(1, ns.length);
    // nach Zeilen (ähnliches y) gruppieren
    const zeilen = [];
    for (const it of dabei.sort((a, b) => a.y - b.y || a.x - b.x)) {
      let z = zeilen.find((g) => Math.abs(g.y - it.y) < 0.012);
      if (!z) { z = { y: it.y, items: [] }; zeilen.push(z); }
      z.items.push(it);
    }
    for (const z of zeilen) {
      const x0 = Math.min(...z.items.map((i) => i.x)), x1 = Math.max(...z.items.map((i) => i.x + i.w));
      const y0 = Math.min(...z.items.map((i) => i.y)), y1 = Math.max(...z.items.map((i) => i.y + i.h));
      rects.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  }
  return rects;
}

/** Wendet eine Liste von Anmerkungs-Befehlen atomar auf die tisch.json der Akte an. */
export async function wendeBefehleAn(ordner, aktionen) {
  const pfad = join(ordner, 'tisch.json');
  let z; try { z = JSON.parse(await readFile(pfad, 'utf8')); } catch { z = {}; }
  z.dokumente ??= {}; z.exzerpt ??= [];
  const posCache = new Map();
  const positionen = async (datei) => {
    if (!posCache.has(datei)) posCache.set(datei, await liesTextPositionen(await readFile(join(ordner, datei))));
    return posCache.get(datei);
  };
  const doc = (datei) => (z.dokumente[datei] ??= {});
  const meldungen = [];
  let getan = 0;

  for (const a of aktionen) {
    const d = a.datei;
    try {
      if (a.typ === 'exzerpt') {
        if (!z.exzerpt.some((x) => x.datei === d && x.seite === a.seite)) {
          z.exzerpt.push({ id: neueId(), datei: d, seite: a.seite, zeit: new Date().toISOString() }); getan++;
        }
      } else if (a.typ === 'exzerpt-weg') {
        const vor = z.exzerpt.length; z.exzerpt = z.exzerpt.filter((x) => !(x.datei === d && x.seite === a.seite)); getan += vor - z.exzerpt.length;
      } else if (a.typ === 'lesezeichen') {
        const o = doc(d); o.lesezeichen = (o.lesezeichen ?? []).filter((l) => l.seite !== a.seite);
        o.lesezeichen.push({ seite: a.seite, farbe: farbeVon(a.farbe, FARBEN, 2) }); getan++;
      } else if (a.typ === 'lesezeichen-weg') {
        const o = doc(d); o.lesezeichen = (o.lesezeichen ?? []).filter((l) => l.seite !== a.seite); getan++;
      } else if (a.typ === 'haftnotiz') {
        const o = doc(d); o.notizen ??= [];
        const n = { seite: a.seite, x: Math.max(0, Math.min(1 - HAFT_BREITE, a.x ?? 0.5)), y: Math.max(0, Math.min(0.9, a.y ?? 0.1)),
          text: String(a.text ?? ''), farbe: farbeVon(a.farbe, FARBEN, 2), w: HAFT_BREITE };
        if (a.rand === 'rechts' || a.rand === 'links') { n.rand = a.rand; }
        o.notizen.push(n); getan++;
      } else if (a.typ === 'markierung') {
        const o = doc(d); o.markierungen ??= [];
        o.markierungen.push({ seite: a.seite, x: +a.x, y: +a.y, w: +a.w, h: +a.h, farbe: farbeVon(a.farbe, MARKFARBEN, 0) }); getan++;
      } else if (a.typ === 'markierung-text') {
        const o = doc(d); o.markierungen ??= [];
        const seiten = await positionen(d);
        const zielSeiten = a.seite ? seiten.filter((s) => s.n === a.seite) : seiten;
        let n = 0;
        for (const s of zielSeiten) for (const r of findeStellen(s.items, a.text)) {
          o.markierungen.push({ seite: s.n, ...r, farbe: farbeVon(a.farbe, MARKFARBEN, 0) }); n++;
        }
        getan += n;
        meldungen.push(`„${String(a.text).slice(0, 40)}“: ${n} Stelle${n === 1 ? '' : 'n'} markiert${a.seite ? ' (S. ' + a.seite + ')' : ''}`);
        if (!n) meldungen.push(`„${String(a.text).slice(0, 40)}“: nicht gefunden – evtl. Scan ohne Text`);
      } else {
        meldungen.push(`Unbekannter Befehl: ${a.typ}`);
      }
    } catch (e) { meldungen.push(`Fehler bei ${a.typ} (${d}): ${e.message}`); }
  }

  await writeFile(pfad + '.neu', JSON.stringify(z, null, 1), 'utf8');
  await rename(pfad + '.neu', pfad);
  return { getan, meldungen };
}

// ---------- Relationstabelle (Punkt 4: „relationstechnische Synapse“) ----------
// Eine Claude-Sitzung kann die Relation aus den Schriftsätzen füllen; Hans bearbeitet sie danach am Tisch.
const REL_STATUS = ['offen', 'unstreitig', 'schluessig', 'bestritten', 'unerheblich', 'unschluessig'];
const relFund = (arr) => (Array.isArray(arr) ? arr : [])
  .map((f) => ({ datei: String(f?.datei ?? ''), seite: Math.max(1, parseInt(f?.seite, 10) || 1) }))
  .filter((f) => f.datei);
const relFeld = (v) => (v && typeof v === 'object' && !Array.isArray(v))
  ? { text: String(v.text ?? ''), fund: relFund(v.fund) }
  : { text: String(v ?? ''), fund: [] };
function normRelZeile(r = {}) {
  const status = REL_STATUS.includes(r?.wuerdigung?.status) ? r.wuerdigung.status : 'offen';
  return {
    id: neueId(), thema: String(r.thema ?? ''),
    klaeger: relFeld(r.klaeger), beklagter: relFeld(r.beklagter), beweis: relFeld(r.beweis),
    wuerdigung: { text: String(r?.wuerdigung?.text ?? ''), status },
  };
}
/** Schreibt die Relationstabelle atomar in die tisch.json. ersetzen=true leert vorher, sonst werden Zeilen angehängt. */
export async function setzeRelation(ordner, { rubrum, zeilen = [], ersetzen = false } = {}) {
  const pfad = join(ordner, 'tisch.json');
  let z; try { z = JSON.parse(await readFile(pfad, 'utf8')); } catch { z = {}; }
  const r = (z.relation ??= { zeilen: [] });
  if (typeof rubrum === 'string') r.rubrum = rubrum;
  if (ersetzen) r.zeilen = [];
  r.zeilen ??= [];
  for (const roh of (Array.isArray(zeilen) ? zeilen : [])) r.zeilen.push(normRelZeile(roh));
  await writeFile(pfad + '.neu', JSON.stringify(z, null, 1), 'utf8');
  await rename(pfad + '.neu', pfad);
  return { zeilen: r.zeilen.length };
}
