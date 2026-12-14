// „Akte holen“ – Dokumente eines E-Akten-Ordners (Standard: Prozessteil) direkt aus RA-MICRO auf den Tisch (14.12.2026).
// NUR LESEN: Die Abfrage läuft über ramicro.ps1 (SQL-Server RAMICRO2025, ApplicationIntent=ReadOnly, nur SELECT);
// Dateien werden aus RA-MICROs Datenablage (Standard R:\ra) kopiert, Word/RTF/E-Mail aus einer Kopie in PDF umgewandelt.
//
// Was die Datenbank liefert (raEloakte.dbo.tblElo_AktenArchiv): AktenNr/Jahrgang, IDNode (Ordner der E-Akte,
// Namen in tblElo_TreeNodes + tblElo_Text, z. B. „Prozessteil“), Rubrik (95 eigene Schriftsätze, 94 eigene Anlagen,
// 75 Gegner, 74 Anlagen des Gegners, 85 Gericht), ParentDoc (Anlage → Schriftsatz), Version (Zeitpunkt),
// Bemerkung (Titel), Dateiname (relativ zu R:\ra). Kurzbezeichnung der Akte: RAMICRO.dbo.tblAkten.
import { spawn } from 'node:child_process';
import { readFile, writeFile, rename, mkdir, copyFile, readdir, stat, rm } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { zerlegeName } from './ordnen.mjs';
import { msgAlsPdf } from './msg.mjs';
import { basename } from 'node:path';

const HIER = dirname(fileURLToPath(import.meta.url));
const DATEN = () => process.env.RAMICRO_DATEN ?? 'R:\\ra';
const INSTANZ = () => process.env.RAMICRO_SQL ?? '.\\RAMICRO2025';
const WANDELBAR = new Set(['.doc', '.docx', '.rtf', '.odt', '.txt', '.htm', '.html']); // über Word (Kopie, schreibgeschützt)

/** RA-MICRO legt Fassungen als „…pdf.v#1“ ab, wenn die Hauptdatei fehlt: dann die höchste Fassung nehmen */
async function findeDatei(pfad) {
  if (await stat(pfad).then(() => true, () => false)) return pfad;
  const ord = dirname(pfad), name = basename(pfad).toLowerCase();
  const fass = (await readdir(ord).catch(() => [])).map((n) => [n, /\.v#(\d+)$/i.exec(n)]).filter(([n, m]) => m && n.toLowerCase().startsWith(name + '.v#'))
    .sort((a, b) => Number(b[1][1]) - Number(a[1][1]));
  return fass.length ? join(ord, fass[0][0]) : null;
}

function ps(args, zeitMs = 10 * 60 * 1000) {
  return new Promise((ok, nein) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HIER, 'ramicro.ps1'), ...args, '-Instanz', INSTANZ()], { windowsHide: true });
    let aus = '', err = '';
    let wordPid = null;
    const t = setTimeout(() => {
      p.kill(); if (wordPid) try { process.kill(wordPid); } catch { /* schon zu */ }
      nein(new Error('RA-MICRO antwortet nicht (Zeitgrenze)'));
    }, zeitMs);
    p.stdout.on('data', (d) => (aus += d));
    p.stderr.on('data', (d) => { err += d; const m = /WORDPID (\d+)/.exec(err); if (m) wordPid = Number(m[1]); });
    p.on('error', (e) => { clearTimeout(t); nein(e); });
    p.on('close', () => {
      clearTimeout(t);
      try { const j = JSON.parse(aus.trim().replace(/^\uFEFF/, '')); if (j.ok === false) nein(new Error(j.fehler)); else ok(j); }
      catch { nein(new Error('RA-MICRO-Abfrage: ' + (err.replace(/WORDPID \d+\s*/, '') || aus).trim().slice(0, 300))); }
    });
  });
}

/** Word → PDF über ramicro.ps1 (eigene Word-Instanz, aus einer Kopie); liste = JSON-Datei [{quelle, ziel}] */
export const wordNachPdf = (liste, zeitMs) => ps(['-Modus', 'umwandeln', '-Liste', liste], zeitMs);

/** „12/34“, „12-34“, „12_34 …“ → {nr: 12, jahr: 2034} */
export function aktenzeichen(az) {
  const m = String(az ?? '').trim().match(/^(\d{1,5})\s*[/\-_ ]\s*(\d{2}|\d{4})\b/);
  if (!m) return null;
  const j = Number(m[2]);
  return { nr: Number(m[1]), jahr: j < 100 ? 2000 + j : j };
}

export const pruefeRamicro = () => ps(['-Modus', 'pruefen'], 20000);

// ── Rubriken (14.12.2026): RA-MICROs Auswahlliste „Rubriken E-Akte“ = Datei <Daten>\mas\Rubrik.msk
//    (Zeilen „Kennz<TAB>Beschreibung<TAB>BBBGGGRRR“ – Windows-Farbwert, Blau zuerst! –, Windows-Zeichensatz). Ältere Kennzeichen (KO, UN, FA …) aus Rubrik_alte.msk.txt.
let rubrikCache = null;
function liesMsk(text) {
  const m = new Map();
  for (const z of text.split(/\r?\n/)) {
    const [k, name, farbe] = z.split('\t'); if (!k || name == null) continue;
    const f = /^(\d{3})(\d{3})(\d{3})$/.exec((farbe ?? '').trim());
    m.set(k.trim(), { nr: k.trim(), name: name.replace(/\s+/g, ' ').trim(), farbe: f ? '#' + [f[3], f[2], f[1]].map((x) => Number(x).toString(16).padStart(2, '0')).join('') : null });
  }
  return m;
}
export async function liesRubriken() {
  if (rubrikCache && Date.now() - rubrikCache.zeit < 10 * 60 * 1000) return rubrikCache.liste;
  const lies = async (n) => { try { return liesMsk(new TextDecoder('windows-1252').decode(await readFile(join(DATEN(), 'mas', n)))); } catch { return new Map(); } };
  const alt = await lies('Rubrik_alte.msk.txt'), neu = await lies('Rubrik.msk');
  const liste = new Map([...alt, ...neu]); // aktuelle Liste geht vor
  rubrikCache = { zeit: Date.now(), liste };
  return liste;
}
// Die 17 Hauptrubriken in der Reihenfolge der RA-MICRO-Auswahlliste (Hans, 14.12.2026); die übrigen folgen nachrangig.
export const HAUPTRUBRIKEN = ['95', '94', '85', '84', '75', '74', '65', '64', '55', '45', '44', '43', '35', '34', '33', '25', '15'];
/** Alle Rubriken als Liste: Hauptrubriken zuerst (RA-MICRO-Reihenfolge), dann die übrigen aktuellen, dann die alten Kennzeichen. */
export async function rubrikListe() {
  const m = await liesRubriken();
  const haupt = HAUPTRUBRIKEN.filter((k) => m.has(k)).map((k) => ({ ...m.get(k), haupt: true }));
  // übrige: zweistellige Nummern absteigend (99, 98, 97, 14, 13 …), dann die alten Buchstaben-Kennzeichen
  const rest = [...m.values()].filter((r) => !HAUPTRUBRIKEN.includes(r.nr))
    .sort((a, b) => (/^\d+$/.test(b.nr) - /^\d+$/.test(a.nr)) || b.nr.localeCompare(a.nr, 'de', { numeric: true }));
  return [...haupt, ...rest];
}
/** Rubrik eines Dokuments: Nummer, Name, Farbe wie in RA-MICRO; unbekannt → das Kennzeichen selbst */
export async function rubrikInfo(nr) {
  const k = String(nr ?? '').trim(); if (!k) return null;
  return (await liesRubriken()).get(k) ?? { nr: k, name: `Rubrik ${k}`, farbe: null };
}
// Ordnername wie in RA-MICRO (doppelte Leerzeichen weg, verbotene Zeichen ersetzt): „X beA oder E-Mail / Versch.“ → „X beA oder E-Mail _ Versch.“
export const ordnerName = (n) => String(n).replace(/\s+/g, ' ').trim().replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '') || 'Ordner';
export const istProzessteil = (n) => String(n ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === 'prozessteil';

/** Nur die Ordnerliste einer Akte (mit Zahl der Dokumente) – für die Auswahl beim Holen */
export async function liesRamicroOrdner(az) {
  const a = aktenzeichen(az); if (!a) throw new Error('Aktenzeichen bitte so: 12/34');
  const r = await ps(['-Modus', 'akte', '-Nr', String(a.nr), '-Jahr', String(a.jahr), '-Ordner', ''], 60000);
  if (!r.akte) throw new Error(`Akte ${a.nr}/${String(a.jahr).slice(2)} gibt es in RA-MICRO nicht.`);
  return { akte: r.akte, ordner: r.ordner };
}

/** Liest Akte und Dokumentliste (ohne etwas zu kopieren) */
export async function liesRamicroAkte(az, ordner = 'Prozessteil') {
  const a = aktenzeichen(az); if (!a) throw new Error('Aktenzeichen bitte so: 12/34');
  const r = await ps(['-Modus', 'akte', '-Nr', String(a.nr), '-Jahr', String(a.jahr), '-Ordner', ordner], 60000);
  if (!r.akte) throw new Error(`Akte ${a.nr}/${String(a.jahr).slice(2)} gibt es in RA-MICRO nicht.`);
  if (!r.dokumente.length) throw new Error(`In der Akte ${r.akte.nummer} gibt es keinen Ordner „${ordner}“ mit Dokumenten (vorhanden: ${r.ordner.filter((o) => o.dokumente).map((o) => o.name).join(', ')}).`);
  return { ...a, ...r };
}

const zz = (n) => String(n).padStart(2, '0');
// Wie RA-MICROs PDF-Export: Zeitpunkt in Weltzeit (UTC) – so passen die Namen zu bereits exportierten Akten.
function zeitTeile(version) {
  const d = new Date(version); // ohne Zeitzone = Ortszeit
  return { iso: `${d.getUTCFullYear()}-${zz(d.getUTCMonth() + 1)}-${zz(d.getUTCDate())} ${zz(d.getUTCHours())}.${zz(d.getUTCMinutes())}`,
    de: `${zz(d.getUTCDate())}.${zz(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${zz(d.getUTCHours())}:${zz(d.getUTCMinutes())}` };
}
const sauber = (t) => t.replace(/\.(pdf|docx?|rtf|msg)$/i, '').replace(/_/g, ' ').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Dokument';
// Herkunftsfarbe (grün/blau/rot) nur, wo die Rubrik sie eindeutig sagt; alle anderen Rubriken zeigen Name und Farbe aus RA-MICRO
const HERKUNFT = { 95: 'eigen', 94: 'eigen', 75: 'gegner', 74: 'gegner', 85: 'gericht', '01': 'eigen', '04': 'eigen', '03': 'gericht', '05': 'gegner', '06': 'gegner' };
// Anlagen-Rubriken: „… Anlagen“ (94 eigene, 74 Gegner, 64 Dritte/SV; alte Kennzeichen 04, 06)
const ANLAGE_RUBRIK = new Set(['94', '74', '64', '04', '06']);

/** Ordnername einer neuen Akte wie beim RA-MICRO-Export: „12-34_Kläger _ Beklagte“ */
export const aktenOrdnerName = (akte) => `${akte.nummer.replace('/', '-')}_${akte.kurz ?? ''}`.replace(/\//g, '_').replace(/[<>:"\\|?*]/g, '_').trim();

/**
 * Holt die Dokumente auf den Tisch. `aktenDir` = Aktenwurzel; `ziel` = vorhandener Aktenordner (sonst neu).
 * Schon vorhandene Dokumente (gleicher Name wie im Export oder früher geholt) bleiben unberührt.
 */
export async function holeAkte(aktenDir, az, { ziel = null, ordner = 'Prozessteil' } = {}) {
  const r = await liesRamicroAkte(az, ordner);
  // Prozessteil liegt im Aktenordner selbst (wie bisher); jeder andere Unterordner wird ein eigener Tisch „<Akte> › <Unterordner>“
  const wurzel = ziel ?? join(aktenDir, aktenOrdnerName(r.akte));
  const aktenOrdner = istProzessteil(ordner) ? wurzel : join(wurzel, ordnerName(ordner === '(ohne Unterordner)' ? 'Ohne Unterordner' : ordner));
  const neueAkte = !(await stat(aktenOrdner).then(() => true, () => false));
  await mkdir(aktenOrdner, { recursive: true });
  const tischPfad = join(aktenOrdner, 'tisch.json');
  let z; try { z = JSON.parse(await readFile(tischPfad, 'utf8')); } catch { z = {}; }
  z.dokumente ??= {};
  const dateiNamen = await readdir(aktenOrdner);
  // Auch schon zerlegte Dokumente (Original unsichtbar in .original\) gelten als vorhanden – sonst käme z. B. AST1 doppelt.
  const zerlegt = await readdir(join(aktenOrdner, '.original')).catch(() => []);
  const vorhanden = new Set([...dateiNamen, ...zerlegt].map((n) => n.toLowerCase()));
  const nachNr = new Map(Object.entries(z.dokumente).filter(([, v]) => v?.ramicro).map(([k, v]) => [v.ramicro, k]));

  // 1. Namen festlegen. beA-Ausgangskopien (ArchivID 16384) nur, wenn es das Dokument nicht ohnehin schon gibt (Beispiel: „Klage.pdf“
  //    neben „Klage“, „Anlage_K1.pdf“ neben „Anlage K1“).
  const titelSchluessel = (t) => sauber(t ?? '').toLowerCase().replace(/\s+/g, '');
  const original = new Set(r.dokumente.filter((d) => d.archiv !== 16384).map((d) => titelSchluessel(d.titel)));
  const dokumente = r.dokumente.filter((d) => d.archiv !== 16384 || !original.has(titelSchluessel(d.titel)));
  // Schon da? gleicher Name, oder gleicher Titel am selben Tag (Export nahm manchmal die beA-Kopie mit anderer Uhrzeit)
  const dateien = dateiNamen.filter((n) => /\.pdf$/i.test(n));
  const schonDaAlsName = (name) => {
    if (vorhanden.has(name.toLowerCase())) return name;
    const m = /^(\d{4}-\d{2}-\d{2}) \d{2}\.\d{2} (.*)\.pdf$/i.exec(name); if (!m) return null;
    const t = titelSchluessel(m[2]);
    const f = dateien.find((n) => { const k = /^(\d{4}-\d{2}-\d{2}) \d{2}\.\d{2} (.*)\.pdf$/i.exec(n); return k && k[1] === m[1] && titelSchluessel(k[2]) === t; });
    return f ?? null;
  };
  const plan = [];
  const vergeben = new Set();
  for (const d of dokumente) {
    const ext = extname(d.datei ?? '').toLowerCase();
    if (ext !== '.pdf' && ext !== '.msg' && !WANDELBAR.has(ext)) continue; // beA-Hüllen, XML u. ä. gehören nicht auf den Tisch
    const t = zeitTeile(d.version), titel = sauber(d.titel ?? '');
    let name = `${t.iso} ${titel}.pdf`;
    for (let k = 2; vergeben.has(name.toLowerCase()); k++) name = `${t.iso} ${titel} (${k}).pdf`;
    vergeben.add(name.toLowerCase());
    plan.push({ d, ext, name: nachNr.get(d.nr) ?? schonDaAlsName(name) ?? name, bezeichnung: `${t.de} - ${(d.titel ?? '').trim()}` });
  }
  const nameVon = new Map(plan.map((p) => [p.d.nr, p.name]));

  // 2. Kopieren / umwandeln (nur, was noch nicht da ist)
  const neu = [], schonDa = [], fehler = [], wandeln = [];
  for (const p of plan) {
    if (vorhanden.has(p.name.toLowerCase())) { schonDa.push(p.name); continue; }
    const quelle = await findeDatei(join(DATEN(), p.d.datei));
    if (!quelle) { fehler.push(`${p.name}: Datei fehlt in RA-MICRO (${p.d.datei})`); continue; }
    p.quelle = quelle;
    try {
      if (p.ext === '.pdf') { await copyFile(quelle, join(aktenOrdner, p.name)); neu.push(p); }
      else if (p.ext === '.msg') { await writeFile(join(aktenOrdner, p.name), await msgAlsPdf(await readFile(quelle))); neu.push(p); }
      else wandeln.push(p);
    } catch (e) { fehler.push(`${p.name}: ${e.message}`); }
  }
  if (wandeln.length) {
    const liste = join(tmpdir(), `ramdesk-${Date.now()}.json`);
    await writeFile(liste, JSON.stringify(wandeln.map((p) => ({ quelle: p.quelle, ziel: join(aktenOrdner, p.name) }))), 'utf8');
    try {
      const w = await ps(['-Modus', 'umwandeln', '-Liste', liste], (60 + 30 * wandeln.length) * 1000);
      for (const [i, e] of (w.ergebnisse ?? []).entries()) {
        if (e.ok) neu.push(wandeln[i]); else fehler.push(`${wandeln[i].name}: nicht umwandelbar (${String(e.fehler ?? '').slice(0, 120)})`);
      }
    } catch (e) { fehler.push('Umwandeln in PDF: ' + e.message); }
    finally { await rm(liste, { force: true }); }
  }

  // 3. tisch.json: Herkunft (Rubrik), Anlage → Schriftsatz (ParentDoc), Bezeichnung wie im Export
  for (const p of plan) {
    if (!dateiNamen.some((n) => n.toLowerCase() === p.name.toLowerCase()) && !neu.includes(p)) continue; // zerlegte Originale nicht eintragen
    const e = (z.dokumente[p.name] ??= {});
    e.ramicro = p.d.nr;
    if (p.d.rubrik) { const ri = await rubrikInfo(p.d.rubrik); e.rubrik = p.d.rubrik; e.rubrikName = ri.name; e.rubrikFarbe = ri.farbe; }
    e.bezeichnung ??= p.bezeichnung;
    const herkunft = HERKUNFT[p.d.rubrik] ?? (/^d3\\/i.test(p.d.datei) ? 'eigen' : null);
    if (herkunft && !e.herkunft) e.herkunft = herkunft;
    if (neu.includes(p)) {
      // Rubrik geht vor: 94/74 = Anlage, andere Rubriken (95/75/85) = Schriftsatz, auch wenn „Anlagen“ im Titel steht
      const istAnlage = p.d.rubrik ? ANLAGE_RUBRIK.has(p.d.rubrik) : zerlegeName(p.name).istAnlage;
      const eltern = p.d.parent && nameVon.get(p.d.parent);
      if (istAnlage && eltern && eltern !== p.name) e.parent = eltern;
      else if (!istAnlage) e.parent = null;
      if (!neueAkte) e.neu = true; // NEU-Marke bis zum ersten Aufschlagen
    }
  }
  z.quelle ??= `RA-MICRO ${r.akte.nummer} (${ordner.replace(/\s+/g, ' ').trim()})`;
  await writeFile(tischPfad + '.neu', JSON.stringify(z, null, 1), 'utf8');
  await rename(tischPfad + '.neu', tischPfad);
  return { akte: r.akte, ordner: aktenOrdner, neueAkte, neu: neu.map((p) => p.name), schonDa, fehler, gesamt: plan.length };
}
