// RAM-Desk (früher E-Akte-Tisch) – Oberfläche
// Stand 13.12.2026: Werkzeugkiste auf jeder Ebene, Leser in drei Stufen (aufgeschlagen, Vollbild = halber Bildschirm,
// ganz groß), Gehe zu, Lesen/Schreiben nebeneinander, Exzerpt, Einlegeblätter, Blattzahlen, Müll, Buch-Ausgabe, Beweismittel.
import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id);
const FARBEN = ['#d64541', '#e67e22', '#f1c40f', '#27ae60', '#2e86de']; // Lesezeichen und Haftnotizen (Hans: fünf reichen)
const BREITE = 170;          // Blattbreite bei Größe 1
const VERHAELTNIS = 1.414;   // DIN A4
const ABSTAND_X = 70, ABSTAND_Y = 110, RAND = 40;
const RECHTS_FREI = 250;     // rechts auf dem Tisch: Werkzeugkiste, Rekorder, Schreibblock

let akte = null;             // { id, name, dokumente: [...], zustand }
let aktiverTisch = 'haupt';  // 'haupt', 'teppich' (Müll), 'exzerpt' oder Dateiname des Schriftsatzes (Anlagentisch)
const MARKFARBEN = ['#ffeb3b', '#8bc34a', '#f48fb1', '#81d4fa', '#ffb74d'];
let lupeZoom = Number(localStorage.getItem('lupeZoom')) || 1.6; // mit dem Mausrad in der Lupe verstellbar
let lupeLetzte = null;
let modus = null;            // null, 'lupe', 'mark' oder 'notiz'
let markFarbe = MARKFARBEN[0];
let haftFarbe = FARBEN[2];   // Farbe der nächsten Haftnotiz
let wegModus = false;        // Tisch: Blätter anklicken = auf die Ebene „Unwichtig“ legen
const TEPPICH = 'teppich';   // Ebene „Unwichtig“ (früher „Unter dem Teppich“, dann „Müll“): weggelegt, nicht gelöscht
const EXZERPT = 'exzerpt';
const RELATION = 'relation'; // Ebene „Relation“ (relationstechnische Synapse): Relationstabelle zur Akte
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const deDatum = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const neueId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const textAusHtml = (h) => { const d = document.createElement('div'); d.innerHTML = h ?? ''; d.querySelectorAll('br,p,div,li,h2,h3,tr').forEach((x) => x.append('\n')); return d.textContent.replace(/\n{3,}/g, '\n\n').trim(); };

// ---------- Zustand (wird in tisch.json im Aktenordner gespeichert) ----------
const z = () => akte.zustand;
function dz(datei) {
  const d = (z().dokumente ??= {});
  return (d[datei] ??= {});
}
let speicherTimer = null;
function speichern() {
  clearTimeout(speicherTimer);
  speicherTimer = setTimeout(async () => {
    await fetch(`/api/zustand?akte=${encodeURIComponent(akte.id)}`, { method: 'PUT', body: JSON.stringify(z()) });
  }, 400);
}
async function sofortSpeichern() {
  clearTimeout(speicherTimer);
  await fetch(`/api/zustand?akte=${encodeURIComponent(akte.id)}`, { method: 'PUT', body: JSON.stringify(z()) });
}
const groesse = () => z().groesse ?? 1;

// ---------- Symbole ----------
const SYM = {
  lupe: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>',
  mark: '<path d="M3 21h9"/><path d="M14.5 3.5l6 6L11 19H5v-6z"/>',
  notiz: '<path d="M5 4h14v10l-6 6H5z"/><path d="M13 20v-6h6"/>',
  lz: '<path d="M7 3h10v18l-5-4-5 4z"/>',
  gehe: '<path d="M4 12h15"/><path d="M13 6l6 6-6 6"/>',
  exzerpt: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/><path d="M9 13h7M9 17h5"/>',
  einlage: '<path d="M7 3h11v18H7z"/><path d="M10 8h5M10 12h5M10 16h3"/><path d="M3 7v10"/>',
  blatt: '<path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16"/>',
  vollbild: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  kleiner: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  minimieren: '<rect x="5" y="9" width="14" height="10" rx="1"/><path d="M8 5h8"/>',
  zu: '<path d="M4 7h16v12H4z"/><path d="M4 7l8 6 8-6"/>',
  muell: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  ordnen: '<rect x="4" y="4" width="6" height="7"/><rect x="14" y="4" width="6" height="7"/><rect x="4" y="14" width="6" height="7"/><rect x="14" y="14" width="6" height="7"/>',
  farbe: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-2 0-3 3 0 4-1 3-3 3-5c0-4-4-7-9-7z"/><circle cx="7.5" cy="11" r="1.3"/><circle cx="11" cy="7" r="1.3"/><circle cx="16" cy="8.5" r="1.3"/>',
  koffer: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4h6v3"/>',
  buch: '<path d="M3 5h7a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H3z"/><path d="M21 5h-7a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h7z"/>',
  zurueck: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  mehr: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  unwichtig: '<path d="M4 13v6h16v-6"/><path d="M12 3v11"/><path d="M8 10l4 4 4-4"/>',
  schreiben: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/><path d="M14 20h6"/>',
  claude: '<path d="M4 5h16v11H9l-4 4z"/><path d="M8 9h8M8 12h5"/>',
  relation: '<path d="M12 3v16"/><path d="M5 7h14"/><path d="M5 7l-2 6a3 3 0 0 0 6 0z"/><path d="M19 7l-2 6a3 3 0 0 0 6 0z"/><path d="M8 21h8"/>',
};
const ikon = (n) => `<svg viewBox="0 0 24 24" class="ik" aria-hidden="true">${SYM[n] ?? ''}</svg>`;

// ---------- PDFs laden und zeichnen ----------
const pdfCache = new Map();
function ladePdf(datei) {
  const schluessel = akte.id + '|' + datei;
  if (!pdfCache.has(schluessel)) {
    const url = `/api/pdf?akte=${encodeURIComponent(akte.id)}&datei=${encodeURIComponent(datei)}`;
    pdfCache.set(schluessel, pdfjs.getDocument({ url, standardFontDataUrl: './vendor/pdfjs/standard_fonts/', isEvalSupported: false }).promise);
  }
  return pdfCache.get(schluessel);
}
// höchstens drei Vorschaubilder gleichzeitig
const warteschlange = []; let laufend = 0;
function vorschau(canvas, datei, seite, breite) {
  return new Promise((ok) => { warteschlange.push({ canvas, datei, seite, breite, ok }); naechste(); });
}
async function naechste() {
  if (laufend >= 3 || !warteschlange.length) return;
  const a = warteschlange.shift(); laufend++;
  try {
    const pdf = await ladePdf(a.datei);
    const seite = await pdf.getPage(Math.min(Math.max(1, a.seite), pdf.numPages));
    const v1 = seite.getViewport({ scale: 1 });
    const scale = (a.breite * devicePixelRatio) / v1.width;
    const v = seite.getViewport({ scale });
    a.canvas.width = Math.round(v.width); a.canvas.height = Math.round(v.height);
    await seite.render({ canvasContext: a.canvas.getContext('2d'), viewport: v }).promise;
  } catch (e) { console.warn(a.datei, e); }
  laufend--; a.ok(); naechste();
}

// ---------- Akten wählen ----------
let OHNE_RAMICRO = false; // Paket zum Weitergeben (RAMDESK_QUELLE=ordner): kein „Akte holen“, kein „Mitnehmen“, Aufgaben an Claude
const TEAM = () => (OHNE_RAMICRO ? 'Claude' : 'das Juristen-Team');
async function ladeAktenliste(wunsch) {
  const r = await (await fetch('/api/akten')).json();
  OHNE_RAMICRO = r.quelle === 'ordner';
  $('holen-knopf').hidden = OHNE_RAMICRO;
  const sel = $('akte');
  sel.innerHTML = '';
  for (const a of r.akten) sel.add(new Option(a.name, a.id));
  if (!r.akten.length) { akte = null; pruefeEingang(); baueKiste(); zeigeHinweis(`Noch keine Akte da.<br>Ziehen Sie ein PDF der Prozessakte hierher<br>oder legen Sie PDFs in den Ordner<br><b>${esc(r.ordner)}</b>.`); return; }
  const id = wunsch ?? new URLSearchParams(location.search).get('akte') ?? localStorage.getItem('akte');
  sel.value = r.akten.some((a) => a.id === id) ? id : r.akten[0].id;
  await oeffneAkte(sel.value);
}
async function oeffneAkte(id) {
  akte = await (await fetch(`/api/akte?id=${encodeURIComponent(id)}`)).json();
  for (const d of akte.dokumente) if (d.word) pdfCache.delete(akte.id + '|' + d.datei); // Word-Blatt kann sich geändert haben
  localStorage.setItem('akte', id);
  const at = z().aktiverTisch;
  aktiverTisch = at && (at === 'haupt' || at === TEPPICH || at === EXZERPT || at === RELATION || akte.dokumente.some((d) => d.datei === at)) ? at : 'haupt';
  z().offeneTische = (z().offeneTische ?? []).filter((t) => akte.dokumente.some((d) => d.datei === t));
  zeichneReiter(); zeichneTisch(); pruefeEingang(); zeigeMitnehmenKnopf(); $('mitnehmen-info').hidden = true;
}

// ---------- Reiter ----------
const dokument = (datei) => akte.dokumente.find((d) => d.datei === datei);
const unterTeppich = (d) => !!z().dokumente?.[d.datei]?.teppich;
const anlagenVon = (datei) => akte.dokumente.filter((d) => d.art === 'anlage' && d.parent === datei && !unterTeppich(d));
/** Alle Blätter, die (auch mehrstufig) unter diesem Blatt liegen – Anlage einer Anlage (14.12.2026) */
function nachfahren(datei, aus = new Set()) {
  for (const d of akte.dokumente) if (d.art === 'anlage' && d.parent === datei && !aus.has(d.datei)) { aus.add(d.datei); nachfahren(d.datei, aus); }
  return aus;
}
const istSonderEbene = (id) => id === 'haupt' || id === TEPPICH || id === EXZERPT || id === RELATION;
const einlagen = () => (z().einlagen ??= []);
const exzerpt = () => (z().exzerpt ??= []);
const einlagenIn = (datei, nach) => einlagen().filter((e) => !e.teppich && e.in?.datei === datei && e.in.nach === nach);
function zeichneReiter() {
  const nav = $('reiter'); nav.innerHTML = '';
  const knopf = (text, id, schliessbar, klasse, titel) => {
    const b = document.createElement('button'); b.type = 'button';
    b.className = (aktiverTisch === id ? 'aktiv ' : '') + (klasse ?? '');
    b.append(text); b.dataset.ziel = id; if (titel) b.title = titel;
    b.onclick = () => wechsleTisch(id);
    if (schliessbar) {
      const x = document.createElement('span'); x.className = 'zu'; x.textContent = '✕'; x.title = 'Anlagentisch schließen';
      x.onclick = (e) => { e.stopPropagation(); schliesseTisch(id); };
      b.append(x);
    }
    nav.append(b);
  };
  knopf('Arbeitstisch', 'haupt', false);
  for (const t of (z().offeneTische ?? [])) knopf('Anlagen ' + (dokument(t)?.titel ?? t), t, true);
  const nE = exzerpt().filter((x) => dokument(x.datei)).length;
  knopf(`📑 Exzerpt${nE ? ' (' + nE + ')' : ''}`, EXZERPT, false, 'exzerpt-reiter',
    'Ausgewählte Seiten aus der Akte (im Dokument: Werkzeugkiste „Ins Exzerpt“). Jede Seite trägt einen Stempel mit Dokument und Seite.');
  const nR = (z().relation?.zeilen ?? []).length;
  knopf(`⚖ Relation${nR ? ' (' + nR + ')' : ''}`, RELATION, false, 'relation-reiter',
    'Relationstabelle (relationstechnische Synapse): streitiger Vortrag Kläger ↔ Beklagter, Beweis, rechtliche Würdigung – mit Fundstellen, die auf den Tisch zeigen.');
  const nM = akte.dokumente.filter(unterTeppich).length + einlagen().filter((e) => e.teppich).length;
  knopf(`⤵ Unwichtig${nM ? ' (' + nM + ')' : ''}`, TEPPICH, false, 'teppich-reiter',
    'Weggelegte, unwichtige Blätter liegen hier – nichts ist gelöscht. Zurückholen: ↩ am Blatt oder Blatt auf „Arbeitstisch“ ziehen.');
}
/** Blatt auf einen anderen Tisch legen: 'haupt', TEPPICH (Müll), EXZERPT (oben liegende Seite) oder Schriftsatz (dann Anlage) */
async function verlegeBlatt(datei, ziel) {
  const s = dz(datei), d = dokument(datei);
  if (ziel === RELATION) return; // auf die Relation zieht man keine Blätter – Fundstellen setzt man in der Tabelle
  if (ziel === EXZERPT) { legeInsExzerpt(datei, [s.seite ?? 1]); return; }
  if (ziel === TEPPICH) { if (s.teppich) return; s.teppich = true; }
  else {
    if (ziel === datei) return;
    if (ziel !== 'haupt' && nachfahren(datei).has(ziel)) { alert('Ein Blatt kann nicht unter seine eigenen Anlagen gelegt werden.'); return; }
    const neuParent = ziel === 'haupt' ? null : ziel;
    if (!s.teppich && (d.art === 'anlage' ? d.parent : null) === neuParent) return;
    delete s.teppich; s.parent = neuParent;
  }
  delete s.x; delete s.y; // auf dem neuen Tisch frei hinlegen
  await sofortSpeichern();
  await oeffneAkte(akte.id);
}
/** Tisch: Blatt auf die Ebene „Unwichtig“ legen (kurze Meldung, nichts gelöscht) */
async function legeWeg(datei) {
  const t = dokument(datei)?.titel ?? '';
  await verlegeBlatt(datei, TEPPICH);
  zeigeMeldung(`„${t}“ liegt jetzt unter „Unwichtig“ – zurückholen mit ↩.`);
}
async function holeAusDemMuell(datei) {
  const s = dz(datei); delete s.teppich; delete s.x; delete s.y;
  await sofortSpeichern(); await oeffneAkte(akte.id);
}
function wechsleTisch(id) {
  if (wegModus && id !== aktiverTisch) beendeWegModus();
  aktiverTisch = id; z().aktiverTisch = id;
  if (id !== 'haupt' && id !== TEPPICH && id !== EXZERPT && id !== RELATION && !(z().offeneTische ??= []).includes(id)) z().offeneTische.push(id);
  speichern(); zeichneReiter(); zeichneTisch(); $('tisch').scrollTo(0, 0);
}
function schliesseTisch(id) {
  z().offeneTische = (z().offeneTische ?? []).filter((t) => t !== id);
  if (aktiverTisch === id) { const p = dokument(id)?.parent; aktiverTisch = p && z().offeneTische.includes(p) ? p : 'haupt'; }
  z().aktiverTisch = aktiverTisch;
  speichern(); zeichneReiter(); zeichneTisch();
}

// ---------- Der Tisch ----------
function zeigeHinweis(html) { const h = $('hinweis'); h.innerHTML = html; h.hidden = !html; }
/** Karten auf dem aktiven Tisch: Dokumente, Exzerpt-Seiten oder Einlegeblätter – jede mit eigener Lage (x, y) */
function kartenAufTisch() {
  const dok = (d) => ({ art: 'dok', d, s: dz(d.datei) });
  const ein = (e) => ({ art: 'ein', e, s: e });
  if (aktiverTisch === TEPPICH) return [...akte.dokumente.filter(unterTeppich).map(dok), ...einlagen().filter((e) => e.teppich).map(ein)];
  if (aktiverTisch === RELATION) return [];
  if (aktiverTisch === EXZERPT) return exzerpt().filter((x) => dokument(x.datei)).map((x) => ({ art: 'exz', x, s: x }));
  if (aktiverTisch === 'haupt') return [...akte.dokumente.filter((d) => d.art !== 'anlage' && !unterTeppich(d)).map(dok),
    ...einlagen().filter((e) => !e.teppich && !e.in && !e.entwurf).map(ein)];
  return anlagenVon(aktiverTisch).map(dok);
}
function legeAus(karten, nurFehlende) {
  const g = groesse();
  const b = BREITE, h = BREITE * VERHAELTNIS;
  const spalten = Math.max(1, Math.floor((($('tisch').clientWidth - RECHTS_FREI) / g - RAND) / (b + ABSTAND_X)));
  let i = 0;
  const belegt = (x, y) => karten.some((k) => k.s.x !== undefined && Math.abs(k.s.x - x) < b && Math.abs(k.s.y - y) < h);
  for (const k of karten) {
    if (nurFehlende && k.s.x !== undefined) continue;
    let x, y;
    do { x = RAND + (i % spalten) * (b + ABSTAND_X); y = RAND + 10 + Math.floor(i / spalten) * (h + ABSTAND_Y); i++; } while (nurFehlende && belegt(x, y));
    k.s.x = x; k.s.y = y;
  }
}
function zeichneTisch() {
  const platte = $('platte'); platte.innerHTML = '';
  if (!akte) return;
  if (aktiverTisch === RELATION) {
    $('geraete').hidden = true; $('block').hidden = true; $('kiste').hidden = true; zeigeHinweis('');
    platte.style.width = ''; platte.style.height = '';
    zeichneRelation(platte);
    return;
  }
  const karten = kartenAufTisch();
  zeigeHinweis(karten.length ? '' : aktiverTisch === 'haupt' ? 'Diese Akte ist leer.'
    : aktiverTisch === TEPPICH ? 'Hier liegt noch nichts.<br><br>Unwichtiges weglegen: Werkzeugkiste „Unwichtig“, dann die Blätter anklicken – oder ein Blatt auf diesen Reiter ziehen. Nichts wird gelöscht – mit ↩ holen Sie es zurück.'
    : aktiverTisch === EXZERPT ? 'Das Exzerpt ist noch leer.<br><br>Schlagen Sie ein Dokument auf und klicken Sie in der Werkzeugkiste auf „Ins Exzerpt“. Die Seite kommt hierher, mit Stempel: Dokument und Seite.'
    : 'Zu diesem Schriftsatz gibt es keine Anlagen.');
  if (aktiverTisch === 'haupt' && karten.length === 1 && karten[0].art === 'dok' && karten[0].d.gliederung > 1) {
    const d0 = karten[0].d;
    zeigeHinweis(`Das ist eine ganze Prozessakte in einer Datei (${d0.seiten} Seiten, ${d0.gliederung} Dokumente im Inhaltsverzeichnis).<br><br>
      <button type="button" id="jetzt-zerlegen" style="font-size:18px;padding:10px 18px;border-radius:8px;border:0;background:#f1c40f;font-weight:700;cursor:pointer">In Schriftsätze und Anlagen zerlegen</button>`);
    $('jetzt-zerlegen').onclick = () => zerlegeDatei(d0.datei);
  }
  if (karten.some((k) => k.s.x === undefined)) { legeAus(karten, true); speichern(); }
  const g = groesse(); let maxX = 0, maxY = 0;
  for (const k of karten) {
    const el = k.art === 'dok' ? baueBlatt(k.d, g) : k.art === 'exz' ? baueExzerptBlatt(k.x, g) : baueEinlageBlatt(k.e, g);
    platte.append(el); maxX = Math.max(maxX, k.s.x); maxY = Math.max(maxY, k.s.y);
  }
  platte.style.width = (maxX * g + BREITE * g + 400) + 'px';
  platte.style.height = (maxY * g + BREITE * VERHAELTNIS * g + 300) + 'px';
  zeigeBlock(); baueKiste();
  $('geraete').hidden = !akte || aktiverTisch !== 'haupt' || offen() || !$('mitschrift').hidden; if (!$('geraete').hidden && $('aufgaben') && $('aufgaben').dataset.akte !== akte.id) zeichneClaude();
}

const KLAMMER_SVG = `<svg viewBox="0 0 40 70" aria-hidden="true"><path d="M14 58 V14 a8 8 0 0 1 16 0 V52 a12 12 0 0 1 -24 0 V20" fill="none" stroke="#e8e8e8" stroke-width="4.5" stroke-linecap="round"/><path d="M14 58 V14 a8 8 0 0 1 16 0 V52 a12 12 0 0 1 -24 0 V20" fill="none" stroke="#c0392b" stroke-width="2.5" stroke-linecap="round"/></svg>`;

/** Kleiner Knopf oben am Blatt: wegwerfen (in den Müll) bzw. im Müll: zurückholen */
function eckKnopf(el, art, titel, tun) {
  const k = document.createElement('button'); k.type = 'button'; k.className = 'eck ' + art; k.title = titel;
  k.innerHTML = art === 'zurueck' ? ikon('zurueck') : ikon('unwichtig');
  k.onpointerdown = (e) => e.stopPropagation();
  k.onclick = (e) => { e.stopPropagation(); tun(); };
  el.querySelector('.papier').append(k);
}

const HERKUNFTS_RUBRIK = new Set(['95', '94', '75', '74', '85', '01', '04', '03', '05', '06']); // Rubriken, aus denen die Herkunftsfarbe folgt
function baueBlatt(d, g) {
  const s = dz(d.datei);
  const b = BREITE * g, h = b * VERHAELTNIS;
  const el = document.createElement('div');
  el.className = 'blatt'; el.style.left = s.x * g + 'px'; el.style.top = s.y * g + 'px'; el.style.width = b + 'px';
  el.dataset.datei = d.datei;
  const papier = document.createElement('div'); papier.className = 'papier'; papier.style.height = h + 'px';
  papier.title = 'Anklicken zum Aufschlagen – festhalten und ziehen zum Verschieben';
  if (d.seiten > 1) papier.insertAdjacentHTML('beforeend', '<div class="stapel s2"></div><div class="stapel s1"></div>');
  const canvas = document.createElement('canvas'); canvas.style.position = 'relative';
  papier.append(canvas);
  if (s.neu) papier.insertAdjacentHTML('beforeend', '<div class="neu-marke" title="Nachgereicht – verschwindet nach dem ersten Aufschlagen">NEU</div>');
  const seite = s.seite ?? 1;
  vorschau(canvas, d.datei, seite, b);
  const ueber = document.createElement('div'); ueber.className = 'ueberlagerung';
  for (const m of (s.markierungen ?? []).filter((m) => m.seite === seite)) {
    const x = document.createElement('div'); x.className = 'm';
    Object.assign(x.style, { left: prozent(m.x), top: prozent(m.y), width: prozent(m.w), height: prozent(m.h), background: m.farbe });
    ueber.append(x);
  }
  for (const n of (s.notizen ?? []).filter((n) => n.seite === seite && !n.rand)) {
    const x = document.createElement('div'); x.className = 'n';
    Object.assign(x.style, { left: prozent(n.x), top: prozent(n.y), width: prozent(n.w ?? HAFT_BREITE), background: haftHinterGrund(n.farbe) });
    x.textContent = n.text ?? '';
    ueber.append(x);
  }
  papier.append(ueber);
  const bl = blattLabels(d.datei);
  const nEin = einlagen().filter((e) => !e.teppich && e.in?.datei === d.datei).length;
  if (seite > 1 || bl) papier.insertAdjacentHTML('beforeend', `<div class="seitenmarke">S. ${seite} / ${d.seiten || '?'}${bl ? ' · Bl. ' + esc(bl[seite - 1] ?? '') : ''}</div>`);
  if (nEin) papier.insertAdjacentHTML('beforeend', `<div class="einlage-marke" title="${nEin} von Ihnen eingelegte${nEin > 1 ? ' Blätter' : 's Blatt'}">📄 ${nEin}</div>`);
  papier.append(lesezeichenReihe(d, s, h, false));
  el.append(papier);
  const anl = aktiverTisch !== TEPPICH && aktiverTisch !== EXZERPT ? anlagenVon(d.datei) : [];
  if (anl.length) {
    const k = document.createElement('button'); k.type = 'button'; k.className = 'klammer';
    k.title = `${anl.length} Anlage${anl.length > 1 ? 'n' : ''} – anklicken öffnet den Anlagentisch`;
    k.innerHTML = KLAMMER_SVG + `<span class="zahl">${anl.length}</span>`;
    k.onclick = (e) => { e.stopPropagation(); wechsleTisch(d.datei); };
    k.onpointerdown = (e) => e.stopPropagation();
    el.append(k);
  }
  const datum = d.datum ? deDatum(d.datum) : '';
  // RA-MICRO-Rubrik ohne eindeutige Herkunft (z. B. 45 Korrespondenz, 55 Unterlagen): Farbe der Rubrik statt geratener Herkunft
  const rubrikFarbig = d.rubrik && d.rubrikFarbe && !HERKUNFTS_RUBRIK.has(d.rubrik);
  const von = d.art !== 'anlage' && d.herkunft && !rubrikFarbig ? d.herkunft : null;
  el.insertAdjacentHTML('beforeend', `<div class="beschriftung${von ? ' von-' + von : ''}"><div class="t"></div><div class="d"></div></div>`);
  if (von) el.classList.add('von-' + von); // Herkunftsstreifen an der Karte (modernes Design)
  el.querySelector('.beschriftung .t').textContent = d.titel;
  // „03.10.2026 04:55 - Titel“ unter dem Titel nur einmal: bei gleichem Titel nur Datum und Uhrzeit
  const bez = d.bezeichnung && d.bezeichnung !== d.titel ? d.bezeichnung : (datum + (d.zeit ? ' ' + d.zeit : ''));
  const kurzBez = /^(\d{2}\.\d{2}\.\d{4}(?: \d{2}:\d{2})?) - (.*)$/.exec(bez);
  el.querySelector('.beschriftung .d').textContent = kurzBez && kurzBez[2].replace(/\.(pdf|docx?|rtf|msg)$/i, '').replace(/\W/g, '').toLowerCase() === String(d.titel).replace(/\W/g, '').toLowerCase() ? kurzBez[1] : bez;
  if (d.rubrik) { // Rubrik aus RA-MICRO: nur die Farbe am Blatt (Hans 14.12.: keine Zeile „Nummer · Name“)
    if (!von && d.rubrikFarbe && d.art !== 'anlage') { el.classList.add('von-rubrik'); el.style.setProperty('--rubrik', d.rubrikFarbe); }
  }
  if (d.word) { // Word-Blatt (14.12.2026): echte Word-Datei, das Blatt zeigt den gespeicherten Stand
    const w = document.createElement('button'); w.type = 'button'; w.className = 'word-marke';
    w.title = 'Word-Datei – anklicken öffnet sie in Word. Nach dem Speichern zeigt das Blatt den neuen Stand (nach etwa einer Minute). Auf dem Laptop genauso.';
    w.innerHTML = '<b>W</b> In Word bearbeiten';
    w.onpointerdown = (e) => e.stopPropagation();
    w.onclick = (e) => { e.stopPropagation(); oeffneWord(d.word); };
    el.querySelector('.beschriftung').append(w);
  }
  if (aktiverTisch === TEPPICH) eckKnopf(el, 'zurueck', 'Zurückholen – das Blatt kommt wieder dorthin, wo es lag', () => holeAusDemMuell(d.datei));
  else eckKnopf(el, 'weg', 'Unwichtig – zur Seite legen (nichts wird gelöscht, Sie können es zurückholen)', () => legeWeg(d.datei));
  ziehbar(el, papier, s, {
    klick: () => (wegModus && aktiverTisch !== TEPPICH ? legeWeg(d.datei) : oeffneLeser(d, s.seite ?? 1)),
    reiter: (ziel) => (ziel === TEPPICH ? legeWeg(d.datei) : verlegeBlatt(d.datei, ziel)),
  });
  return el;
}

function baueExzerptBlatt(x, g) {
  const d = dokument(x.datei);
  const b = BREITE * g, h = b * VERHAELTNIS;
  const el = document.createElement('div');
  el.className = 'blatt exz'; el.style.left = x.x * g + 'px'; el.style.top = x.y * g + 'px'; el.style.width = b + 'px';
  const papier = document.createElement('div'); papier.className = 'papier'; papier.style.height = h + 'px';
  papier.title = 'Anklicken zum Lesen – festhalten und ziehen zum Verschieben';
  const canvas = document.createElement('canvas'); papier.append(canvas);
  vorschau(canvas, x.datei, x.seite, b);
  papier.insertAdjacentHTML('beforeend', `<div class="stempel klein">${esc(stempelText(x.datei, x.seite))}</div>`);
  el.append(papier);
  el.insertAdjacentHTML('beforeend', `<div class="beschriftung"><div class="t"></div><div class="d"></div></div>`);
  el.querySelector('.beschriftung .t').textContent = `${d.titel}, S. ${x.seite}`;
  el.querySelector('.beschriftung .d').textContent = d.datum ? deDatum(d.datum) : '';
  eckKnopf(el, 'weg', 'Aus dem Exzerpt nehmen (das Dokument selbst bleibt unverändert)', () => nimmAusExzerpt(x.id));
  ziehbar(el, papier, x, {
    klick: () => oeffneQuelle({ art: 'exzerpt' }, { index: exzerpt().filter((y) => dokument(y.datei)).indexOf(x) }),
    reiter: (ziel) => { if (ziel === TEPPICH) nimmAusExzerpt(x.id); },
  });
  return el;
}

function baueEinlageBlatt(e, g) {
  const b = BREITE * g, h = b * VERHAELTNIS;
  const el = document.createElement('div');
  el.className = 'blatt ein'; el.style.left = e.x * g + 'px'; el.style.top = e.y * g + 'px'; el.style.width = b + 'px';
  const papier = document.createElement('div'); papier.className = 'papier einlage-papier'; papier.style.height = h + 'px';
  papier.title = 'Eingelegtes Blatt (von Ihnen) – anklicken zum Lesen und Schreiben. Auf ein Dokument ziehen: wird dort eingelegt.';
  papier.innerHTML = `<div class="einlage-band">Eingelegt</div><div class="einlage-vorschau" style="font-size:${7 * g}px"></div>`;
  papier.querySelector('.einlage-vorschau').textContent = ((e.kopf ? (e.titel || 'Notiz') + '\n' : '') + textAusHtml(e.html)).slice(0, 600);
  el.append(papier);
  el.insertAdjacentHTML('beforeend', `<div class="beschriftung von-ein"><div class="t"></div><div class="d">Einlegeblatt</div></div>`);
  el.querySelector('.beschriftung .t').textContent = e.titel || 'Einlegeblatt';
  if (e.kopf) el.querySelector('.beschriftung .d').textContent = 'Notiz' + (e.erstellt ? ' vom ' + new Date(e.erstellt).toLocaleDateString('de-DE') : '');
  const weg = async () => { e.teppich = true; delete e.x; await sofortSpeichern(); zeichneReiter(); zeichneTisch(); };
  if (e.teppich) eckKnopf(el, 'zurueck', 'Zurückholen auf den Arbeitstisch', async () => { delete e.teppich; delete e.x; await sofortSpeichern(); zeichneReiter(); zeichneTisch(); });
  else eckKnopf(el, 'weg', 'Unwichtig – zur Seite legen (nichts wird gelöscht)', weg);
  ziehbar(el, papier, e, {
    klick: () => (wegModus && !e.teppich ? weg() : oeffneQuelle({ art: 'einlage', id: e.id })),
    reiter: async (ziel) => { if (ziel === TEPPICH) e.teppich = true; else if (ziel === 'haupt') delete e.teppich; else return; delete e.x; await sofortSpeichern(); zeichneReiter(); zeichneTisch(); },
    aufBlatt: async (blattEl) => { // auf ein Dokument gezogen: hinter die oben liegende Seite einlegen
      const datei = blattEl.dataset.datei; if (!datei) return false;
      e.in = { datei, nach: dz(datei).seite ?? 1 }; delete e.x; delete e.y;
      await sofortSpeichern(); zeichneTisch();
      zeigeMeldung(`Eingelegt in „${dokument(datei).titel}“ hinter Seite ${e.in.nach}.`);
      return true;
    },
  });
  return el;
}

function lesezeichenReihe(d, s, hoehe, gross) {
  const reihe = document.createElement('div'); reihe.className = 'lz-reihe' + (gross ? ' gross' : '');
  // Lesezeichen und an den Rand geschobene Haftnotizen (= beschriftete Lesezeichen); im Leser die der offenen Seite nicht doppelt
  const randNotizen = (s.notizen ?? []).filter((n) => n.rand && !(gross && n.seite === aktuelleSeite()))
    .map((n) => ({ seite: n.seite, farbe: n.farbe ?? FARBEN[2], text: haftKurz(n) }));
  const lz = [...(s.lesezeichen ?? []), ...randNotizen].sort((a, b) => a.seite - b.seite);
  const hz = gross ? 34 : 27;
  let letztes = -hz;
  for (const l of lz) {
    const anteil = d.seiten > 1 ? (l.seite - 1) / (d.seiten - 1) : 0;
    const top = Math.max(letztes + hz, Math.min(hoehe - hz, anteil * (hoehe - hz)));
    letztes = top;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'lz' + (gross && l.seite === aktuelleSeite() ? ' hier' : '') + (l.text ? ' beschriftet' : '');
    b.style.top = top + 'px'; b.style.background = l.farbe; b.textContent = 'S. ' + l.seite + (l.text ? ' · ' + l.text.slice(0, gross ? 26 : 16) : '');
    b.title = (l.text ? 'Beschriftetes Lesezeichen (Haftnotiz am Rand), Seite ' : 'Lesezeichen Seite ') + l.seite + (l.text ? ': ' + l.text : '');
    b.onpointerdown = (e) => e.stopPropagation();
    b.onclick = (e) => { e.stopPropagation(); if (gross) geheZuSeite(l.seite); else oeffneLeser(d, l.seite); };
    reihe.append(b);
  }
  return reihe;
}

/**
 * Verschieben mit der Maus; ein kurzer Klick ohne Bewegung schlägt auf.
 * s: Lage {x, y}; tun.klick(), tun.reiter(ziel) beim Loslassen über einem Reiter, tun.aufBlatt(el) über einem anderen Blatt.
 */
function ziehbar(el, griff, s, tun) {
  griff.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const g = groesse();
    const start = { x: e.clientX, y: e.clientY, sx: s.x, sy: s.y };
    let gezogen = false;
    griff.setPointerCapture(e.pointerId);
    const letzte = { x: e.clientX, y: e.clientY };
    const unter = (x, y) => document.elementsFromPoint(x, y).filter((n) => !el.contains(n));
    const bewegen = (m) => {
      letzte.x = m.clientX; letzte.y = m.clientY;
      const hier = unter(m.clientX, m.clientY);
      const reiter = hier.find((x) => x.matches?.('.reiter button'));
      document.querySelectorAll('.reiter button').forEach((b) => b.classList.toggle('ziel', b === reiter));
      const blatt = tun.aufBlatt && hier.find((x) => x.matches?.('.blatt[data-datei]'));
      document.querySelectorAll('.blatt.ziel').forEach((b) => b !== blatt && b.classList.remove('ziel'));
      if (blatt) blatt.classList.add('ziel');
      const dx = m.clientX - start.x, dy = m.clientY - start.y;
      if (!gezogen && Math.hypot(dx, dy) < 5) return;
      if (!gezogen) { gezogen = true; el.classList.add('zieht'); el.style.zIndex = 10; }
      s.x = Math.max(0, start.sx + dx / g); s.y = Math.max(0, start.sy + dy / g);
      el.style.left = s.x * g + 'px'; el.style.top = s.y * g + 'px';
    };
    const los = async () => {
      griff.removeEventListener('pointermove', bewegen); griff.removeEventListener('pointerup', los); griff.removeEventListener('pointercancel', los);
      el.classList.remove('zieht'); el.style.zIndex = '';
      document.querySelectorAll('.reiter button.ziel, .blatt.ziel').forEach((b) => b.classList.remove('ziel'));
      if (!gezogen) { tun.klick(); return; }
      const hier = unter(letzte.x, letzte.y);
      const reiter = hier.find((x) => x.matches?.('.reiter button'));
      if (reiter) { s.x = start.sx; s.y = start.sy; tun.reiter?.(reiter.dataset.ziel); return; }
      if (hier.some((x) => x.id === 'k-unwichtig')) { s.x = start.sx; s.y = start.sy; tun.reiter?.(TEPPICH); return; } // auf den Kisten-Knopf „Unwichtig“ gezogen
      const blatt = tun.aufBlatt && hier.find((x) => x.matches?.('.blatt[data-datei]'));
      if (blatt && await tun.aufBlatt(blatt)) return;
      speichern();
    };
    griff.addEventListener('pointermove', bewegen); griff.addEventListener('pointerup', los); griff.addEventListener('pointercancel', los);
  });
}

// ---------- Blattzahlen (Paginierung, z. B. Ermittlungsakten) ----------
/** Blattzahl je Seite: ab Startzahl; mit Rückseiten jede zweite Seite „nR“; von Hand korrigierbar je Seite. */
function blattLabels(datei) {
  const b = z().dokumente?.[datei]?.blatt; const d = dokument(datei);
  if (!b || !d) return null;
  const n0 = d.seiten || 0, marken = b.marken ?? {};
  const out = []; let n = (b.ab ?? 1) - 1, letzteVorder = false;
  for (let p = 1; p <= n0; p++) {
    const m = marken[p] ?? {};
    if (m.blatt != null) { n = m.blatt - 1; letzteVorder = false; }
    const rueck = m.rueck ? true : m.vorder || m.blatt != null ? false : (b.rueck && letzteVorder);
    if (rueck && n >= 1) { out.push(n + 'R'); letzteVorder = false; } else { n++; out.push(String(n)); letzteVorder = true; }
  }
  return out;
}
function stempelText(datei, seite) {
  const d = dokument(datei); const bl = blattLabels(datei);
  return `${d?.titel ?? datei}${d?.datum ? ' vom ' + deDatum(d.datum) : ''} · S. ${seite}${bl ? ' · Bl. ' + bl[seite - 1] : ''}`;
}

// ---------- Leser: aufgeschlagenes Dokument, Exzerpt oder Einlegeblatt ----------
// Stufe 1 = aufgeschlagen (eine Seite, Kiste daneben), Stufe 2 = „Vollbild“: mittlere Hälfte des Bildschirms, durchgehend,
// Stufe 3 = ganz groß (volle Breite, Kiste und Schreibblock klein und verschiebbar). Mit offenem Schreibblock: nebeneinander.
const L = { quelle: null, folge: [], i: 0, stufe: 1, ansichten: [], beobachter: null, treffer: [], trefferPos: -1, suchwort: '' };
let leserDok = null; // bei einem Dokument: das Dokument
const verhaeltnisse = new Map();
const offen = () => !$('leser').hidden;
const geteilt = () => offen() && !$('mitschrift').hidden;
const eintrag = () => L.folge[L.i];
const aktuelleSeite = () => eintrag()?.art === 'pdf' ? eintrag().seite : null;

function folgeFuer(quelle) {
  if (quelle.art === 'dok') {
    const d = dokument(quelle.datei), n = d.seiten || 1, f = [];
    for (let p = 0; p <= n; p++) {
      for (const e of einlagenIn(d.datei, p)) f.push({ art: 'einlage', id: e.id });
      if (p < n) f.push({ art: 'pdf', datei: d.datei, seite: p + 1 });
    }
    return f;
  }
  if (quelle.art === 'exzerpt') return exzerpt().filter((x) => dokument(x.datei)).map((x) => ({ art: 'pdf', datei: x.datei, seite: x.seite, exzerpt: x.id }));
  return [{ art: 'einlage', id: quelle.id }];
}
async function oeffneLeser(d, seite) { await oeffneQuelle({ art: 'dok', datei: d.datei }, { seite }); }
async function oeffneQuelle(quelle, { seite = 1, index = null, stufe = null } = {}) {
  schliessePop(); schliesseKistePop(); if (modus) setzeModus(null);
  L.quelle = quelle; L.treffer = []; L.trefferPos = -1;
  leserDok = null;
  if (quelle.art === 'dok') {
    const d = dokument(quelle.datei); leserDok = d;
    if (dz(d.datei).neu) { delete dz(d.datei).neu; speichern(); }
    const pdf = await ladePdf(d.datei); d.seiten = pdf.numPages;
    $('leser-titel').textContent = d.titel;
    $('leser-datei').textContent = d.bezeichnung ?? d.datei;
  } else if (quelle.art === 'exzerpt') {
    for (const x of exzerpt()) { const d = dokument(x.datei); if (d && !d.seiten) d.seiten = (await ladePdf(d.datei)).numPages; }
    $('leser-titel').textContent = 'Exzerpt'; $('leser-datei').textContent = `${akte.name} – ausgewählte Seiten mit Stempel`;
  } else {
    const e = einlagen().find((x) => x.id === quelle.id);
    $('leser-titel').textContent = e?.titel || 'Einlegeblatt'; $('leser-datei').textContent = 'Von Ihnen eingelegtes Blatt (nicht Teil der Akte)';
  }
  L.folge = folgeFuer(quelle);
  L.i = index != null ? Math.min(Math.max(0, index), L.folge.length - 1) : Math.max(0, L.folge.findIndex((e) => e.art === 'pdf' && e.seite === seite));
  if (stufe) L.stufe = stufe; else if (!offen()) L.stufe = 1;
  $('leser').hidden = false;
  fuelleZuordnung();
  ordneFlaechen();
}
function fuelleZuordnung() {
  const d = leserDok;
  $('kiste-fuss').hidden = !d;
  if (!d) return;
  $('zerlegen').hidden = !(d.gliederung > 1);
  $('herkunft').value = d.herkunft ?? 'gegner';
  $('herkunft-feld').hidden = d.art === 'anlage';
  const sel = $('zuordnung'); sel.innerHTML = '';
  sel.add(new Option('dem Arbeitstisch', 'haupt'));
  const unter = nachfahren(d.datei);
  for (const s of akte.dokumente.filter((x) => x.datei !== d.datei && !unter.has(x.datei) && !unterTeppich(x) && (x.art !== 'anlage' || x.datei === d.parent || (d.art === 'anlage' && x.parent === d.parent) || anlagenVon(x.datei).length)))
    sel.add(new Option('Anlagentisch: ' + s.titel + (s.datum ? ' (' + deDatum(s.datum) + ')' : '') + (s.art === 'anlage' ? ' – Anlage' : ''), s.datei));
  sel.add(new Option('⤵ der Ebene „Unwichtig“ (weggelegt, nicht gelöscht)', TEPPICH));
  sel.value = unterTeppich(d) ? TEPPICH : d.art === 'anlage' ? d.parent : 'haupt';
}

/** Lage aller Flächen: Leser (Stufe), Schreibblock, Umschalter, Kiste */
function ordneFlaechen() {
  const leser = $('leser'), ms = $('mitschrift');
  const g = geteilt();
  leser.classList.remove('stufe-1', 'stufe-2', 'stufe-3', 'geteilt', 'nur-schreiben');
  ms.classList.toggle('geteilt', g);
  $('umschalter').hidden = !g;
  for (const b of $('umschalter').children) b.classList.toggle('an', b.dataset.a === ansicht);
  if (g) {
    const r = lesAnteil(), W = innerWidth;
    leser.classList.add('geteilt'); if (r <= 0) leser.classList.add('nur-schreiben');
    leser.style.width = Math.round(r * W) + 'px';
    ms.style.left = Math.round(r * W) + 'px'; ms.style.width = Math.round((1 - r) * W) + 'px';
    ms.classList.toggle('versteckt', r >= 1);
    const t = $('trenner-linie'); t.hidden = r <= 0 || r >= 1; t.style.left = Math.round(r * W) - 4 + 'px';
  } else {
    leser.style.width = ''; ms.style.left = ''; ms.style.width = ''; ms.classList.remove('versteckt'); $('trenner-linie').hidden = true;
    if (offen()) leser.classList.add('stufe-' + L.stufe);
  }
  zeigeBlock();
  $('geraete').hidden = !akte || aktiverTisch !== 'haupt' || offen() || !ms.hidden;
  if (!ms.hidden) zeichneMsKnoepfe();
  if (offen()) zeigeLeser(); else { leerLeser(); baueKiste(); }
}
function leerLeser() {
  L.beobachter?.disconnect(); L.beobachter = null; L.ansichten = [];
  $('einzel').innerHTML = ''; $('rolle').innerHTML = '';
}
const einzelModus = () => L.stufe === 1 && !geteilt();
function zeigeLeser() {
  leerLeser();
  const einzel = einzelModus();
  $('leser-mitte').hidden = !einzel; $('rolle').hidden = einzel;
  baueKiste();
  if (einzel) zeigeEinzel();
  else baueRolle();
  requestAnimationFrame(zeigeSchnell);
}

// --- Stufe 1: eine Seite, Pfeile links und rechts, Kiste daneben ---
let einzelAuftrag = 0;
async function zeigeEinzel() {
  const auftrag = ++einzelAuftrag;
  const e = eintrag(); if (!e) return;
  const mitte = $('leser-mitte');
  const kiste = 196 + 30;
  const verfH = mitte.clientHeight - 16, verfB = mitte.clientWidth - 200 - kiste;
  let verh = 1.414;
  if (e.art === 'pdf') {
    const seite = await (await ladePdf(e.datei)).getPage(e.seite);
    const v1 = seite.getViewport({ scale: 1 }); verh = v1.height / v1.width;
    verhaeltnisse.set(e.datei + '|' + e.seite, verh);
  }
  if (auftrag !== einzelAuftrag) return;
  const breite = Math.max(200, Math.min(verfB, verfH / verh));
  const v = neueAnsicht(e, L.i, breite);
  const box = $('einzel'); box.innerHTML = ''; box.append(v.el);
  L.ansichten = [v];
  if (e.art === 'pdf') v.el.title = 'Anklicken zum Zuklappen';
  if (e.art === 'pdf' && leserDok) {
    const reihe = lesezeichenReihe(leserDok, dz(leserDok.datei), breite * verh, true); reihe.id = 'lz-gross'; v.el.append(reihe);
  }
  await zeichneAnsicht(v);
  $('zurueck').disabled = L.i <= 0; $('vor').disabled = L.i >= L.folge.length - 1;
  aktualisiereStand();
  setzeKisteLage();
}
function blaettere(schritt) {
  const n = L.i + schritt; if (n < 0 || n >= L.folge.length) return;
  geheZuIndex(n);
}

// --- Stufe 2/3 und nebeneinander: alle Seiten untereinander, durchgehend scrollen ---
function baueRolle() {
  const rolle = $('rolle'); rolle.innerHTML = '';
  // ganz groß und nebeneinander (wenn breit genug): rechts Platz für die Kiste lassen
  const platz = (L.stufe === 3 && !geteilt()) || (geteilt() && rolle.clientWidth > 700);
  rolle.classList.toggle('platz', platz);
  const breite = Math.max(240, rolle.clientWidth - (platz ? 250 : 70));
  L.ansichten = L.folge.map((e, i) => neueAnsicht(e, i, breite));
  for (const v of L.ansichten) rolle.append(v.el);
  L.beobachter = new IntersectionObserver((eintraege) => {
    for (const x of eintraege) {
      const v = x.target._ansicht;
      if (x.isIntersecting) zeichneAnsicht(v); else if (Math.abs(v.i - L.i) > 6) leereAnsicht(v);
    }
  }, { root: rolle, rootMargin: '1200px 0px' });
  for (const v of L.ansichten) L.beobachter.observe(v.el);
  requestAnimationFrame(() => { springeInRolle(L.i); aktualisiereStand(); setzeKisteLage(); });
}
function springeInRolle(i, anteilY = 0) {
  const v = L.ansichten[i]; if (!v) return;
  const rolle = $('rolle');
  rolle.scrollTop = v.el.offsetTop - 14 + Math.max(0, anteilY * v.el.offsetHeight - rolle.clientHeight / 3);
}
$('rolle').addEventListener('scroll', () => {
  const rolle = $('rolle'); const mitte = rolle.scrollTop + rolle.clientHeight / 3;
  let i = L.i;
  for (const v of L.ansichten) { if (v.el.offsetTop <= mitte) i = v.i; else break; }
  if (i !== L.i) { L.i = i; aktualisiereStand(); }
}, { passive: true });


// --- Schnellblättern („Turbo“): Schieber rechts, ziehen = sofort zu jeder Seite, z. B. von Seite 1 nach Seite 300 ---
let schnellZieht = false;
const schnellLabel = (i) => { const e = L.folge[i]; if (!e) return ''; if (L.quelle?.art === 'exzerpt') return String(i + 1); return e.art === 'pdf' ? String(e.seite) : '✎'; };
function zeigeSchnell() {
  const s = $('schnell');
  s.hidden = !offen() || L.folge.length < 4;
  if (!s.hidden) setzeSchnellGriff();
}
function setzeSchnellGriff(i = L.i) {
  const s = $('schnell'), g = $('schnell-griff'); if (s.hidden) return;
  const n = L.folge.length, H = s.clientHeight - g.offsetHeight;
  g.style.top = (n > 1 ? i / (n - 1) : 0) * H + 'px';
  g.textContent = 'S. ' + schnellLabel(i);
}
$('schnell').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const s = $('schnell'), g = $('schnell-griff'), blase = $('schnell-blase');
  s.setPointerCapture(e.pointerId); schnellZieht = true; s.classList.add('zieht');
  let ziel = L.i, rahmen = 0;
  const lage = (m) => {
    const r = s.getBoundingClientRect(), n = L.folge.length;
    const f = Math.max(0, Math.min(1, (m.clientY - r.top - g.offsetHeight / 2) / (r.height - g.offsetHeight)));
    ziel = Math.round(f * (n - 1));
    setzeSchnellGriff(ziel);
    const en = L.folge[ziel], bl = en?.art === 'pdf' ? blattLabels(en.datei) : null;
    const gesamt = L.quelle?.art === 'exzerpt' ? n : L.folge.filter((x) => x.art === 'pdf').length;
    blase.textContent = en?.art === 'pdf' ? `${L.quelle?.art === 'exzerpt' ? 'Auszug' : 'Seite'} ${schnellLabel(ziel)} von ${gesamt}${bl ? ' · Bl. ' + bl[en.seite - 1] : ''}` : 'eingelegtes Blatt';
    blase.hidden = false; blase.style.top = parseFloat(g.style.top) + g.offsetHeight / 2 - 16 + 'px';
    if (!einzelModus()) { // durchgehend: sofort mitlaufen
      cancelAnimationFrame(rahmen);
      rahmen = requestAnimationFrame(() => { springeInRolle(ziel); if (L.i !== ziel) { L.i = ziel; aktualisiereStand(); } });
    }
  };
  lage(e);
  const los = () => {
    s.removeEventListener('pointermove', lage); s.removeEventListener('pointerup', los); s.removeEventListener('pointercancel', los);
    schnellZieht = false; s.classList.remove('zieht'); blase.hidden = true;
    if (einzelModus()) geheZuIndex(ziel); else { springeInRolle(ziel); L.i = ziel; aktualisiereStand(); }
  };
  s.addEventListener('pointermove', lage); s.addEventListener('pointerup', los); s.addEventListener('pointercancel', los);
});

// --- eine Seite (PDF-Seite oder Einlegeblatt) als Ansicht mit Ebene für Markierungen, Haftnotizen, Treffer ---
function neueAnsicht(e, i, breite) {
  const el = document.createElement('div');
  const v = { e, i, el, breite, canvas: null, ebene: null, pdfSeite: null, scale: 1, fertig: false, laeuft: false, lupeQuelle: null };
  el._ansicht = v; el.dataset.i = i;
  el.style.width = breite + 'px';
  if (e.art === 'einlage') {
    const ein = einlagen().find((x) => x.id === e.id);
    el.className = 'lseite einlage-seite';
    el.style.height = breite * VERHAELTNIS + 'px';
    el.innerHTML = `<div class="einlage-band">Von mir eingelegt – nicht Teil der Akte, wird nicht mitgezählt</div>${ein?.kopf ? notizKopfHtml(ein, false) : ''}<div class="einlage-text" contenteditable="true" spellcheck="true"></div>`;
    const t = el.querySelector('.einlage-text');
    t.style.fontSize = Math.max(11, breite / 46) + 'px';
    const kopf = el.querySelector('.ein-kopf'); if (kopf) kopf.style.fontSize = Math.max(11, breite / 46) + 'px';
    t.innerHTML = ein?.html ?? '';
    bilderAuffrischen(t);
    t.addEventListener('input', () => { if (!ein) return; ein.html = t.innerHTML; if (!ein.kopf) ein.titel = textAusHtml(t.innerHTML).split('\n')[0].slice(0, 60) || 'Einlegeblatt'; speichern(); });
    t.addEventListener('click', (x) => {
      x.stopPropagation();
      const zm = x.target.closest?.('.zeitmarke'); if (zm) { x.preventDefault(); springeInAufnahme(zm.dataset.datei, Number(zm.dataset.t)); }
    });
    v.fertig = true;
    return v;
  }
  el.className = 'lseite';
  el.style.height = breite * (verhaeltnisse.get(e.datei + '|' + e.seite) ?? 1.414) + 'px';
  v.canvas = document.createElement('canvas'); el.append(v.canvas);
  v.ebene = document.createElement('div'); v.ebene.className = 'ebene'; el.append(v.ebene);
  const kopf = document.createElement('div'); kopf.className = 'seitenkopf'; el.append(kopf); v.kopf = kopf;
  zeichneKopf(v);
  bindeEbene(v);
  return v;
}
function zeichneKopf(v) {
  if (!v.kopf) return;
  const bl = blattLabels(v.e.datei);
  let h = '';
  if (v.e.exzerpt) h += `<div class="stempel">${esc(stempelText(v.e.datei, v.e.seite))}</div>`;
  if (bl) h += `<div class="blattstempel" title="Blattzahl (Paginierung)">Bl. ${esc(bl[v.e.seite - 1] ?? '')}</div>`;
  if (!einzelModus()) {
    const lz = (dz(v.e.datei).lesezeichen ?? []).find((l) => l.seite === v.e.seite);
    if (lz) h += `<div class="lz-fahne" style="background:${lz.farbe}">S. ${v.e.seite}</div>`;
  }
  v.kopf.innerHTML = h;
}
async function zeichneAnsicht(v) {
  if (v.fertig || v.laeuft || v.e.art !== 'pdf') return;
  v.laeuft = true;
  try {
    const seite = await (await ladePdf(v.e.datei)).getPage(v.e.seite);
    const v1 = seite.getViewport({ scale: 1 });
    verhaeltnisse.set(v.e.datei + '|' + v.e.seite, v1.height / v1.width);
    v.scale = v.breite / v1.width;
    const h = v1.height * v.scale; v.el.style.height = h + 'px';
    const vp = seite.getViewport({ scale: v.scale * devicePixelRatio });
    const puffer = document.createElement('canvas'); puffer.width = Math.round(vp.width); puffer.height = Math.round(vp.height);
    await seite.render({ canvasContext: puffer.getContext('2d'), viewport: vp }).promise;
    v.canvas.width = puffer.width; v.canvas.height = puffer.height; v.canvas.getContext('2d').drawImage(puffer, 0, 0);
    v.canvas.style.width = v.breite + 'px'; v.canvas.style.height = h + 'px';
    v.pdfSeite = seite; v.fertig = true; v.lupeQuelle = null;
    zeichneEbene(v);
  } catch (e) { console.warn(e); }
  v.laeuft = false;
}
function leereAnsicht(v) {
  if (!v.fertig || v.e.art !== 'pdf') return;
  v.canvas.width = 0; v.canvas.height = 0; v.fertig = false; v.lupeQuelle = null;
}
function aktualisiereAnsichten(datei, seite) {
  for (const v of L.ansichten) if (v.e.art === 'pdf' && v.e.datei === datei && (seite == null || v.e.seite === seite)) { zeichneEbene(v); zeichneKopf(v); }
}

// ---------- Markierungen, Haftnotizen, Treffer der Textsuche ----------
const prozent = (v) => (v * 100).toFixed(3) + '%';
function zeichneEbene(v) {
  const ebene = v.ebene; if (!ebene) return;
  ebene.innerHTML = '';
  const s = dz(v.e.datei), seite = v.e.seite;
  for (const m of (s.markierungen ?? []).filter((m) => m.seite === seite)) {
    const el = document.createElement('div'); el.className = 'markierung';
    Object.assign(el.style, { left: prozent(m.x), top: prozent(m.y), width: prozent(m.w), height: prozent(m.h), background: m.farbe });
    el.title = 'Markierung – anklicken zum Entfernen';
    el.onclick = (e) => { if (modus) return; e.stopPropagation(); zeigePop(el, null, () => {
      s.markierungen = s.markierungen.filter((x) => x !== m); speichern(); zeichneEbene(v); v.lupeQuelle = null;
    }); };
    ebene.append(el);
  }
  for (const t of L.treffer.filter((t) => t.i === v.i)) {
    for (const r of t.rects) {
      const el = document.createElement('div'); el.className = 'treffer' + (L.treffer[L.trefferPos] === t ? ' aktuell' : '');
      Object.assign(el.style, { left: prozent(r.x), top: prozent(r.y), width: prozent(r.w), height: prozent(r.h) });
      ebene.append(el);
    }
  }
  for (const n of (s.notizen ?? []).filter((n) => n.seite === seite)) ebene.append(baueHaftnotiz(n, v));
}

// ---------- Haftnotiz: klebt durchscheinend auf dem Blatt, lässt sich verschieben; über den Rand geschoben = beschriftetes Lesezeichen ----------
const HAFT_BREITE = 0.24;
const haftHinterGrund = (f) => `color-mix(in srgb, ${f ?? FARBEN[2]} 42%, #fffdf2)`;
const haftKurz = (n) => (n.text ?? '').trim().split('\n')[0].slice(0, 40) || 'Haftnotiz';
function baueHaftnotiz(n, v) {
  const el = document.createElement('div');
  const farbe = n.farbe ?? FARBEN[2];
  if (n.rand) { // am Rand: Lesezeichen mit Beschriftung
    el.className = 'haft-rand ' + n.rand; el.style.top = prozent(Math.min(0.96, Math.max(0, n.y))); el.style.background = farbe;
    el.textContent = haftKurz(n);
    el.title = 'Beschriftetes Lesezeichen (Haftnotiz am Rand) – anklicken: lesen und ändern; zurück auf das Blatt ziehen: wieder Haftnotiz';
    haftZiehen(el, el, n, v, () => { zeigePop(el, n, () => loescheHaftnotiz(n, v), v.e.datei); });
    return el;
  }
  el.className = 'haft';
  Object.assign(el.style, { left: prozent(n.x), top: prozent(n.y), width: prozent(n.w ?? HAFT_BREITE), background: haftHinterGrund(farbe),
    borderTopColor: farbe, fontSize: Math.max(10, v.breite * 0.0165) + 'px' });
  el.innerHTML = `<div class="haft-band" title="Haftnotiz – hier anfassen und ziehen; über den Rand des Blattes ziehen = beschriftetes Lesezeichen"><button type="button" class="haft-weg" title="Haftnotiz löschen">✕</button></div><div class="haft-text" contenteditable="plaintext-only" spellcheck="true"></div>`;
  const text = el.querySelector('.haft-text'); text.textContent = n.text ?? '';
  text.addEventListener('input', () => { n.text = text.innerText.replace(/\n$/, ''); speichern(); });
  text.addEventListener('pointerdown', (e) => e.stopPropagation());
  text.addEventListener('click', (e) => e.stopPropagation());
  text.addEventListener('blur', () => { if (!n.text?.trim()) loescheHaftnotiz(n, v); });
  const weg = el.querySelector('.haft-weg');
  weg.onpointerdown = (e) => e.stopPropagation();
  weg.onclick = (e) => {
    e.stopPropagation();
    if (!n.text?.trim() || weg.classList.contains('sicher')) { loescheHaftnotiz(n, v); return; }
    weg.classList.add('sicher'); weg.textContent = 'löschen?'; setTimeout(() => { weg.classList.remove('sicher'); weg.textContent = '✕'; }, 2500);
  };
  el.addEventListener('click', (e) => e.stopPropagation());
  haftZiehen(el, el.querySelector('.haft-band'), n, v, () => text.focus());
  return el;
}
function loescheHaftnotiz(n, v) {
  const s = dz(v.e.datei); s.notizen = (s.notizen ?? []).filter((x) => x !== n);
  speichern(); zeichneEbene(v); aktualisiereStand();
}
/** Haftnotiz verschieben; losgelassen außerhalb des Blattes (Mitte über den Rand) = am Rand als Lesezeichen */
function haftZiehen(el, griff, n, v, beiKlick) {
  griff.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const r = v.el.getBoundingClientRect(), b = el.getBoundingClientRect();
    const w = n.w ?? HAFT_BREITE;
    const ab = { x: (e.clientX - b.left) / r.width, y: (e.clientY - b.top) / r.height };
    let gezogen = false, x = n.x, y = n.y;
    griff.setPointerCapture(e.pointerId);
    const bew = (m) => {
      if (!gezogen && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return;
      if (!gezogen) { gezogen = true; if (n.rand) { el.className = 'haft zieht'; Object.assign(el.style, { width: prozent(w), background: haftHinterGrund(n.farbe), fontSize: Math.max(10, v.breite * 0.0165) + 'px' }); el.textContent = haftKurz(n); } el.classList.add('zieht'); }
      x = (m.clientX - r.left) / r.width - (n.rand ? w / 2 : ab.x); y = (m.clientY - r.top) / r.height - (n.rand ? 0.01 : ab.y);
      x = Math.max(-0.45, Math.min(1.2, x)); y = Math.max(0, Math.min(0.97, y));
      el.style.left = prozent(x); el.style.top = prozent(y); el.style.right = 'auto';
      el.classList.toggle('am-rand', x + w / 2 > 1 || x + w / 2 < 0);
    };
    const los = () => {
      griff.removeEventListener('pointermove', bew); griff.removeEventListener('pointerup', los); griff.removeEventListener('pointercancel', los);
      if (!gezogen) { beiKlick?.(); return; }
      const mitte = x + w / 2;
      if (mitte > 1) { n.rand = 'rechts'; n.y = y; } else if (mitte < 0) { n.rand = 'links'; n.y = y; }
      else { delete n.rand; n.x = Math.max(0, Math.min(1 - w, x)); n.y = y; }
      speichern(); zeichneEbene(v); aktualisiereStand();
      if (n.rand) zeigeMeldung('Die Haftnotiz ist jetzt ein beschriftetes Lesezeichen am Rand. Zurück auf das Blatt ziehen = wieder Haftnotiz.');
    };
    griff.addEventListener('pointermove', bew); griff.addEventListener('pointerup', los); griff.addEventListener('pointercancel', los);
  });
}
function lageAufSeite(e, v) {
  const r = v.el.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, r };
}
function bindeEbene(v) {
  const ebene = v.ebene;
  ebene.addEventListener('pointerdown', (e) => { // Textmarker: mit gedrückter Maustaste über die Zeile ziehen
    if (modus !== 'mark' || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const start = lageAufSeite(e, v);
    const vs = document.createElement('div'); vs.className = 'markierung neu'; vs.style.background = markFarbe;
    ebene.append(vs);
    let ende = start;
    const rechteck = () => {
      const zeile = 15 / start.r.height;
      let x = Math.min(start.x, ende.x), w = Math.abs(ende.x - start.x);
      let y = Math.min(start.y, ende.y), h = Math.abs(ende.y - start.y);
      if (h < zeile) { y = (start.y + ende.y) / 2 - zeile / 2; h = zeile; }
      return { x: Math.max(0, x), y: Math.max(0, y), w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
    };
    const zeig = () => { const q = rechteck(); Object.assign(vs.style, { left: prozent(q.x), top: prozent(q.y), width: prozent(q.w), height: prozent(q.h) }); };
    zeig();
    ebene.setPointerCapture(e.pointerId);
    const bewegen = (m) => { ende = lageAufSeite(m, v); zeig(); };
    const los = () => {
      ebene.removeEventListener('pointermove', bewegen); ebene.removeEventListener('pointerup', los);
      vs.remove();
      const q = rechteck();
      if (q.w * start.r.width < 6) return;
      (dz(v.e.datei).markierungen ??= []).push({ seite: v.e.seite, ...q, farbe: markFarbe });
      speichern(); zeichneEbene(v); v.lupeQuelle = null;
    };
    ebene.addEventListener('pointermove', bewegen); ebene.addEventListener('pointerup', los);
  });
  ebene.addEventListener('click', (e) => { // Haftnotiz: auf die Stelle klicken
    if (modus !== 'notiz') return;
    e.stopPropagation();
    const p = lageAufSeite(e, v);
    const n = { seite: v.e.seite, x: Math.max(0, Math.min(1 - HAFT_BREITE, p.x)), y: Math.max(0, Math.min(0.9, p.y)), text: '', farbe: haftFarbe, w: HAFT_BREITE };
    (dz(v.e.datei).notizen ??= []).push(n);
    setzeModus(null); zeichneEbene(v);
    setTimeout(() => [...ebene.querySelectorAll('.haft-text')].pop()?.focus(), 30);
  });
  v.el.addEventListener('pointermove', (e) => zeichneLupe(e, v));
  v.el.addEventListener('pointerleave', () => { $('lupe').hidden = true; });
  v.el.addEventListener('wheel', (e) => { // bei eingeschalteter Lupe: Mausrad ändert die Stärke
    if (modus !== 'lupe') return;
    e.preventDefault(); e.stopPropagation();
    const neu = Math.round(Math.min(4, Math.max(1.2, lupeZoom + (e.deltaY < 0 ? 0.2 : -0.2))) * 10) / 10;
    if (neu === lupeZoom) return;
    lupeZoom = neu; localStorage.setItem('lupeZoom', String(lupeZoom));
    for (const a of L.ansichten) a.lupeQuelle = null;
    if (lupeLetzte) zeichneLupe(lupeLetzte, v);
  }, { passive: false });
  v.el.addEventListener('click', (e) => { // Stufe 1: Klick auf die Seite klappt zu
    if (!einzelModus() || e.target.closest('.lz, .markierung, .haft, .haft-rand')) return;
    if (popZiel) { schliessePop(); return; }
    if (modus) return;
    zuklappen();
  });
}
let popZiel = null;
function zeigePop(anker, notiz, beimLoeschen, datei) {
  const pop = $('pop');
  pop.classList.toggle('nur-loeschen', !notiz);
  $('pop-loeschen').textContent = notiz ? 'Haftnotiz löschen' : 'Markierung entfernen';
  pop.hidden = false;
  const r = anker.getBoundingClientRect();
  const breite = pop.offsetWidth, hoehe = pop.offsetHeight;
  pop.style.left = Math.min(innerWidth - breite - 10, Math.max(10, r.right + 10)) + 'px';
  pop.style.top = Math.min(innerHeight - hoehe - 10, Math.max(70, r.top - 10)) + 'px';
  popZiel = { notiz, beimLoeschen, datei };
  if (notiz) { $('pop-text').value = notiz.text; $('pop-text').focus(); }
}
function oeffneNotiz(n, el, v) {
  zeigePop(el, n, () => { const s = dz(v.e.datei); s.notizen = (s.notizen ?? []).filter((x) => x !== n); speichern(); zeichneEbene(v); }, v.e.datei);
}
function schliessePop() {
  if (!popZiel) return;
  const { notiz, datei } = popZiel; popZiel = null; $('pop').hidden = true;
  if (notiz && !notiz.text.trim() && datei) { const s = dz(datei); s.notizen = (s.notizen ?? []).filter((x) => x !== notiz); speichern(); }
  if (datei) aktualisiereAnsichten(datei);
}
$('pop-text').addEventListener('input', (e) => { if (popZiel?.notiz) { popZiel.notiz.text = e.target.value; speichern(); } });
$('pop-fertig').onclick = schliessePop;
$('pop-loeschen').onclick = () => { const z2 = popZiel; popZiel = null; $('pop').hidden = true; z2?.beimLoeschen(); };

// ---------- Lupe ----------
let lupeAuftrag = 0;
async function bereiteLupe(v) {
  const auftrag = ++lupeAuftrag;
  const seite = v.pdfSeite; if (!seite) return;
  const vp = seite.getViewport({ scale: v.scale * lupeZoom * devicePixelRatio });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  await seite.render({ canvasContext: ctx, viewport: vp }).promise;
  if (auftrag !== lupeAuftrag) return;
  ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = .55;
  for (const m of (dz(v.e.datei).markierungen ?? []).filter((m) => m.seite === v.e.seite)) {
    ctx.fillStyle = m.farbe; ctx.fillRect(m.x * c.width, m.y * c.height, m.w * c.width, m.h * c.height);
  }
  v.lupeQuelle = c;
}
async function zeichneLupe(e, v) {
  lupeLetzte = e;
  const lupe = $('lupe');
  if (modus !== 'lupe' || v.e.art !== 'pdf' || !v.fertig) { lupe.hidden = true; return; }
  if (!v.lupeQuelle) { await bereiteLupe(v); if (!v.lupeQuelle) return; }
  const p = lageAufSeite(e, v);
  if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) { lupe.hidden = true; return; }
  lupe.hidden = false;
  // Blättern mit der Lupe: am unteren Rand kurz verweilen → nächste Seite (erst wieder, nachdem die Lupe den Rand verlassen hat)
  let randText = '';
  if (einzelModus() && L.i < L.folge.length - 1) {
    if (p.y < 0.9) lupeRandSperre = false;
    if (p.y > 0.955 && !lupeRandSperre) {
      randText = 'weiter zur nächsten Seite …';
      lupeRandTimer ??= setTimeout(() => { lupeRandTimer = null; lupeRandSperre = true; lupe.hidden = true; blaettere(1); }, 700);
    } else { clearTimeout(lupeRandTimer); lupeRandTimer = null; }
  }
  const W = lupe.clientWidth, H = lupe.clientHeight, d = devicePixelRatio;
  const bild = $('lupe-bild');
  if (bild.width !== W * d) { bild.width = W * d; bild.height = H * d; }
  const ctx = bild.getContext('2d');
  const q = v.lupeQuelle;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, bild.width, bild.height);
  ctx.drawImage(q, p.x * q.width - bild.width / 2, p.y * q.height - bild.height / 2, bild.width, bild.height, 0, 0, bild.width, bild.height);
  lupe.style.left = e.clientX - W / 2 + 'px'; lupe.style.top = e.clientY - H / 2 + 'px';
  $('lupe-stufe').textContent = randText || lupeZoom.toFixed(1).replace('.', ',') + '-fach · Mausrad: stärker/schwächer · unten am Rand verweilen: blättern';
  $('lupe-stufe').classList.toggle('rand', !!randText);
}
let lupeRandTimer = null, lupeRandSperre = false;
function setzeModus(m) {
  modus = modus === m ? null : m;
  const leser = $('leser');
  leser.classList.remove('modus-lupe', 'modus-mark', 'modus-notiz');
  if (modus) leser.classList.add('modus-' + modus);
  if (modus !== 'lupe') { $('lupe').hidden = true; clearTimeout(lupeRandTimer); lupeRandTimer = null; }
  $('lupe-aus').hidden = modus !== 'lupe';
  aktualisiereKiste();
}
$('lupe-aus').onclick = () => setzeModus(null);

// ---------- Stand anzeigen (Fuß, Kiste, Lesezeichen) ----------
function aktualisiereStand() {
  const e = eintrag(); if (!e) return;
  const pdfSeiten = L.folge.filter((x) => x.art === 'pdf');
  if (L.quelle.art === 'exzerpt') {
    $('fuss-seite').innerHTML = `Auszug <input id="seitennr" type="number" min="1" value="${L.i + 1}"> von ${L.folge.length}`;
  } else if (e.art === 'einlage') {
    $('fuss-seite').innerHTML = 'Eingelegtes Blatt – wird nicht mitgezählt';
  } else {
    $('fuss-seite').innerHTML = `Seite <input id="seitennr" type="number" min="1" value="${e.seite}"> von ${pdfSeiten.length}`;
  }
  const si = $('seitennr');
  if (si) si.onchange = (x) => { const n = parseInt(x.target.value, 10) || 1; if (L.quelle.art === 'exzerpt') geheZuIndex(n - 1); else geheZuSeite(n); };
  const bl = e.art === 'pdf' ? blattLabels(e.datei) : null;
  $('fuss-blatt').textContent = bl ? `· Blatt ${bl[e.seite - 1]}` : '';
  if (L.quelle.art === 'exzerpt' && e.art === 'pdf') $('fuss-blatt').textContent = '· ' + stempelText(e.datei, e.seite);
  if (einzelModus() && leserDok) {
    const alt = $('lz-gross');
    if (alt) { const neu = lesezeichenReihe(leserDok, dz(leserDok.datei), parseFloat(L.ansichten[0]?.el.style.height) || 800, true); neu.id = 'lz-gross'; alt.replaceWith(neu); }
  }
  if (!schnellZieht) setzeSchnellGriff();
  aktualisiereKiste();
}
function geheZuIndex(i, anteilY = 0) {
  if (i < 0 || i >= L.folge.length) return;
  L.i = i; schliessePop();
  if (einzelModus()) zeigeEinzel(); else { springeInRolle(i, anteilY); aktualisiereStand(); }
}
function geheZuSeite(seite, anteilY = 0) {
  const i = L.folge.findIndex((e) => e.art === 'pdf' && e.seite === seite);
  if (i >= 0) geheZuIndex(i, anteilY);
}
function setzeStufe(n) {
  if (geteilt()) { ansicht = 'lesen'; speichereAnsicht(); }
  L.stufe = n; schliesseKistePop(); if (modus === 'lupe') setzeModus(null);
  ordneFlaechen();
}
function zuklappen() {
  if (!offen()) return;
  schliessePop(); schliesseKistePop(); if (modus) setzeModus(null);
  if (leserDok && aktuelleSeite()) dz(leserDok.datei).seite = aktuelleSeite(); // zuletzt gelesene Seite bleibt oben
  leserDok = null; L.quelle = null; $('leser').hidden = true;
  speichern(); ordneFlaechen(); zeichneReiter(); zeichneTisch();
}
async function aendereZuordnung(ziel) {
  const d = leserDok;
  leserDok = null; $('leser').hidden = true; ordneFlaechen();
  await verlegeBlatt(d.datei, ziel);
}

// ---------- Lesezeichen ----------
function setzeLesezeichen(farbe) {
  const e = eintrag(); if (e?.art !== 'pdf') return;
  const s = dz(e.datei);
  s.lesezeichen = (s.lesezeichen ?? []).filter((l) => l.seite !== e.seite);
  s.lesezeichen.push({ seite: e.seite, farbe });
  speichern(); aktualisiereAnsichten(e.datei, e.seite); aktualisiereStand();
}
function entferneLesezeichen() {
  const e = eintrag(); if (e?.art !== 'pdf') return;
  const s = dz(e.datei);
  s.lesezeichen = (s.lesezeichen ?? []).filter((l) => l.seite !== e.seite);
  speichern(); aktualisiereAnsichten(e.datei, e.seite); aktualisiereStand();
}

// ---------- Exzerpt ----------
function legeInsExzerpt(datei, seiten) {
  let neu = 0;
  for (const seite of seiten) {
    if (exzerpt().some((x) => x.datei === datei && x.seite === seite)) continue;
    exzerpt().push({ id: neueId(), datei, seite, zeit: new Date().toISOString() }); neu++;
  }
  speichern(); zeichneReiter();
  const t = dokument(datei)?.titel ?? '';
  zeigeMeldung(neu ? (seiten.length === 1 ? `Seite ${seiten[0]} aus „${t}“ liegt jetzt im Exzerpt.` : `${neu} Seiten aus „${t}“ liegen jetzt im Exzerpt.`) : 'Diese Seite liegt schon im Exzerpt.');
  aktualisiereKiste();
}
function nimmAusExzerpt(id) {
  z().exzerpt = exzerpt().filter((x) => x.id !== id);
  speichern(); zeichneReiter();
  if (offen() && L.quelle?.art === 'exzerpt') { L.folge = folgeFuer(L.quelle); if (!L.folge.length) { zuklappen(); return; } L.i = Math.min(L.i, L.folge.length - 1); zeigeLeser(); }
  else zeichneTisch();
}

// ---------- Einlegeblätter (eigene Blätter, z. B. aus einer Notiz) ----------
function neuesEinlegeblatt(html, wohin) {
  const e = { id: neueId(), titel: textAusHtml(html).split('\n')[0].slice(0, 60) || 'Einlegeblatt', html: html || '<p><br></p>', erstellt: new Date().toISOString() };
  if (wohin) e.in = wohin;
  einlagen().push(e); speichern();
  return e;
}
function legeEinHier(e) {
  const cur = eintrag(); if (!cur || L.quelle?.art !== 'dok') return;
  let nach;
  if (cur.art === 'pdf') nach = cur.seite;
  else { const alt = einlagen().find((x) => x.id === cur.id); nach = alt?.in?.nach ?? 0; }
  e.in = { datei: L.quelle.datei, nach }; delete e.x; delete e.y; delete e.teppich;
  z().einlagen = [...einlagen().filter((x) => x !== e), e]; // ans Ende der Einlagen hinter dieser Seite
  speichern();
  L.folge = folgeFuer(L.quelle);
  L.i = Math.max(0, L.folge.findIndex((x) => x.art === 'einlage' && x.id === e.id));
  zeigeLeser();
  setTimeout(() => L.ansichten.find((v) => v.e.id === e.id)?.el.querySelector('.einlage-text')?.focus(), 400);
}
function nimmEinlageHeraus(e, inDenMuell) {
  delete e.in; delete e.x; delete e.y; if (inDenMuell) e.teppich = true;
  speichern();
  if (L.quelle?.art === 'einlage') { zuklappen(); return; }
  L.folge = folgeFuer(L.quelle); L.i = Math.min(L.i, L.folge.length - 1); zeigeLeser();
  zeigeMeldung(inDenMuell ? 'Das Blatt liegt jetzt unter „Unwichtig“.' : 'Das Blatt liegt jetzt auf dem Arbeitstisch.');
}

// ---------- Werkzeugkiste ----------
let kisteEbene = 'tisch';
function bestimmeEbene() {
  if (!offen()) return 'tisch';
  if (geteilt()) return 'split';
  return 'e' + L.stufe;
}
function kw(id, sym, text, titel, extra = '') {
  return `<button type="button" class="kw ${extra}" id="${id}" title="${esc(titel)}">${ikon(sym)}<span>${text}</span></button>`;
}
function baueKiste() {
  const kiste = $('kiste'), inhalt = $('kiste-inhalt');
  kisteEbene = bestimmeEbene();
  const e = kisteEbene;
  kiste.className = 'kiste ebene-' + e + (e === 'e2' || e === 'e3' || e === 'split' ? ' kompakt' : '') + (einstellungen.kiste === 'schlicht' ? ' schlicht' : '');
  kiste.hidden = !akte || (e === 'tisch' && !$('mitschrift').hidden) || (e === 'split' && lesAnteil() <= 0);
  if (e === 'tisch') $('kiste-fuss').hidden = true;
  if (e !== 'tisch' && wegModus) beendeWegModus();
  let h = '';
  if (e === 'tisch') {
    h += `<div class="kw-reihe">${kw('kleiner', 'minus', 'Kleiner', 'Alle Blätter auf dem Tisch kleiner')}${kw('groesser', 'plus', 'Größer', 'Alle Blätter auf dem Tisch größer')}</div>`;
    h += kw('ordnen', 'ordnen', 'Ordnen', 'Die Blätter wieder ordentlich nebeneinander legen');
    if (aktiverTisch === EXZERPT) h += kw('k-buch', 'buch', 'Exzerpt als Buch', 'Alle Exzerpt-Seiten mit Stempel zu einer PDF-Datei zusammenfügen');
    else if (aktiverTisch !== TEPPICH) h += kw('k-buch', 'buch', 'Akte als Buch', 'Die ganze Akte wieder zu einer PDF-Datei zusammenfügen – mit allem, was Sie bearbeitet haben');
    if (aktiverTisch !== TEPPICH && aktiverTisch !== EXZERPT) h += kw('k-unwichtig', 'unwichtig', 'Unwichtig', 'Ganze Dokumente, die Sie nicht brauchen, zur Seite legen – auf die Ebene „Unwichtig“. Nichts wird gelöscht.', wegModus ? 'an' : '');
    if (!OHNE_RAMICRO) h += kw('mitnehmen', 'koffer', 'Mitnehmen', 'Diese Akte fest auf alle Rechner holen (z. B. Laptop für den Gerichtstermin)', 'mitnehmen');
    h += kw('k-claude', 'claude', 'Aufgaben', (OHNE_RAMICRO ? 'Claude' : 'Dem Juristen-Team') + ' eine Aufgabe geben (schreiben oder diktieren), z. B. „Erstelle eine relationstechnische Synapse“. Rückfragen kommen aufs Handy.');
  } else {
    const ex = L.quelle?.art === 'exzerpt', dok = L.quelle?.art === 'dok';
    const einl = eintrag()?.art === 'einlage';
    // Stufe 1: Lupe oben; Vollbild (Stufe 2/3, nebeneinander): ohne Lupe, „Gehe zu“ oben (Hans 13.12.2026)
    if (e === 'e1') h += kw('m-lupe', 'lupe', 'Lupe', 'Lupe an/aus – mit der Maus über den Text fahren. Mausrad: stärker/schwächer. Unten am Rand kurz verweilen: nächste Seite.', 'modus');
    h += kw('k-gehe', 'gehe', 'Gehe zu …', 'Springen zu Seite, Blatt, Haftnotiz, Lesezeichen oder Text');
    h += kw('m-mark', 'mark', 'Markieren', 'Textmarker an/aus – mit gedrückter Maustaste über die Zeile ziehen', 'modus');
    h += `<span id="mark-farben" class="kw-farben" hidden></span>`;
    h += `<div class="kw kw-lz kw-haft" id="haft-box" title="Haftnotiz: Farbe anklicken, dann auf die Stelle im Blatt klicken und schreiben. Die Notiz klebt durchscheinend auf dem Blatt und lässt sich verschieben – über den Rand geschoben wird sie ein beschriftetes Lesezeichen.">${ikon('notiz')}<span>Haftnotiz</span><span id="haft-farben" class="kw-farben"></span></div>`;
    h += `<div class="kw kw-lz" title="Farbe anklicken: Lesezeichen auf diese Seite">${ikon('lz')}<span>Lesezeichen</span><span id="lz-farben" class="kw-farben"></span><button type="button" id="lz-weg" class="kw-klein" hidden>entfernen</button></div>`;
    if (e !== 'split') h += kw('k-notiz', 'schreiben', 'Notiz', 'Eine Notiz zu dieser Seite schreiben (Schreibblock daneben) – mit Stempel „erstellt am“. Danach auf den Tisch legen oder hier als Einlegeblatt einlegen.');
    if (ex) h += kw('k-exz-raus', 'exzerpt', 'Aus dem Exzerpt', 'Diese Seite aus dem Exzerpt nehmen (das Dokument bleibt unverändert)');
    else if (dok) h += `<div class="kw-reihe eng">${kw('k-exzerpt', 'exzerpt', 'Ins Exzerpt', 'Diese Seite ins Exzerpt legen (mit Stempel: Dokument und Seite)')}<button type="button" class="kw kw-mehr" id="k-exzerpt-mehr" title="Mehrere Seiten auf einmal ins Exzerpt">${ikon('mehr')}</button></div>`;
    if (dok && einl) h += kw('k-einlage', 'einlage', 'Eingelegtes Blatt', 'Dieses von Ihnen eingelegte Blatt herausnehmen oder zur Seite legen');
    const wDok = dok && eintrag()?.datei ? dokument(eintrag().datei) : null;
    if (wDok?.word) h += kw('k-word', 'schreiben', 'In Word bearbeiten', 'Dieses Blatt ist eine Word-Datei: in Word öffnen und weiterschreiben. Nach dem Speichern zeigt das Blatt den neuen Stand.');
    if (dok) h += kw('k-blatt', 'blatt', 'Blattzahlen', 'Paginierung: Blattzahlen anzeigen und von Hand berichtigen (z. B. Ermittlungsakte)');
    if (e === 'e1') h += kw('k-vollbild', 'vollbild', 'Vollbild', 'Größer lesen: halber Bildschirm, alle Seiten zum Durchscrollen');
    if (e === 'e2') h += kw('k-vollbild', 'vollbild', 'Vollbild', 'Ganz groß: volle Breite');
    if (e === 'e3') h += kw('k-verkleinern', 'kleiner', 'Verkleinern', 'Eine Stufe zurück (halber Bildschirm)');
    if (e === 'e2' || e === 'e3') h += kw('k-minimieren', 'minimieren', 'Minimieren', 'Zurück zur ersten Stufe (aufgeschlagen, eine Seite)');
    if (e === 'split') h += kw('k-nur-lesen', 'vollbild', 'Nur lesen', 'Schreibblock in den Hintergrund – nur das Dokument');
    if (dok) h += kw('k-muell', 'unwichtig', 'Unwichtig', 'Dieses Dokument zur Seite legen – auf die Ebene „Unwichtig“. Nichts wird gelöscht.');
    h += kw('zuklappen', 'zu', 'Zuklappen', 'Dokument zuklappen – zurück auf den Tisch', 'haupt');
  }
  inhalt.innerHTML = h;
  bindeKiste();
  aktualisiereKiste();
  setzeKisteLage();
  markiereClaudeKnopf();
}
function bindeKiste() {
  const an = (id, f) => { const b = $(id); if (b) b.onclick = f; };
  // Tisch
  an('kleiner', () => { z().groesse = Math.max(0.5, +(groesse() - 0.2).toFixed(1)); speichern(); zeichneTisch(); });
  an('groesser', () => { z().groesse = Math.min(2.4, +(groesse() + 0.2).toFixed(1)); speichern(); zeichneTisch(); });
  an('ordnen', () => { legeAus(kartenAufTisch(), false); speichern(); zeichneTisch(); });
  an('mitnehmen', () => { if (!$('mitnehmen-info').hidden) { $('mitnehmen-info').hidden = true; return; } schliesseZettel(); zeigeMitnehmenInfo(); });
  an('k-buch', () => zeigeBuchZettel());
  an('k-unwichtig', () => (wegModus ? beendeWegModus() : starteWegModus()));
  an('k-claude', () => zeigeClaude());
  if (kisteEbene === 'tisch') zeigeMitnehmenKnopf();
  // Leser
  an('m-lupe', () => setzeModus('lupe'));
  an('m-mark', () => setzeModus('mark'));
  an('k-notiz', () => oeffneBlock('notiz-neu'));
  const hf = $('haft-farben');
  if (hf) for (const f of FARBEN) {
    const b = document.createElement('button'); b.type = 'button'; b.style.background = f; b.dataset.f = f;
    b.title = 'Haftnotiz in dieser Farbe – danach auf die Stelle im Blatt klicken';
    b.onclick = () => { haftFarbe = f; if (modus !== 'notiz') setzeModus('notiz'); else aktualisiereKiste(); };
    hf.append(b);
  }
  if ($('haft-box')) $('haft-box').onclick = (x) => { if (!x.target.closest('button')) setzeModus('notiz'); };
  const mf = $('mark-farben');
  if (mf) for (const f of MARKFARBEN) {
    const b = document.createElement('button'); b.type = 'button'; b.style.background = f; b.title = 'Farbe des Textmarkers';
    if (f === markFarbe) b.classList.add('an');
    b.onclick = () => { markFarbe = f; for (const x of mf.children) x.classList.toggle('an', x === b); };
    mf.append(b);
  }
  const lf = $('lz-farben');
  if (lf) for (const f of FARBEN) {
    const b = document.createElement('button'); b.type = 'button'; b.style.background = f; b.title = 'Lesezeichen auf diese Seite setzen';
    b.onclick = () => setzeLesezeichen(f); lf.append(b);
  }
  an('lz-weg', entferneLesezeichen);
  an('k-gehe', () => zeigeGeheZu());
  an('k-exzerpt', () => { const e = eintrag(); if (e?.art === 'pdf') legeInsExzerpt(e.datei, [e.seite]); });
  an('k-exzerpt-mehr', () => zeigeExzerptMehr());
  an('k-exz-raus', () => { const e = eintrag(); if (e?.exzerpt) nimmAusExzerpt(e.exzerpt); });
  an('k-einlage', () => zeigeEinlageWahl());
  an('k-blatt', () => zeigeBlattzahlen());
  an('k-word', () => { const d = dokument(eintrag()?.datei); if (d?.word) oeffneWord(d.word); });
  an('k-vollbild', () => setzeStufe(L.stufe === 1 ? 2 : 3));
  an('k-verkleinern', () => setzeStufe(2));
  an('k-minimieren', () => setzeStufe(1));
  an('k-nur-lesen', () => waehleAnsicht('lesen'));
  an('k-muell', () => { const d = leserDok; if (!d) return; leserDok = null; $('leser').hidden = true; ordneFlaechen(); legeWeg(d.datei); });
  an('zuklappen', zuklappen);
}
function aktualisiereKiste() {
  for (const [id, name] of [['m-lupe', 'lupe'], ['m-mark', 'mark'], ['haft-box', 'notiz']]) $(id)?.classList.toggle('an', modus === name);
  if ($('mark-farben')) $('mark-farben').hidden = modus !== 'mark';
  for (const b of $('haft-farben')?.children ?? []) b.classList.toggle('an', modus === 'notiz' && b.dataset.f === haftFarbe);
  const e = eintrag();
  const pdf = offen() && e?.art === 'pdf';
  for (const id of ['m-lupe', 'm-mark', 'k-exzerpt', 'k-exzerpt-mehr', 'k-blatt']) if ($(id)) $(id).disabled = offen() && !pdf;
  if ($('haft-farben')) $('haft-box').classList.toggle('aus', !pdf);
  if ($('lz-farben')) $('lz-farben').parentElement.classList.toggle('aus', !pdf);
  if ($('lz-weg')) $('lz-weg').hidden = !(pdf && (dz(e.datei).lesezeichen ?? []).some((l) => l.seite === e.seite));
  if ($('k-exzerpt') && pdf) {
    const drin = exzerpt().some((x) => x.datei === e.datei && x.seite === e.seite);
    $('k-exzerpt').classList.toggle('erledigt', drin);
    $('k-exzerpt').querySelector('span').textContent = drin ? 'Im Exzerpt ✓' : 'Ins Exzerpt';
  }
}
/** Kiste an ihren Platz: Tisch rechts oben, Stufe 1 neben der Seite, Stufe 2 über dem Schreibblock, Stufe 3 frei verschiebbar */
function setzeKisteLage() {
  const k = $('kiste'); if (k.hidden) return;
  k.style.left = k.style.top = k.style.right = k.style.bottom = '';
  const gemerkt = JSON.parse(localStorage.getItem('kisteLage-' + kisteEbene) || 'null');
  const setze = (x, y) => { // immer ganz im Fenster
    const w = k.offsetWidth, h = k.offsetHeight;
    k.style.left = Math.max(4, Math.min(innerWidth - w - 4, x)) + 'px'; k.style.top = Math.max(62, Math.min(innerHeight - h - 4, y)) + 'px';
  };
  if (gemerkt && (kisteEbene === 'tisch' || kisteEbene === 'e3' || kisteEbene === 'split')) { setze(gemerkt.x, gemerkt.y); return; }
  if (kisteEbene === 'tisch') { setze(innerWidth - k.offsetWidth - 18, 72); return; }
  if (kisteEbene === 'e1') {
    const vor = $('vor').getBoundingClientRect(), seite = $('einzel').getBoundingClientRect();
    setze(vor.right + 18, seite.top + 4); return;
  }
  if (kisteEbene === 'e2') {
    const block = $('block').hidden ? null : $('block').getBoundingClientRect();
    const x = innerWidth * 0.75 + (innerWidth * 0.25 - k.offsetWidth) / 2;
    setze(x, block ? block.top - k.offsetHeight - 24 : 72); return;
  }
  if (kisteEbene === 'split') { const r = lesAnteil() * innerWidth; setze(r - k.offsetWidth - 62, 112); return; }
  setze(innerWidth - k.offsetWidth - 60, 76); // rechts daneben: Schnellblättern
}
// Kiste am Griff verschieben (auf dem Tisch, ganz groß und nebeneinander; Lage wird je Ebene gemerkt)
for (const griff of [$('kiste-griff'), $('kiste-titel')]) griff.addEventListener('pointerdown', (e) => {
  if (!['tisch', 'e3', 'split'].includes(kisteEbene)) return;
  e.preventDefault();
  const k = $('kiste'), r = k.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
  griff.setPointerCapture(e.pointerId);
  const bew = (m) => { k.style.left = Math.max(4, Math.min(innerWidth - r.width - 4, m.clientX - dx)) + 'px'; k.style.top = Math.max(62, Math.min(innerHeight - 40, m.clientY - dy)) + 'px'; };
  const los = () => {
    griff.removeEventListener('pointermove', bew); griff.removeEventListener('pointerup', los);
    localStorage.setItem('kisteLage-' + kisteEbene, JSON.stringify({ x: parseFloat(k.style.left), y: parseFloat(k.style.top) }));
  };
  griff.addEventListener('pointermove', bew); griff.addEventListener('pointerup', los);
});

// --- Zettel an der Kiste (Gehe zu, Blattzahlen, Einlegeblatt, mehrere Seiten ins Exzerpt) ---
function zeigeKistePop(html) {
  const p = $('kiste-pop'); p.innerHTML = `<button type="button" class="kp-zu" title="Schließen">✕</button>` + html; p.hidden = false;
  p.querySelector('.kp-zu').onclick = schliesseKistePop;
  const k = $('kiste').getBoundingClientRect();
  const w = p.offsetWidth, h = p.offsetHeight;
  let x = k.left - w - 12; if (x < 8) x = Math.min(innerWidth - w - 8, k.right + 12);
  p.style.left = x + 'px'; p.style.top = Math.max(62, Math.min(innerHeight - h - 8, k.top)) + 'px';
  return p;
}
function schliesseKistePop() { $('kiste-pop').hidden = true; }

// ---------- Relation (relationstechnische Synapse) ----------
// Relationstabelle zur Akte: streitiger Vortrag Kläger ↔ Beklagter, Beweis, rechtliche Würdigung.
// „Synapse“ = jede Zelle kann Fundstellen tragen (Dokument + Seite); Anklicken springt zur Stelle auf dem Tisch.
const REL_STATUS = [
  ['offen', 'offen', ''],
  ['unstreitig', 'unstreitig', '#9aa5b1'],
  ['schluessig', 'schlüssig', '#27ae60'],
  ['bestritten', 'bestritten – Beweis nötig', '#f1c40f'],
  ['unerheblich', 'unerheblich', '#2e86de'],
  ['unschluessig', 'unschlüssig', '#d64541'],
];
const relStatus = (k) => REL_STATUS.find((s) => s[0] === k) ?? REL_STATUS[0];
const rel = () => (z().relation ??= { zeilen: [] });
function relSpeichern() { speichern(); zeichneReiter(); }
function neueRelZeile() {
  return { id: neueId(), thema: '', klaeger: { text: '', fund: [] }, beklagter: { text: '', fund: [] }, beweis: { text: '', fund: [] }, wuerdigung: { text: '', status: 'offen' } };
}
async function relAuftrag() {
  const text = 'Relationstabelle (relationstechnische Synapse) aus den Schriftsätzen dieser Akte erstellen: streitige Punkte, Klägervortrag gegenüber Beklagtenvortrag, Beweisangebote und rechtliche Würdigung – jeweils mit Fundstellen (Dokument und Seite).';
  try {
    await fetch('/api/auftrag', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, akte: akte.id }) });
    zeigeMeldung('Auftrag an Claude gelegt: Relation aus den Schriftsätzen erstellen. Die Zeilen erscheinen hier, sobald eine Claude-Sitzung ihn abgearbeitet hat.');
    markiereClaudeKnopf();
  } catch { zeigeMeldung('Der Auftrag konnte nicht abgelegt werden.'); }
}
function zeichneRelation(platte) {
  const r = rel();
  const wrap = document.createElement('div'); wrap.className = 'relation';
  const kopf = document.createElement('div'); kopf.className = 'rel-kopf';
  kopf.innerHTML = `<h2>⚖ Relationstabelle <span class="rel-unter">relationstechnische Synapse</span></h2>
    <div class="rel-rubrum" contenteditable="true" data-ph="Kurzrubrum – z. B. „Kläger ./. Beklagter“"></div>
    <p class="rel-hilfe">Streitiger Vortrag <b>Kläger</b> ↔ <b>Beklagter</b>, Beweisangebot und rechtliche Würdigung. Jede Zelle kann <b>Fundstellen</b> tragen (↪ Dokument/Seite) – anklicken springt zur Stelle auf dem Tisch. Von Hand ausfüllen oder von Claude erstellen lassen.</p>`;
  wrap.append(kopf);
  const rub = kopf.querySelector('.rel-rubrum'); rub.textContent = r.rubrum || '';
  rub.addEventListener('blur', () => { r.rubrum = rub.textContent.trim(); relSpeichern(); });

  if (!r.zeilen.length) {
    const leer = document.createElement('div'); leer.className = 'rel-leer';
    leer.innerHTML = `<p>Die Relationstabelle ist noch leer.</p>`;
    const b1 = document.createElement('button'); b1.type = 'button'; b1.className = 'rel-neu'; b1.textContent = '+ Erste Zeile';
    b1.onclick = () => { r.zeilen.push(neueRelZeile()); relSpeichern(); zeichneTisch(); };
    const b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'rel-claude'; b2.textContent = '⚖ Claude bitten, die Relation aus den Schriftsätzen zu erstellen';
    b2.onclick = relAuftrag;
    leer.append(b1, b2); wrap.append(leer); platte.append(wrap); return;
  }

  const tab = document.createElement('table'); tab.className = 'rel-tab';
  tab.innerHTML = `<thead><tr>
    <th class="c-nr">Nr</th><th class="c-thema">Streitpunkt</th>
    <th>Klägervortrag</th><th>Beklagtenvortrag</th><th>Beweis</th>
    <th class="c-wuerd">Würdigung</th><th class="c-akt" aria-label="Aktionen"></th></tr></thead>`;
  const tb = document.createElement('tbody'); tab.append(tb);
  r.zeilen.forEach((zl, i) => tb.append(relZeile(zl, i)));
  wrap.append(tab);
  const fuss = document.createElement('div'); fuss.className = 'rel-fuss';
  const bn = document.createElement('button'); bn.type = 'button'; bn.className = 'rel-neu'; bn.textContent = '+ Zeile';
  bn.onclick = () => { r.zeilen.push(neueRelZeile()); relSpeichern(); zeichneTisch(); };
  const bc = document.createElement('button'); bc.type = 'button'; bc.className = 'rel-claude'; bc.textContent = '⚖ Claude: Relation ergänzen';
  bc.onclick = relAuftrag;
  fuss.append(bn, bc); wrap.append(fuss);
  platte.append(wrap);
}
function relZeile(zl, i) {
  const r = rel();
  const tr = document.createElement('tr'); tr.dataset.id = zl.id;
  const nr = document.createElement('td'); nr.className = 'c-nr'; nr.textContent = i + 1; tr.append(nr);
  tr.append(relZelleText(zl, 'thema', 'c-thema', 'Thema des Streitpunkts'));
  tr.append(relZelleVortrag(zl, 'klaeger'));
  tr.append(relZelleVortrag(zl, 'beklagter'));
  tr.append(relZelleVortrag(zl, 'beweis'));
  tr.append(relZelleWuerdigung(zl));
  const akt = document.createElement('td'); akt.className = 'c-akt';
  const mach = (kl, t, f) => { const b = document.createElement('button'); b.type = 'button'; b.className = kl; b.title = t; b.textContent = f; return b; };
  const hoch = mach('rel-mini', 'Nach oben', '↑'), runter = mach('rel-mini', 'Nach unten', '↓'), weg = mach('rel-mini rel-weg', 'Zeile löschen', '✕');
  hoch.onclick = () => { if (i > 0) { [r.zeilen[i - 1], r.zeilen[i]] = [r.zeilen[i], r.zeilen[i - 1]]; relSpeichern(); zeichneTisch(); } };
  runter.onclick = () => { if (i < r.zeilen.length - 1) { [r.zeilen[i + 1], r.zeilen[i]] = [r.zeilen[i], r.zeilen[i + 1]]; relSpeichern(); zeichneTisch(); } };
  weg.onclick = () => { if (confirm('Diese Zeile aus der Relation löschen?')) { r.zeilen.splice(i, 1); relSpeichern(); zeichneTisch(); } };
  akt.append(hoch, runter, weg); tr.append(akt);
  return tr;
}
function relEd(get, set, ph) {
  const d = document.createElement('div'); d.className = 'rel-ed'; d.contentEditable = 'true'; d.dataset.ph = ph || '';
  d.textContent = get() || '';
  d.addEventListener('blur', () => { set(d.textContent.trim()); relSpeichern(); });
  return d;
}
function relZelleText(zl, feld, klasse, ph) {
  const td = document.createElement('td'); if (klasse) td.className = klasse;
  td.append(relEd(() => zl[feld], (v) => (zl[feld] = v), ph));
  return td;
}
function relZelleVortrag(zl, feld) {
  const td = document.createElement('td'); td.className = 'rel-vortrag von-' + feld;
  const val = (zl[feld] ??= { text: '', fund: [] });
  const ph = feld === 'klaeger' ? 'Behauptung des Klägers …' : feld === 'beklagter' ? 'Erwiderung / Bestreiten …' : 'Beweisangebot (Zeuge, Urkunde …)';
  td.append(relEd(() => val.text, (v) => (val.text = v), ph));
  td.append(relFundReihe(val));
  return td;
}
function relZelleWuerdigung(zl) {
  const td = document.createElement('td'); td.className = 'c-wuerd';
  const w = (zl.wuerdigung ??= { text: '', status: 'offen' });
  const sel = document.createElement('select'); sel.className = 'rel-status';
  for (const [k, t] of REL_STATUS) sel.add(new Option(t, k));
  sel.value = w.status || 'offen';
  const faerbe = () => { const f = relStatus(sel.value)[2]; sel.style.background = f || '#fff'; sel.style.color = f ? '#fff' : '#333'; td.style.background = f ? f + '1f' : ''; };
  faerbe();
  sel.onchange = () => { w.status = sel.value; faerbe(); relSpeichern(); };
  td.append(sel);
  td.append(relEd(() => w.text, (v) => (w.text = v), 'Begründung …'));
  return td;
}
function relFundReihe(val) {
  const box = document.createElement('div'); box.className = 'rel-fund';
  for (const f of (val.fund ?? [])) {
    const d = dokument(f.datei);
    const chip = document.createElement('button'); chip.type = 'button'; chip.className = 'rel-chip' + (d ? '' : ' fehlt');
    chip.title = d ? `Zur Fundstelle springen: ${d.titel}, Seite ${f.seite}` : 'Dieses Dokument liegt nicht mehr auf dem Tisch';
    chip.innerHTML = `↪ <span class="rel-chip-t"></span><span class="rel-chip-s">S.${f.seite}</span><span class="rel-chip-x" title="Fundstelle entfernen">✕</span>`;
    chip.querySelector('.rel-chip-t').textContent = (d?.titel ?? f.datei).slice(0, 24);
    chip.querySelector('.rel-chip-x').onclick = (e) => { e.stopPropagation(); val.fund = (val.fund ?? []).filter((x) => x !== f); relSpeichern(); zeichneTisch(); };
    chip.onclick = () => { if (d) oeffneLeser(d, f.seite); };
    box.append(chip);
  }
  const plus = document.createElement('button'); plus.type = 'button'; plus.className = 'rel-fund-plus'; plus.textContent = '+ Fundstelle';
  plus.onclick = () => relFundPicker(val);
  box.append(plus);
  return box;
}
function relFundPicker(val) {
  const docs = akte.dokumente.filter((d) => !unterTeppich(d));
  if (!docs.length) { zeigeMeldung('Diese Akte hat noch keine Dokumente, auf die eine Fundstelle zeigen könnte.'); return; }
  const opts = docs.map((d) => `<option value="${esc(d.datei)}">${esc(d.titel)}${d.art === 'anlage' ? ' (Anlage)' : ''}</option>`).join('');
  const p = $('kiste-pop');
  p.innerHTML = `<button type="button" class="kp-zu" title="Schließen">✕</button><div class="kp-kopf">Fundstelle verknüpfen (Synapse)</div>
    <div class="kp-zeile">Dokument <select id="rf-dok">${opts}</select></div>
    <div class="kp-zeile">Seite <input id="rf-seite" type="number" min="1" value="1" style="width:5em"></div>
    <button type="button" class="kp-haupt" id="rf-los">↪ Verknüpfen</button>`;
  p.hidden = false;
  p.style.left = Math.max(8, (innerWidth - p.offsetWidth) / 2) + 'px';
  p.style.top = Math.max(62, (innerHeight - p.offsetHeight) / 2) + 'px';
  p.querySelector('.kp-zu').onclick = schliesseKistePop;
  p.querySelector('#rf-los').onclick = () => {
    const datei = $('rf-dok').value, seite = Math.max(1, parseInt($('rf-seite').value, 10) || 1);
    (val.fund ??= []).push({ datei, seite }); schliesseKistePop(); relSpeichern(); zeichneTisch();
  };
}

function zeigeExzerptMehr() {
  const e = eintrag(); if (e?.art !== 'pdf' || !leserDok) return;
  const n = leserDok.seiten;
  const p = zeigeKistePop(`<div class="kp-kopf">Mehrere Seiten ins Exzerpt</div>
    <div class="kp-zeile">Seite <input id="ex-von" type="number" min="1" max="${n}" value="${e.seite}"> bis <input id="ex-bis" type="number" min="1" max="${n}" value="${Math.min(n, e.seite + 1)}"></div>
    <button type="button" class="kp-haupt" id="ex-los">Ins Exzerpt legen</button>`);
  p.querySelector('#ex-los').onclick = () => {
    let a = parseInt($('ex-von').value, 10) || 1, b = parseInt($('ex-bis').value, 10) || a; if (b < a) [a, b] = [b, a];
    a = Math.max(1, a); b = Math.min(n, b);
    legeInsExzerpt(leserDok.datei, Array.from({ length: b - a + 1 }, (_, i) => a + i)); schliesseKistePop();
  };
}
function zeigeEinlageWahl() {
  const cur = eintrag(); if (!cur) return;
  const lose = einlagen().filter((e) => !e.in && !e.teppich);
  let h = `<div class="kp-kopf">Einlegeblatt</div>`;
  if (cur.art === 'einlage') {
    h += `<div class="kp-text">Dieses Blatt haben Sie eingelegt.</div>
      <button type="button" class="kp-wahl" id="ein-raus">Herausnehmen – auf den Arbeitstisch legen</button>
      <button type="button" class="kp-wahl" id="ein-muell">Unwichtig – zur Seite legen</button>`;
  }
  h += `<button type="button" class="kp-wahl kp-haupt" id="ein-neu">Neues leeres Blatt ${cur.art === 'pdf' ? 'hinter Seite ' + cur.seite : 'hier'} einlegen</button>`;
  if (lose.length) h += `<div class="kp-unterkopf">Blatt vom Arbeitstisch hier einlegen:</div>` + lose.map((e) => `<button type="button" class="kp-wahl" data-ein="${e.id}">📄 ${esc(e.titel || 'Einlegeblatt')}</button>`).join('');
  const p = zeigeKistePop(h);
  p.querySelector('#ein-neu').onclick = () => { schliesseKistePop(); legeEinHier(neuesEinlegeblatt('')); };
  p.querySelectorAll('[data-ein]').forEach((b) => (b.onclick = () => { schliesseKistePop(); legeEinHier(einlagen().find((e) => e.id === b.dataset.ein)); }));
  const eigen = cur.art === 'einlage' ? einlagen().find((e) => e.id === cur.id) : null;
  if (eigen) { p.querySelector('#ein-raus').onclick = () => { schliesseKistePop(); nimmEinlageHeraus(eigen, false); }; p.querySelector('#ein-muell').onclick = () => { schliesseKistePop(); nimmEinlageHeraus(eigen, true); }; }
}
function zeigeBlattzahlen() {
  const e = eintrag(); if (e?.art !== 'pdf') return;
  const datei = e.datei, s = dz(datei), b = s.blatt;
  const bl = blattLabels(datei), m = b?.marken?.[e.seite] ?? {};
  let h = `<div class="kp-kopf">Blattzahlen (Paginierung)</div>
    <label class="kp-check"><input type="checkbox" id="bz-an" ${b ? 'checked' : ''}> Blattzahlen für dieses Dokument</label>`;
  if (b) {
    h += `<div class="kp-zeile">Erste Seite ist Blatt <input id="bz-ab" type="number" min="1" value="${b.ab ?? 1}"></div>
      <label class="kp-check"><input type="checkbox" id="bz-rueck" ${b.rueck ? 'checked' : ''}> mit Rückseiten (jede zweite Seite ist Rückseite, z. B. „12R“)</label>
      <div class="kp-unterkopf">Diese Seite (S. ${e.seite}) ist jetzt Blatt <b>${esc(bl?.[e.seite - 1] ?? '')}</b>. Berichtigen:</div>
      <div class="kp-zeile">ab hier neu: Blatt <input id="bz-hier" type="number" min="1" value="${m.blatt ?? ''}" placeholder="z. B. 45"> <button type="button" id="bz-hier-ok">übernehmen</button></div>
      <div class="kp-zeile"><button type="button" id="bz-rs">ist Rückseite</button> <button type="button" id="bz-vs">ist Vorderseite</button>
      ${m.blatt != null || m.rueck || m.vorder ? '<button type="button" id="bz-weg">Berichtigung entfernen</button>' : ''}</div>
      <div class="kp-text">„Gehe zu …“ springt auch nach Blattzahl.</div>`;
  }
  const p = zeigeKistePop(h);
  const neu = () => { speichern(); aktualisiereAnsichten(datei); aktualisiereStand(); zeigeBlattzahlen(); };
  p.querySelector('#bz-an').onchange = (x) => { if (x.target.checked) s.blatt = { ab: 1, rueck: false, marken: {} }; else delete s.blatt; neu(); };
  if (!b) return;
  p.querySelector('#bz-ab').onchange = (x) => { b.ab = Math.max(1, parseInt(x.target.value, 10) || 1); neu(); };
  p.querySelector('#bz-rueck').onchange = (x) => { b.rueck = x.target.checked; neu(); };
  const marke = (f) => { b.marken ??= {}; const mm = (b.marken[e.seite] ??= {}); f(mm); if (!Object.keys(mm).length) delete b.marken[e.seite]; neu(); };
  p.querySelector('#bz-hier-ok').onclick = () => { const n = parseInt($('bz-hier').value, 10); marke((mm) => { delete mm.rueck; delete mm.vorder; if (n > 0) mm.blatt = n; else delete mm.blatt; }); };
  p.querySelector('#bz-rs').onclick = () => marke((mm) => { delete mm.vorder; delete mm.blatt; mm.rueck = true; });
  p.querySelector('#bz-vs').onclick = () => marke((mm) => { delete mm.rueck; mm.vorder = true; });
  p.querySelector('#bz-weg')?.addEventListener('click', () => marke((mm) => { delete mm.rueck; delete mm.vorder; delete mm.blatt; }));
}

// --- Gehe zu: Seite, Blatt, Haftnotiz, Lesezeichen, Text ---
let geheReiter = 'seite';
function zeigeGeheZu(reiter = geheReiter) {
  geheReiter = reiter;
  const pdfe = L.folge.map((e, i) => ({ e, i })).filter((x) => x.e.art === 'pdf');
  const hatBlatt = pdfe.some((x) => blattLabels(x.e.datei));
  if (reiter === 'blatt' && !hatBlatt) reiter = geheReiter = 'seite';
  const tabs = [['seite', 'Seite'], ...(hatBlatt ? [['blatt', 'Blatt']] : []), ['notiz', 'Haftnotiz'], ['lz', 'Lesezeichen'], ['text', 'Text']];
  let h = `<div class="kp-kopf">Gehe zu …</div><div class="kp-tabs">${tabs.map(([k, t]) => `<button type="button" data-t="${k}" class="${k === reiter ? 'an' : ''}">${t}</button>`).join('')}</div>`;
  const ex = L.quelle.art === 'exzerpt';
  if (reiter === 'seite') h += `<div class="kp-zeile">${ex ? 'Auszug' : 'Seite'} <input id="gz-wert" type="number" min="1" max="${ex ? L.folge.length : pdfe.length}" value="${ex ? L.i + 1 : aktuelleSeite() ?? 1}"> von ${ex ? L.folge.length : pdfe.length} <button type="button" class="kp-haupt" id="gz-los">Springen</button></div>`;
  if (reiter === 'blatt') h += `<div class="kp-zeile">Blatt <input id="gz-wert" type="text" placeholder="z. B. 123 oder 12R" size="8"> <button type="button" class="kp-haupt" id="gz-los">Springen</button></div><div class="kp-text" id="gz-info"></div>`;
  if (reiter === 'notiz' || reiter === 'lz') {
    const liste = [];
    for (const { e, i } of pdfe) {
      const s = dz(e.datei);
      if (reiter === 'notiz') for (const n of (s.notizen ?? []).filter((n) => n.seite === e.seite)) liste.push({ i, y: n.y, html: `<span class="punkt" style="background:${n.farbe ?? FARBEN[2]}"></span><b>S. ${e.seite}</b> – ${esc((n.text || '(leer)').slice(0, 70))}${n.rand ? ' <i>(am Rand)</i>' : ''}` });
      else {
        for (const l of (s.lesezeichen ?? []).filter((l) => l.seite === e.seite)) liste.push({ i, y: 0, html: `<span class="punkt" style="background:${l.farbe}"></span><b>S. ${e.seite}</b>${ex ? ' – ' + esc(dokument(e.datei)?.titel ?? '') : ''}` });
        for (const n of (s.notizen ?? []).filter((n) => n.rand && n.seite === e.seite)) liste.push({ i, y: n.y, html: `<span class="punkt" style="background:${n.farbe ?? FARBEN[2]}"></span><b>S. ${e.seite}</b> – ${esc(haftKurz(n))}` });
      }
    }
    h += liste.length ? `<div class="kp-liste">${liste.map((x, k) => `<button type="button" class="kp-wahl" data-k="${k}">${x.html}</button>`).join('')}</div>`
      : `<div class="kp-text">${reiter === 'notiz' ? 'Noch keine Haftnotizen in diesem Dokument.' : 'Noch keine Lesezeichen in diesem Dokument.'}</div>`;
    const p = zeigeKistePop(h); bindeTabs(p);
    p.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { const x = liste[b.dataset.k]; geheZuIndex(x.i, x.y); }));
    return;
  }
  if (reiter === 'text') h += `<div class="kp-zeile"><input id="gz-text" type="search" placeholder="Wort oder Wörter" value="${esc(L.suchwort)}" style="flex:1"></div>
    <div class="kp-zeile"><span id="gz-zahl" class="kp-text"></span><button type="button" id="gz-vorher" title="Voriger Treffer">‹</button><button type="button" id="gz-nachher" title="Nächster Treffer">›</button></div>
    <div class="kp-text">Enter: nächster Treffer</div>`;
  const p = zeigeKistePop(h); bindeTabs(p);
  const wert = p.querySelector('#gz-wert');
  if (wert) { wert.focus(); wert.select?.(); }
  const los = p.querySelector('#gz-los');
  if (los && reiter === 'seite') { const go = () => { const n = parseInt(wert.value, 10) || 1; if (ex) geheZuIndex(n - 1); else geheZuSeite(n); }; los.onclick = go; wert.onkeydown = (x) => { if (x.key === 'Enter') go(); }; }
  if (los && reiter === 'blatt') {
    const go = () => {
      const w = wert.value.trim().replace(/\s+/g, '').toUpperCase().replace(/^BL\.?/, '').replace(/RS?$/, 'R');
      for (const { e, i } of pdfe) { const bl = blattLabels(e.datei); if (bl && bl[e.seite - 1] === w) { geheZuIndex(i); $('gz-info').textContent = ''; return; } }
      $('gz-info').textContent = `Blatt ${w} gibt es in diesem Dokument nicht.`;
    };
    los.onclick = go; wert.onkeydown = (x) => { if (x.key === 'Enter') go(); };
  }
  if (reiter === 'text') {
    const feld = p.querySelector('#gz-text'); feld.focus();
    let t = null;
    feld.oninput = () => { clearTimeout(t); t = setTimeout(() => suche(feld.value), 350); };
    feld.onkeydown = (x) => { if (x.key === 'Enter') { x.preventDefault(); if (feld.value !== L.suchwort) suche(feld.value); else springeTreffer(x.shiftKey ? -1 : 1); } };
    p.querySelector('#gz-vorher').onclick = () => springeTreffer(-1);
    p.querySelector('#gz-nachher').onclick = () => springeTreffer(1);
    zeigeTrefferZahl();
  }
}
function bindeTabs(p) { p.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => zeigeGeheZu(b.dataset.t))); }
const textCache = new Map(); // datei|seite -> { text, klein, stuecke }
async function seitenText(datei, seite) {
  const k = datei + '|' + seite;
  if (textCache.has(k)) return textCache.get(k);
  const pg = await (await ladePdf(datei)).getPage(seite);
  const vp = pg.getViewport({ scale: 1 });
  const tc = await pg.getTextContent();
  let text = ''; const stuecke = [];
  for (const it of tc.items) {
    if (!it.str) { if (it.hasEOL) text += ' '; continue; }
    const tx = it.transform, hoehe = Math.hypot(tx[2], tx[3]) || it.height || 10;
    const [l, t, r, b] = vp.convertToViewportRectangle([tx[4], tx[5] - hoehe * 0.22, tx[4] + it.width, tx[5] + hoehe * 0.88]);
    stuecke.push({ start: text.length, ende: text.length + it.str.length, x: Math.min(l, r) / vp.width, y: Math.min(t, b) / vp.height, w: Math.abs(r - l) / vp.width, h: Math.abs(b - t) / vp.height });
    text += it.str + (it.hasEOL ? ' ' : '');
  }
  const ergebnis = { text, klein: text.toLowerCase(), stuecke };
  textCache.set(k, ergebnis);
  return ergebnis;
}
let suchAuftrag = 0;
async function suche(wort) {
  const auftrag = ++suchAuftrag;
  L.suchwort = wort; L.treffer = []; L.trefferPos = -1;
  const w = wort.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const v of L.ansichten) zeichneEbene(v);
  if (!w) { zeigeTrefferZahl(); return; }
  if ($('gz-zahl')) $('gz-zahl').textContent = 'sucht …';
  let textGesamt = 0;
  for (let i = 0; i < L.folge.length; i++) {
    const e = L.folge[i]; if (e.art !== 'pdf') continue;
    const st = await seitenText(e.datei, e.seite);
    if (auftrag !== suchAuftrag) return;
    textGesamt += st.text.trim().length;
    // Leerraum zusammenfassen und die Stellen auf den Originaltext abbilden
    let hay = ''; const abb = [];
    for (let k = 0, vorLeer = false; k < st.klein.length; k++) { const leer = /\s/.test(st.klein[k]); if (leer && vorLeer) continue; abb.push(k); hay += leer ? ' ' : st.klein[k]; vorLeer = leer; }
    let pos = hay.indexOf(w);
    while (pos >= 0) {
      const a = abb[pos], b = (abb[pos + w.length - 1] ?? a) + 1;
      const rects = st.stuecke.filter((s) => s.ende > a && s.start < b).map((s) => {
        const len = Math.max(1, s.ende - s.start), f0 = Math.max(0, a - s.start) / len, f1 = Math.min(len, b - s.start) / len;
        return { x: s.x + s.w * f0, y: s.y, w: s.w * (f1 - f0), h: s.h };
      });
      L.treffer.push({ i, rects });
      pos = hay.indexOf(w, pos + 1);
    }
  }
  if (!textGesamt) { L.treffer = []; zeigeTrefferZahl('Dieses Dokument ist ein Bild ohne Text – Suche nicht möglich.'); return; }
  L.trefferPos = L.treffer.findIndex((t) => t.i >= L.i); if (L.trefferPos < 0 && L.treffer.length) L.trefferPos = 0;
  zeigeTrefferZahl();
  if (L.trefferPos >= 0) springeTreffer(0); else for (const v of L.ansichten) zeichneEbene(v);
}
function zeigeTrefferZahl(text) {
  const z2 = $('gz-zahl'); if (!z2) return;
  z2.textContent = text ?? (!L.suchwort.trim() ? '' : L.treffer.length ? `${L.trefferPos + 1} von ${L.treffer.length} Treffern` : 'Kein Treffer');
}
function springeTreffer(schritt) {
  if (!L.treffer.length) return;
  L.trefferPos = (L.trefferPos + schritt + L.treffer.length) % L.treffer.length;
  const t = L.treffer[L.trefferPos];
  zeigeTrefferZahl();
  if (einzelModus()) { if (t.i !== L.i) { L.i = t.i; zeigeEinzel(); } else zeichneEbene(L.ansichten[0]); }
  else { for (const v of L.ansichten) zeichneEbene(v); springeInRolle(t.i, t.rects[0]?.y ?? 0); L.i = t.i; aktualisiereStand(); }
}

// ---------- Lesen und Schreiben nebeneinander (Umschalter) ----------
const ANTEILE = { lesen: 1, 'lesen-gross': 0.68, halb: 0.5, 'schreiben-gross': 0.32, schreiben: 0 };
let ansicht = localStorage.getItem('ansicht') || 'halb';
let eigenerAnteil = Number(localStorage.getItem('eigenerAnteil')) || null;
const lesAnteil = () => (ansicht === 'eigen' && eigenerAnteil ? eigenerAnteil : ANTEILE[ansicht] ?? 0.5);
function speichereAnsicht() { localStorage.setItem('ansicht', ansicht); if (eigenerAnteil) localStorage.setItem('eigenerAnteil', String(eigenerAnteil)); }
function waehleAnsicht(a) { ansicht = a; speichereAnsicht(); ordneFlaechen(); }
for (const b of $('umschalter').children) b.onclick = () => waehleAnsicht(b.dataset.a);
$('trenner-linie').addEventListener('pointerdown', (e) => {
  e.preventDefault(); const t = $('trenner-linie'); t.setPointerCapture(e.pointerId);
  const bew = (m) => { const r = Math.min(0.85, Math.max(0.15, m.clientX / innerWidth)); t.style.left = m.clientX - 4 + 'px'; $('leser').style.width = r * innerWidth + 'px'; $('mitschrift').style.left = r * innerWidth + 'px'; $('mitschrift').style.width = (1 - r) * innerWidth + 'px'; eigenerAnteil = r; };
  const los = () => { t.removeEventListener('pointermove', bew); t.removeEventListener('pointerup', los); if (eigenerAnteil) { ansicht = 'eigen'; speichereAnsicht(); ordneFlaechen(); } };
  t.addEventListener('pointermove', bew); t.addEventListener('pointerup', los);
});

// ---------- Meldung (kurz unten in der Mitte) ----------
let meldungTimer = null;
function zeigeMeldung(text) {
  let m = $('meldung'); if (!m) { m = document.createElement('div'); m.id = 'meldung'; m.className = 'meldung'; document.body.append(m); }
  m.textContent = text; m.classList.add('da'); clearTimeout(meldungTimer); meldungTimer = setTimeout(() => m.classList.remove('da'), 4200);
}

// ---------- Zerlegen und Hereinziehen ----------
function arbeitet(text) { $('arbeitet-text').textContent = text ?? ''; $('arbeitet').hidden = !text; }
async function zerlegeDatei(datei) {
  arbeitet('Die Akte wird in Schriftsätze und Anlagen zerlegt …');
  try {
    const r = await fetch(`/api/zerlegen?akte=${encodeURIComponent(akte.id)}&datei=${encodeURIComponent(datei)}`, { method: 'POST' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.fehler);
    $('leser').hidden = true; leserDok = null; ordneFlaechen();
    await ladeAktenliste(j.akte);
  } catch (e) { alert('Zerlegen hat nicht geklappt: ' + e.message); }
  arbeitet(null);
}
const MEDIEN_ENDUNGEN = /\.(mp3|wav|m4a|aac|ogg|oga|opus|wma|mp4|m4v|mov|webm|avi|mkv|jpg|jpeg|png|gif|webp|bmp)$/i;
let ablageZaehler = 0;
addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  ablageZaehler++; $('ablage').hidden = false;
  $('ablage').firstElementChild.textContent = akte && !offen()
    ? 'Hier loslassen – PDF kommt in diese Akte (auf einem Schriftsatz: wird dessen Anlage). Ton, Video und Bilder kommen zu den Beweismitteln.'
    : 'PDF hier loslassen – die Akte wird eingelesen';
});
addEventListener('dragleave', () => { if (--ablageZaehler <= 0) { ablageZaehler = 0; $('ablage').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault(); ablageZaehler = 0; $('ablage').hidden = true;
  const alle = [...(e.dataTransfer?.files ?? [])];
  const medien = alle.filter((f) => MEDIEN_ENDUNGEN.test(f.name));
  if (medien.length && akte) { await legeMedienAb(medien); return; }
  const pdfs = alle.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
  if (!pdfs.length) { alert('Bitte eine PDF-Datei (oder Ton, Video, Bild) auf den Tisch ziehen.'); return; }
  if (akte && !offen() && !(akte.dokumente.length === 1 && akte.dokumente[0].gliederung > 1)) {
    const unter = document.elementFromPoint(e.clientX, e.clientY)?.closest('.blatt[data-datei]');
    const unterDok = unter ? dokument(unter.dataset.datei) : null;
    const parent = unterDok ? (unterDok.art === 'anlage' ? unterDok.parent : unterDok.datei) : (aktiverTisch === 'haupt' || aktiverTisch === TEPPICH || aktiverTisch === EXZERPT || aktiverTisch === RELATION ? null : aktiverTisch);
    const r0 = $('platte').getBoundingClientRect(); const g = groesse();
    let x = Math.max(0, (e.clientX - r0.left) / g - 60), y = Math.max(0, (e.clientY - r0.top) / g - 40);
    arbeitet(pdfs.length > 1 ? `${pdfs.length} Dokumente werden aufgelegt …` : `„${pdfs[0].name}“ wird aufgelegt …`);
    try {
      for (const f of pdfs) {
        const r = await fetch(`/api/ablegen?akte=${encodeURIComponent(akte.id)}&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f });
        const j = await r.json(); if (!r.ok) throw new Error(j.fehler);
        if (j.neueAkte) { arbeitet(null); await ladeAktenliste(j.akte); return; }
        (z().dokumente ??= {})[j.datei] = parent ? { parent } : { parent: null, x, y };
        x += 30; y += 30;
      }
      if (aktiverTisch === TEPPICH || aktiverTisch === EXZERPT || aktiverTisch === RELATION) z().aktiverTisch = 'haupt';
      await sofortSpeichern();
      await oeffneAkte(akte.id);
    } catch (err) { alert('Auflegen hat nicht geklappt: ' + err.message); }
    arbeitet(null);
    return;
  }
  const datei = pdfs[0];
  arbeitet(`„${datei.name}“ wird eingelesen …`);
  try {
    const r = await fetch(`/api/hochladen?name=${encodeURIComponent(datei.name)}`, { method: 'POST', body: datei });
    const j = await r.json();
    if (!r.ok) throw new Error(j.fehler);
    await ladeAktenliste(j.akte);
  } catch (err) { alert('Einlesen hat nicht geklappt: ' + err.message); }
  arbeitet(null);
});

// ---------- Ausgabe: das Buch (eine PDF mit allen Bearbeitungen) ----------
async function gibBuchAus(was) {
  await sofortSpeichern();
  arbeitet(was === 'exzerpt' ? 'Das Exzerpt wird zu einer PDF zusammengefügt …' : 'Die Akte wird zu einer PDF zusammengefügt …');
  try {
    const r = await fetch(`/api/buch?akte=${encodeURIComponent(akte.id)}&was=${was}`, { method: 'POST' });
    const j = await r.json(); if (!r.ok) throw new Error(j.fehler);
    zeigeMeldung(`Fertig: „${j.datei}“ (${j.seiten} Seiten) liegt im Aktenordner unter „Ausgabe“ und wird geöffnet.`);
  } catch (err) { alert('Das Zusammenfügen hat nicht geklappt: ' + err.message); }
  arbeitet(null);
}

// ---------- Knöpfe und Tasten ----------
$('akte').onchange = (e) => { if (offen()) zuklappen(); oeffneAkte(e.target.value); };
$('zurueck').onclick = () => blaettere(-1);
$('vor').onclick = () => blaettere(1);
$('zuordnung').onchange = (e) => aendereZuordnung(e.target.value);
$('herkunft').onchange = (e) => {
  const d = leserDok; d.herkunft = e.target.value;
  if (d.herkunft === d.herkunftErkannt) delete dz(d.datei).herkunft; else dz(d.datei).herkunft = d.herkunft;
  speichern(); zeichneTisch();
};
$('zerlegen').onclick = () => zerlegeDatei(leserDok.datei);
$('leser').addEventListener('click', (e) => { if (einzelModus() && (e.target === $('leser') || e.target === $('leser-mitte'))) zuklappen(); });
let radSperre = 0;
$('leser').addEventListener('wheel', (e) => {
  if (!einzelModus() || e.target.closest('.einlage-text')) return;
  e.preventDefault();
  if (Date.now() < radSperre || Math.abs(e.deltaY) < 20) return;
  radSperre = Date.now() + 220; blaettere(e.deltaY > 0 ? 1 : -1);
}, { passive: false });
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && popZiel) { schliessePop(); return; }
  if (e.key === 'Escape' && !$('kiste-pop').hidden) { schliesseKistePop(); return; }
  const imFeld = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.isContentEditable;
  if (!offen() || imFeld) return;
  if (geteilt() && e.key === 'Escape') return; // Escape schließt dann den Schreibblock (unten)
  if (e.key === 'Escape') { if (modus) setzeModus(null); else zuklappen(); }
  else if (einzelModus() && (e.key === 'ArrowRight' || e.key === 'PageDown')) blaettere(1);
  else if (einzelModus() && (e.key === 'ArrowLeft' || e.key === 'PageUp')) blaettere(-1);
});
let groessenTimer;
addEventListener('resize', () => { clearTimeout(groessenTimer); groessenTimer = setTimeout(() => { if (offen()) ordneFlaechen(); else setzeKisteLage(); }, 200); });

// ---------- Neue Fassung des Tisches? Dann von selbst neu laden (nur wenn nichts aufgeschlagen ist) ----------
let meinStand = null;
setInterval(async () => {
  try {
    const { stand } = await (await fetch('/api/stand', { cache: 'no-store' })).json();
    if (meinStand === null) meinStand = stand;
    else if (stand !== meinStand && !offen() && $('mitschrift').hidden && $('medien').hidden) location.reload();
  } catch { /* Server gerade nicht da */ }
}, 15000);

// ---------- Schreibblock: Notiz / Terminsmitschrift / Schriftsatz ----------
function zeigeBlock() {
  const t = akte?.termin;
  const b = $('block');
  b.hidden = !akte || aktiverTisch !== 'haupt' || !$('mitschrift').hidden || (offen() && einzelModus());
  b.classList.toggle('klein', offen() && L.stufe === 3 && !geteilt());
  b.style.left = b.style.top = b.style.right = b.style.bottom = '';
  if (b.classList.contains('klein')) {
    const p = JSON.parse(localStorage.getItem('blockLage-klein') || 'null');
    if (p) { b.style.left = Math.min(innerWidth - 120, p.x) + 'px'; b.style.top = Math.min(innerHeight - 140, p.y) + 'px'; b.style.right = 'auto'; b.style.bottom = 'auto'; }
  }
  $('block-titel').textContent = 'Schreibblock';
  $('block-unter').innerHTML = (t ? `• Terminsmitschrift ${deDatum(t.datum)}<br>` : '') + '• Notiz<br>• Schriftsatz (Word)<br><i>anklicken zum Auswählen</i>';
  if (!$('block-menue').hidden && b.hidden) $('block-menue').hidden = true;
}
function kopfVorlage(t) {
  const hk = '<span class="hk" contenteditable="false">☐</span>';
  const zl = (k, w) => `<tr><td>${k}</td><td>${w}</td></tr>`;
  let h = `<h2>Terminsmitschrift</h2><table>`;
  h += zl('Gericht', esc([t.gericht, t.kammer].filter(Boolean).join(', ')) + (t.richter ? ' – ' + esc(t.richter) : ''));
  h += zl('Aktenzeichen', esc(t.az));
  if (t.kurz) h += zl('Sache', esc(t.kurz));
  h += zl('Termin', `${esc(t.wochentag)}, ${deDatum(t.datum)}, ${esc(t.zeit)} Uhr – ${esc(t.art)}`);
  h += zl('Ort', esc(t.ort));
  h += zl('Beginn / Ende', '…… Uhr / …… Uhr');
  h += `</table><h3>Erschienen</h3><table>`;
  if (t.klaeger) h += zl('Kläger', `${hk}${esc(t.klaeger)}`);
  if (t.klaegerAnwalt) h += zl('für den Kläger', `${hk}${esc(t.klaegerAnwalt)}`);
  if (t.beklagte) h += zl('Beklagte', `${hk}${esc(t.beklagte)}`);
  if (t.beklagteAnwalt) h += zl('für die Beklagte', `${hk}${esc(t.beklagteAnwalt)}`);
  h += zl('weitere', '…');
  h += `</table>`;
  if (t.zeugen?.length) {
    h += `<h3>Zeugen</h3><table>`;
    for (const w of t.zeugen) h += zl(esc(w.zeit) + ' Uhr', `${hk}<b>${esc(w.name)}</b><br><span class="klein">Beweisthema: ${esc(w.thema)}</span>`);
    h += `</table>`;
  }
  h += `<h3>Verlauf</h3><p><br></p>`;
  return h;
}
// Was gerade im Schreibblock liegt: Terminsmitschrift, Notiz zu einer Aufnahme, (bisheriger) Notizblock oder eine Notiz (Blatt mit Kopf)
let blockArt = { art: 'notizblock', schluessel: 'notizblock' };
const schreibFeld = () => (blockArt.art === 'notiz' ? $('ms-text') : $('ms-papier')) ?? $('ms-papier');
const standardTitel = (e) => 'Notiz vom ' + new Date(e.erstellt ?? Date.now()).toLocaleDateString('de-DE');
function notizStempel(e) {
  const t = new Date(e.erstellt ?? Date.now()), d = e.zu && dokument(e.zu.datei);
  return `erstellt am ${t.toLocaleDateString('de-DE')}, ${t.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` + (d ? ` · zu „${d.titel}“, S. ${e.zu.seite}` : '');
}
/** Kopf einer Notiz: Stempel „erstellt am“, Überschrift, Teilnehmer – im Schreibblock zum Ausfüllen, auf dem Blatt fest */
function notizKopfHtml(e, schreiben) {
  const teil = (e.teilnehmer ?? []).join(', ');
  if (!schreiben) return `<div class="ein-kopf"><div class="ein-stempel">${esc(notizStempel(e))}</div><div class="ein-titel">${esc(e.titel || standardTitel(e))}</div>${teil ? `<div class="ein-teil">Teilnehmer: ${esc(teil)}</div>` : ''}</div>`;
  return `<div class="ms-kopf" contenteditable="false"><div class="ms-stempel">${esc(notizStempel(e))}</div>
    <div class="ms-ueber"><div class="ms-ueber-feld"><input id="ms-ueberschrift" autocomplete="off" spellcheck="true" placeholder="Überschrift – z. B. Besprechungsnotiz" value="${esc(e.titel ?? '')}">
    <div class="ms-vorschlaege" id="ms-vorschlaege" hidden></div></div>
    <button type="button" id="ms-teilnehmer" title="Teilnehmer eintragen – z. B. bei einer Besprechungsnotiz: wer war dabei? Mit Vorschlägen aus der Akte.">👥 Teilnehmer</button></div>
    <div class="ms-teil" id="ms-teil-zeile" ${teil ? '' : 'hidden'}>Teilnehmer: ${esc(teil)}</div></div>`;
}
/** art: 'termin' | 'notizblock' | 'medium:<Datei>' | 'notiz-neu' | 'notiz:<id>' */
function oeffneBlock(art) {
  $('block-menue').hidden = true; schliesseKistePop();
  if (!$('mitschrift').hidden) sichereBlock();
  if (art === 'notiz-neu') {
    const cur = offen() && L.quelle?.art === 'dok' ? eintrag() : null;
    const e = { id: neueId(), kopf: true, entwurf: true, titel: '', html: '<p><br></p>', erstellt: new Date().toISOString() };
    if (cur?.art === 'pdf') e.zu = { datei: cur.datei, seite: cur.seite };
    einlagen().push(e); speichern(); art = 'notiz:' + e.id;
  }
  const papier = $('ms-papier');
  if (art.startsWith('notiz:')) {
    const e = einlagen().find((x) => x.id === art.slice(6)); if (!e) return;
    blockArt = { art: 'notiz', notiz: e };
    $('ms-titel').textContent = `Notiz – ${akte.name}`;
    papier.contentEditable = 'false';
    papier.innerHTML = notizKopfHtml(e, true) + '<div class="ms-text" id="ms-text" contenteditable="true" spellcheck="true"></div>';
    $('ms-text').innerHTML = e.html || '<p><br></p>'; bilderAuffrischen($('ms-text'));
    bindeNotizKopf(e);
  } else {
    const termin = art === 'termin' && akte.termin;
    const medium = art.startsWith('medium:') ? art.slice(7) : null;
    const k = termin ? 'termin-' + akte.termin.datum : medium ? 'medium-' + medium : 'notizblock';
    blockArt = { art: termin ? 'termin' : medium ? 'medium' : 'notizblock', schluessel: k, medium };
    const m = ((z().mitschriften ??= {})[k] ??= { html: termin ? kopfVorlage(akte.termin) : medium ? `<h2>Notizen zu „${esc(medium)}“</h2><p><br></p>` : '<h2>Notizen</h2><p><br></p>' });
    $('ms-titel').textContent = termin ? `Terminsmitschrift ${deDatum(akte.termin.datum)} – ${akte.name}` : medium ? `Notiz zur Aufnahme „${medium}“` : `Notizblock – ${akte.name}`;
    papier.contentEditable = 'true';
    papier.innerHTML = m.html;
  }
  $('mitschrift').hidden = false;
  zeichneMsKnoepfe();
  speichern();
  ordneFlaechen();
  const f = schreibFeld(); f.focus();
  const r = document.createRange(); r.selectNodeContents(f); r.collapse(false);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  if (blockArt.art === 'notiz' && !blockArt.notiz.titel) { $('ms-ueberschrift').focus(); $('ms-vorschlaege').zeige?.(); }
}
function bindeNotizKopf(e) {
  const feld = $('ms-ueberschrift'), liste = $('ms-vorschlaege');
  const zeige = (getippt) => {
    const w = getippt === true ? feld.value.trim().toLowerCase() : '';
    const alle = [...new Set([standardTitel(e), ...(einstellungen.notizTitel ?? []), 'Besprechungsnotiz', 'Telefonnotiz', 'Aktenvermerk'])];
    const passend = alle.filter((t) => !w || (t.toLowerCase() !== w && t.toLowerCase().includes(w))).slice(0, 10);
    liste.innerHTML = passend.length ? '<div class="ms-v-kopf">Überschrift wählen – oder selbst schreiben:</div>' + passend.map((t) => `<button type="button" data-t="${esc(t)}">${esc(t)}</button>`).join('') : '';
    liste.hidden = !passend.length;
    liste.querySelectorAll('button').forEach((b) => (b.onmousedown = (x) => { x.preventDefault(); feld.value = b.dataset.t; e.titel = b.dataset.t; speichern(); liste.hidden = true; $('ms-text').focus(); }));
  };
  liste.zeige = zeige;
  feld.addEventListener('focus', () => { zeige(); feld.select(); });
  feld.addEventListener('click', () => zeige());
  feld.addEventListener('input', () => { e.titel = feld.value; speichern(); zeige(true); });
  feld.addEventListener('blur', () => setTimeout(() => (liste.hidden = true), 150));
  feld.addEventListener('keydown', (x) => { if (x.key === 'Enter') { x.preventDefault(); liste.hidden = true; $('ms-text').focus(); } if (x.key === 'Escape') { x.stopPropagation(); liste.hidden = true; } });
  $('ms-teilnehmer').onclick = () => zeigeTeilnehmer(e);
}
/** Überschrift merken: wird bei künftigen Notizen vorgeschlagen (gilt für alle Akten) */
function merkeTitel(t) {
  t = (t ?? '').trim(); if (!t || /^Notiz vom /.test(t)) return;
  einstellungen.notizTitel = [t, ...(einstellungen.notizTitel ?? []).filter((x) => x !== t)].slice(0, 20);
  fetch('/api/einstellungen', { method: 'PUT', body: JSON.stringify(einstellungen) }).catch(() => {});
}
function sichereBlock() {
  if (blockArt.art === 'notiz') {
    const e = blockArt.notiz; if ($('ms-text')) e.html = $('ms-text').innerHTML;
    e.geaendert = new Date().toISOString();
  } else (z().mitschriften ??= {})[blockArt.schluessel] = { html: $('ms-papier').innerHTML, geaendert: new Date().toISOString() };
  speichern();
  $('ms-fuss').textContent = 'Gespeichert ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
}
function schliesseBlock() {
  sichereBlock(); schliesseKistePop();
  if (blockArt.art === 'notiz') {
    const e = blockArt.notiz; merkeTitel(e.titel);
    if (e.entwurf && !e.titel?.trim() && !textAusHtml(e.html) && !/<img/i.test(e.html) && !e.teilnehmer?.length) { z().einlagen = einlagen().filter((x) => x !== e); speichern(); }
  }
  $('mitschrift').hidden = true; ordneFlaechen();
  if (!offen()) zeichneTisch();
}
/** Knöpfe oben im Schreibblock: bei einer Notiz „Bild einfügen“, „Auf den Tisch legen“, „Als Einlegeblatt einlegen“ */
function zeichneMsKnoepfe() {
  let h = '';
  if (blockArt.art === 'notiz') {
    h += `<button type="button" data-befehl="bild" title="Bild einfügen: ein Foto, ein Standbild aus einem Video oder eine Stelle aus einer Tonaufnahme (mit der Zeit, an der die entscheidende Stelle ist)">🖼 Bild einfügen</button>`;
    h += `<button type="button" data-befehl="tisch" title="Diese Notiz als eigenes Blatt auf den Arbeitstisch legen. Von dort können Sie sie auf ein Dokument ziehen (dann wird sie dort eingelegt).">📄 Auf den Tisch legen</button>`;
    if (offen() && L.quelle?.art === 'dok') h += `<button type="button" data-befehl="einlegen-hier" title="Diese Notiz als Einlegeblatt in das offene Dokument legen – hinter die Seite, die Sie gerade lesen. Sie wird nicht mitgezählt.">📑 Als Einlegeblatt einlegen</button>`;
  } else h += `<button type="button" data-befehl="einlegen" title="Eine Kopie als eigenes Blatt auf den Arbeitstisch legen (Einlegeblatt)">📄 Als Blatt auf den Tisch</button>`;
  $('ms-extra').innerHTML = h;
  $('ms-zeitmarke').hidden = blockArt.art !== 'medium';
}
async function legeNotizAufTisch() {
  const e = blockArt.notiz; sichereBlock(); merkeTitel(e.titel);
  const war = e.in ? 'eingelegt' : e.entwurf ? 'neu' : e.teppich ? 'weg' : 'liegt';
  delete e.entwurf; delete e.in; delete e.teppich; delete e.x; delete e.y;
  $('mitschrift').hidden = true;
  if (offen() && L.quelle?.art === 'dok') { L.folge = folgeFuer(L.quelle); L.i = Math.min(L.i, L.folge.length - 1); }
  await sofortSpeichern();
  ordneFlaechen(); zeichneReiter(); zeichneTisch();
  zeigeMeldung(war === 'liegt' ? 'Die Notiz liegt schon auf dem Arbeitstisch.' : 'Die Notiz liegt jetzt als Blatt auf dem Arbeitstisch.');
}
function legeNotizEin() {
  const e = blockArt.notiz; sichereBlock(); merkeTitel(e.titel);
  delete e.entwurf; delete e.teppich;
  $('mitschrift').hidden = true; ordneFlaechen();
  legeEinHier(e);
  zeigeMeldung(`Die Notiz liegt jetzt als Einlegeblatt im Dokument${e.in ? ' hinter Seite ' + e.in.nach : ''}.`);
}

// --- Teilnehmer einer Notiz (Vorschläge: früher eingetragene und die Beteiligten aus dem Termin) ---
function zeigeZettelBei(anker, html) {
  const p = $('kiste-pop'); p.innerHTML = `<button type="button" class="kp-zu" title="Schließen">✕</button>` + html; p.hidden = false;
  p.querySelector('.kp-zu').onclick = schliesseKistePop;
  const r = anker.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
  p.style.top = Math.max(62, Math.min(innerHeight - h - 8, r.bottom + 8)) + 'px';
  return p;
}
function zeigeTeilnehmer(e) {
  const t = akte.termin ?? {};
  const ausTermin = [t.klaeger, t.klaegerAnwalt, t.beklagte, t.beklagteAnwalt, ...(t.zeugen ?? []).map((w) => w.name)].filter((n) => n && !/^[.…\s]*$/.test(n));
  const jetzt = e.teilnehmer ?? [];
  const vorrat = [...new Set([...(z().teilnehmerVorrat ?? []), ...ausTermin])].filter((n) => !jetzt.includes(n));
  let h = `<div class="kp-kopf">Teilnehmer</div><div class="kp-text">Ein Name je Zeile.${vorrat.length ? ' Vorschläge anklicken.' : ''}</div>
    <textarea id="tn-feld" rows="6" class="kp-feld">${esc(jetzt.join('\n'))}</textarea>`;
  if (vorrat.length) h += `<div class="kp-unterkopf">Vorschläge</div><div class="tn-vorschlaege">${vorrat.map((n) => `<button type="button" data-n="${esc(n)}">+ ${esc(n)}</button>`).join('')}</div>`;
  h += `<button type="button" class="kp-wahl kp-haupt" id="tn-ok">Übernehmen</button>`;
  const p = zeigeZettelBei($('ms-teilnehmer'), h);
  const feld = p.querySelector('#tn-feld'); feld.focus();
  p.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { feld.value = (feld.value.trim() ? feld.value.trim() + '\n' : '') + b.dataset.n; b.remove(); }));
  p.querySelector('#tn-ok').onclick = () => {
    e.teilnehmer = [...new Set(feld.value.split('\n').map((x) => x.trim()).filter(Boolean))];
    z().teilnehmerVorrat = [...new Set([...e.teilnehmer, ...(z().teilnehmerVorrat ?? [])])].slice(0, 60);
    const zeile = $('ms-teil-zeile'); zeile.textContent = 'Teilnehmer: ' + e.teilnehmer.join(', '); zeile.hidden = !e.teilnehmer.length;
    speichern(); schliesseKistePop(); $('ms-text')?.focus();
  };
}

// --- Bild einfügen: Foto, Standbild aus einem Video, Stelle einer Tonaufnahme ---
const bilderAuffrischen = (wurzel) => wurzel.querySelectorAll('img[data-datei]').forEach((i) => { i.src = medienUrl(i.dataset.datei); });
function setzeSchreibstelle() {
  const feld = schreibFeld(); feld.focus();
  if (letzteStelle && feld.contains(letzteStelle.startContainer)) { getSelection().removeAllRanges(); getSelection().addRange(letzteStelle); }
}
function fuegeBildEin(datei, unterschrift, zeit) {
  setzeSchreibstelle();
  const zm = zeit ? ` <span class="zeitmarke" contenteditable="false" data-datei="${esc(zeit.quelle)}" data-t="${zeit.t.toFixed(1)}" title="Anklicken: Video an dieser Stelle abspielen">⏱ ${zeitText(zeit.t)}</span>` : '';
  document.execCommand('insertHTML', false, `<figure class="ms-bild" contenteditable="false"><img data-datei="${esc(datei)}" src="${medienUrl(datei)}" alt=""><figcaption>${esc(unterschrift)}${zm}</figcaption></figure><p><br></p>`);
  sichereBlock();
}
const KASSETTE_SVG = '<svg viewBox="0 0 64 40" aria-hidden="true"><rect x="2" y="4" width="60" height="34" rx="4" fill="#3b3b3f"/><rect x="10" y="10" width="44" height="16" rx="3" fill="#d9d2c3"/><circle cx="22" cy="18" r="5" fill="#3b3b3f"/><circle cx="42" cy="18" r="5" fill="#3b3b3f"/><rect x="27" y="15" width="10" height="6" fill="#8a7b62"/></svg>';
function fuegeTonEin(datei, t) {
  setzeSchreibstelle();
  document.execCommand('insertHTML', false, `<div class="ms-ton" contenteditable="false" data-datei="${esc(datei)}">${KASSETTE_SVG}<span>Tonaufnahme „${esc(datei)}“ – entscheidende Stelle: <span class="zeitmarke" data-datei="${esc(datei)}" data-t="${t.toFixed(1)}" title="Anklicken: Aufnahme an dieser Stelle abspielen">⏱ ${zeitText(t)}</span></span></div><p><br></p>`);
  sichereBlock();
}
async function zeigeBildWahl(anker) {
  const liste = await (await fetch(`/api/medien?akte=${encodeURIComponent(akte.id)}`)).json();
  const gruppe = (titel, filter, zeichen) => { const l = liste.filter((m) => filter(m.datei)); return l.length ? `<div class="kp-unterkopf">${titel}</div>` + l.map((m) => `<button type="button" class="kp-wahl" data-d="${esc(m.datei)}">${zeichen} ${esc(m.datei)}</button>`).join('') : ''; };
  let h = `<div class="kp-kopf">Bild einfügen</div>
    <label class="kp-wahl kp-haupt bw-datei">📂 Foto vom Rechner wählen …<input type="file" accept="image/*" id="bw-datei" hidden></label>`;
  h += gruppe('Bilder', (d) => IST_BILD.test(d), '🖼') + gruppe('Videos – Standbild', (d) => !IST_BILD.test(d) && !IST_TON.test(d), '🎬') + gruppe('Tonaufnahmen – Stelle mit Zeit', (d) => IST_TON.test(d), '🎧');
  if (!liste.length) h += `<div class="kp-text">In dieser Akte gibt es noch keine Beweismittel. Ton, Video und Bilder einfach auf den Tisch ziehen – oder oben ein Foto wählen.</div>`;
  h += `<div id="bw-vorschau"></div>`;
  const p = zeigeZettelBei(anker, h);
  p.querySelector('#bw-datei').onchange = async (x) => {
    const f = x.target.files[0]; if (!f) return;
    arbeitet('Das Foto wird abgelegt …');
    try {
      const r = await fetch(`/api/medium?akte=${encodeURIComponent(akte.id)}&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f });
      const j = await r.json(); if (!r.ok) throw new Error(j.fehler);
      schliesseKistePop(); fuegeBildEin(j.datei, `Foto „${j.datei}“`);
    } catch (err) { alert('Das Foto konnte nicht abgelegt werden: ' + err.message); }
    arbeitet(null);
  };
  p.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => {
    const datei = b.dataset.d, url = medienUrl(datei), vs = p.querySelector('#bw-vorschau');
    p.querySelectorAll('[data-d]').forEach((x) => x.classList.toggle('an', x === b));
    if (IST_BILD.test(datei)) { schliesseKistePop(); fuegeBildEin(datei, `Bild „${datei}“`); return; }
    if (IST_TON.test(datei)) {
      vs.innerHTML = `<div class="kp-text">Zur entscheidenden Stelle spulen, dann einfügen:</div><audio controls preload="metadata" src="${url}" style="width:100%"></audio><button type="button" class="kp-wahl kp-haupt" id="bw-ok">Diese Stelle einfügen</button>`;
      vs.querySelector('#bw-ok').onclick = () => { const sp = vs.querySelector('audio'); sp.pause(); schliesseKistePop(); fuegeTonEin(datei, sp.currentTime); };
      return;
    }
    vs.innerHTML = `<div class="kp-text">Zur richtigen Stelle spulen, anhalten, dann einfügen:</div><video controls preload="metadata" src="${url}" style="width:100%;max-height:220px;background:#000"></video><button type="button" class="kp-wahl kp-haupt" id="bw-ok">Dieses Bild einfügen</button>`;
    vs.querySelector('#bw-ok').onclick = async () => {
      const sp = vs.querySelector('video'); sp.pause();
      if (!sp.videoWidth) { alert('Das Video ist noch nicht geladen.'); return; }
      const c = document.createElement('canvas'); c.width = sp.videoWidth; c.height = sp.videoHeight; c.getContext('2d').drawImage(sp, 0, 0);
      const bild = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
      const name = `Standbild ${datei.replace(/\.[^.]+$/, '')} bei ${zeitText(sp.currentTime).replace(/:/g, '.')}.jpg`;
      const r = await fetch(`/api/medium?akte=${encodeURIComponent(akte.id)}&name=${encodeURIComponent(name)}`, { method: 'POST', body: bild });
      const j = await r.json(); if (!r.ok) { alert('Das Standbild konnte nicht abgelegt werden: ' + j.fehler); return; }
      schliesseKistePop(); fuegeBildEin(j.datei, `Standbild aus „${datei}“`, { quelle: datei, t: sp.currentTime });
    };
  }));
}
// Schreibblock: Klick öffnet die Auswahl; ganz groß (klein und verschiebbar) mit der Maus verschieben
$('block').addEventListener('pointerdown', (e) => {
  const b = $('block'); if (!b.classList.contains('klein') || e.button !== 0) return;
  const r = b.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top, sx = e.clientX, sy = e.clientY;
  let gezogen = false; b.setPointerCapture(e.pointerId);
  const bew = (m) => {
    if (!gezogen && Math.hypot(m.clientX - sx, m.clientY - sy) < 5) return; gezogen = true;
    b.style.left = Math.max(4, Math.min(innerWidth - r.width - 4, m.clientX - dx)) + 'px'; b.style.top = Math.max(62, Math.min(innerHeight - r.height - 4, m.clientY - dy)) + 'px'; b.style.right = 'auto'; b.style.bottom = 'auto';
  };
  const los = () => { b.removeEventListener('pointermove', bew); b.removeEventListener('pointerup', los); if (gezogen) { b.dataset.gezogen = '1'; localStorage.setItem('blockLage-klein', JSON.stringify({ x: parseFloat(b.style.left), y: parseFloat(b.style.top) })); } };
  b.addEventListener('pointermove', bew); b.addEventListener('pointerup', los);
});
$('block').onclick = () => { const b = $('block'); if (b.dataset.gezogen) { delete b.dataset.gezogen; return; } zeigeMenue(); };

// ---------- Auswahl: Notiz, Terminsmitschrift, Schriftsatz (Word) ----------
async function zeigeMenue() {
  const m = $('block-menue'); const t = akte.termin;
  let h = '<div class="bm-kopf">Was möchten Sie schreiben?</div>';
  if (t) h += `<button type="button" class="bm-wahl" data-art="termin"><b>Terminsmitschrift</b><span>${esc(t.wochentag ?? '')} ${deDatum(t.datum)}, ${esc(t.zeit)} Uhr – Kopf schon ausgefüllt</span></button>`;
  h += `<button type="button" class="bm-wahl" data-art="notiz-neu"><b>Neue Notiz</b><span>mit Überschrift, Teilnehmern und Bildern – Stempel „erstellt am“${offen() ? ', neben dem Dokument' : ''}</span></button>`;
  const notizen = einlagen().filter((e) => e.kopf && !e.teppich).sort((a, b) => (b.geaendert ?? b.erstellt ?? '').localeCompare(a.geaendert ?? a.erstellt ?? ''));
  const alt = z().mitschriften?.notizblock && textAusHtml(z().mitschriften.notizblock.html).replace(/^Notizen\s*/, '').trim();
  if (notizen.length || alt) {
    const wo = (e) => (e.entwurf ? 'im Schreibblock' : e.in ? `eingelegt in „${dokument(e.in.datei)?.titel ?? ''}“` : 'liegt auf dem Arbeitstisch');
    const wann = (e) => new Date(e.geaendert ?? e.erstellt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    h += '<div class="bm-unterkopf">Ihre Notizen (anklicken öffnet)</div><div class="bm-notizen">' +
      notizen.map((e) => `<button type="button" class="bm-entwurf" data-art="notiz:${e.id}">${esc(e.titel || standardTitel(e))}<span>${esc(wo(e))} · ${wann(e)}</span></button>`).join('') +
      (alt ? `<button type="button" class="bm-entwurf" data-art="notizblock">Notizblock (bisherige Notizen)<span>${esc(alt.slice(0, 60))}</span></button>` : '') + '</div>';
  }
  h += `<div class="bm-wahl bm-ss"><b>Schriftsatz an das Gericht (Word)</b><span>Briefkopf, Gericht und Rubrum sind schon eingetragen</span>
        <div class="bm-zeile"><input id="bm-titel" placeholder="Überschrift, z. B. Klageerwiderung" maxlength="80">
        <button type="button" id="bm-anlegen" class="haupt">In Word anlegen</button></div>
        <div class="bm-zeile bm-claude-ss"><input id="bm-ss-thema" placeholder="… oder: Thema, das Claude entwerfen soll" maxlength="200">
        <button type="button" id="bm-ss-claude">⚖ Von Claude entwerfen</button></div>
        <span class="bm-hinweis">Claude wertet alles auf dem Tisch aus (Schriftsätze, Anlagen, Relation, Notizen, Exzerpt) und schreibt einen Entwurf in den Schriftsatz. Wird als Auftrag gesammelt und von einer Claude-Sitzung abgearbeitet.</span></div>`;
  h += `<label class="bm-daneben"><input type="checkbox" id="bm-nebeneinander" ${localStorage.getItem('wordDaneben') === 'ja' ? 'checked' : ''}> Word rechts neben den Tisch legen (Tisch links)</label>`;
  h += '<div id="bm-entwuerfe"></div><button type="button" class="bm-schliessen" id="bm-zu">Schließen</button>';
  m.innerHTML = h; m.hidden = false;
  const r = $('block').getBoundingClientRect();
  m.style.right = 'auto'; m.style.bottom = 'auto';
  m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + 'px';
  m.style.top = Math.max(62, r.top - m.offsetHeight - 12) + 'px';
  m.querySelectorAll('[data-art]').forEach((b) => (b.onclick = () => oeffneBlock(b.dataset.art)));
  $('bm-zu').onclick = () => (m.hidden = true);
  $('bm-anlegen').onclick = legeSchriftsatzAn;
  $('bm-titel').onkeydown = (e) => { if (e.key === 'Enter') legeSchriftsatzAn(); };
  $('bm-ss-claude').onclick = beauftrageSchriftsatz;
  $('bm-ss-thema').onkeydown = (e) => { if (e.key === 'Enter') beauftrageSchriftsatz(); };
  $('bm-nebeneinander').onchange = (e) => localStorage.setItem('wordDaneben', e.target.checked ? 'ja' : 'nein');
  zeigeEntwuerfe();
}
async function zeigeEntwuerfe() {
  const liste = await (await fetch(`/api/entwuerfe?akte=${encodeURIComponent(akte.id)}`)).json();
  if (!liste.length) { $('bm-entwuerfe').innerHTML = ''; return; }
  $('bm-entwuerfe').innerHTML = '<div class="bm-unterkopf">Ihre Schriftsätze zu dieser Akte (anklicken öffnet Word)</div>' +
    liste.map((e) => `<button type="button" class="bm-entwurf" data-datei="${esc(e.datei)}">${esc(e.datei.replace(/\.docx$/i, ''))}` +
      `<span>zuletzt geändert ${new Date(e.geaendert).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` +
      `${e.inArbeit ? ' · gerade in Word geöffnet' : ''}</span></button>`).join('');
  $('bm-entwuerfe').querySelectorAll('[data-datei]').forEach((b) => (b.onclick = async () => {
    await fetch(`/api/oeffnen?akte=${encodeURIComponent(akte.id)}&datei=${encodeURIComponent(b.dataset.datei)}`, { method: 'POST' });
    b.querySelector('span').textContent = 'wird in Word geöffnet …';
    if (localStorage.getItem('wordDaneben') === 'ja') legeWordDaneben(b.dataset.datei);
    setTimeout(() => ($('block-menue').hidden = true), 1500);
  }));
}
function legeWordDaneben(datei) {
  fetch(`/api/nebeneinander?datei=${encodeURIComponent(datei)}`, { method: 'POST' }).then((r) => r.json())
    .then((j) => { if (!j.ok) zeigeMeldung('Word konnte nicht daneben gelegt werden: ' + (j.fehler ?? 'Fenster nicht gefunden')); }).catch(() => {});
}
async function beauftrageSchriftsatz() {
  const thema = ($('bm-ss-thema').value.trim() || $('bm-titel').value.trim());
  if (!thema) { $('bm-ss-thema').focus(); return; }
  const btn = $('bm-ss-claude'); btn.disabled = true; btn.textContent = 'Auftrag gelegt ✓';
  const text = `Schriftsatz entwerfen: ${thema}. Alles auf dem Tisch auswerten (Schriftsätze, Anlagen, Relationstabelle, Notizen, Exzerpt) und einen Entwurf an das Gericht schreiben.`;
  try {
    await fetch('/api/auftrag', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, akte: akte.id }) });
    markiereClaudeKnopf();
  } catch { btn.textContent = 'Fehler'; btn.disabled = false; return; }
  setTimeout(() => ($('block-menue').hidden = true), 1400);
}
async function legeSchriftsatzAn() {
  const knopf = $('bm-anlegen'); knopf.disabled = true; knopf.textContent = 'Word öffnet …';
  const r = await (await fetch(`/api/schriftsatz?akte=${encodeURIComponent(akte.id)}&titel=${encodeURIComponent($('bm-titel').value)}`, { method: 'POST' })).json();
  knopf.textContent = r.datei ? 'Angelegt' : 'Fehler: ' + (r.fehler ?? '');
  if (r.datei && localStorage.getItem('wordDaneben') === 'ja') legeWordDaneben(r.datei);
  await zeigeEntwuerfe();
  setTimeout(() => ($('block-menue').hidden = true), 2500);
}
$('ms-zu').onclick = schliesseBlock;
$('ms-papier').addEventListener('input', (e) => { if (e.target.id !== 'ms-ueberschrift') sichereBlock(); });
let letzteStelle = null;
document.addEventListener('selectionchange', () => {
  const sel = getSelection();
  if (sel.rangeCount && schreibFeld().contains(sel.anchorNode)) letzteStelle = sel.getRangeAt(0).cloneRange();
});
$('ms-papier').addEventListener('click', (e) => {
  if (e.target.classList?.contains('hk')) { e.target.textContent = e.target.textContent === '☐' ? '☑' : '☐'; sichereBlock(); }
  const zm = e.target.closest?.('.zeitmarke'); // Stelle einer Aufnahme: anklicken springt dorthin
  if (zm) { e.preventDefault(); springeInAufnahme(zm.dataset.datei, Number(zm.dataset.t)); }
});
$('ms-knoepfe').addEventListener('mousedown', (e) => { if (e.target.closest('[data-befehl]')) e.preventDefault(); });
$('ms-knoepfe').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-befehl]'); if (!b) return;
  const c = b.dataset.befehl;
  if (c === 'drucken') { sichereBlock(); print(); return; }
  if (c === 'tisch') { legeNotizAufTisch(); return; }
  if (c === 'einlegen-hier') { legeNotizEin(); return; }
  if (c === 'bild') { zeigeBildWahl(b); return; }
  if (c === 'einlegen') {
    sichereBlock();
    const e = neuesEinlegeblatt($('ms-papier').innerHTML);
    if (offen() && L.quelle?.art === 'dok') { legeEinHier(e); zeigeMeldung('Die Mitschrift liegt jetzt als Einlegeblatt im Dokument.'); }
    else { zeichneTisch(); zeigeMeldung('Die Mitschrift liegt jetzt als eigenes Blatt auf dem Arbeitstisch. Auf ein Dokument ziehen = dort einlegen.'); }
    return;
  }
  const feld = schreibFeld();
  if (document.activeElement !== feld) setzeSchreibstelle();
  if (c === 'uhrzeit' || c === 'zeitmarke') {
    let n = getSelection().anchorNode;
    if (n === feld) n = n.childNodes[getSelection().anchorOffset - 1] ?? n;
    const blk = n && (n.nodeType === 1 ? n : n.parentElement)?.closest('p,div,li,h3');
    if (blk && blk !== feld && feld.contains(blk) && blk.textContent.trim()) document.execCommand('insertParagraph');
    if (c === 'uhrzeit') document.execCommand('insertText', false, new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr: ');
    else {
      const sp = aktuellerSpieler(); const t = sp ? sp.currentTime : 0;
      document.execCommand('insertHTML', false, `<span class="zeitmarke" contenteditable="false" data-datei="${esc(medienOffen?.datei ?? '')}" data-t="${t.toFixed(1)}" title="Anklicken: Aufnahme an dieser Stelle abspielen">⏱ ${zeitText(t)}</span>&nbsp;`);
    }
  } else if (c === 'h3') document.execCommand('formatBlock', false, 'h3');
  else document.execCommand(c);
  sichereBlock();
});
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (wegModus) { beendeWegModus(); return; }
  if (!$('mitschrift').hidden && !popZiel && $('kiste-pop').hidden) schliesseBlock(); else $('block-menue').hidden = true;
});

// ---------- Design: Tischfarbe und Aussehen der Werkzeugkiste (gilt auf allen Rechnern: Einstellung liegt bei den Akten) ----------
// Moderne Fassung: heller Standard. Die alte Standardfarbe (Grün) wird beim Laden auf den hellen Standard umgestellt;
// wer Grün weiter möchte, wählt es unten wieder aus. Alle Farben bleiben wählbar.
const TISCH_STD = '#e9edf1', TISCH_ALT_STD = '#2f5d3a';
const migrFarbe = (f) => (f && f.toLowerCase() === TISCH_ALT_STD ? TISCH_STD : f);
const TISCHFARBEN = [['#e9edf1', 'Hell'], ['#eef1f4', 'Nebel'], ['#e6ece7', 'Mint'], ['#e8ecf2', 'Stahl'],
  ['#2f5d3a', 'Grün'], ['#2c4a6b', 'Blau'], ['#4a4f57', 'Grau'], ['#6b4a2f', 'Holz']];
let einstellungen = { kiste: localStorage.getItem('kistenStil') || 'holz' };
function setzeFarbe(f) { document.documentElement.style.setProperty('--tischfarbe', f); localStorage.setItem('tischfarbe', f); }
setzeFarbe(migrFarbe(localStorage.getItem('tischfarbe')) || TISCH_STD);
fetch('/api/einstellungen').then((r) => r.json()).then((e) => {
  einstellungen = { ...einstellungen, ...e };
  if (e.tischfarbe) setzeFarbe(migrFarbe(e.tischfarbe));
  if (e.kiste) { localStorage.setItem('kistenStil', e.kiste); $('kiste').classList.toggle('schlicht', e.kiste === 'schlicht'); }
}).catch(() => {});
const sichereEinstellungen = () => fetch('/api/einstellungen', { method: 'PUT', body: JSON.stringify(einstellungen) }).catch(() => {});
function waehleFarbe(f) { setzeFarbe(f); einstellungen.tischfarbe = f; sichereEinstellungen(); zeichneDesign(); }
// ---------- Briefkopf für Schriftsätze (Paket zum Weitergeben, 14.12.2026) ----------
async function pruefeBriefkopf() {
  try { const { briefkopf } = await (await fetch('/api/briefkopf')).json(); if (!briefkopf && !localStorage.getItem('briefkopfSpaeter')) zeigeBriefkopf(null); } catch { /* Server nicht da */ }
}
async function zeigeBriefkopf(b) {
  if (b === undefined) { try { b = (await (await fetch('/api/briefkopf')).json()).briefkopf; } catch { b = null; } }
  const z = b?.zeilen ?? [];
  const titel = b?.titel ?? '';
  const [name, beruf] = titel.includes('|') ? titel.split('|').map((s) => s.trim()) : [titel, 'Rechtsanwalt'];
  const feld = (id, lab, wert, ph) => `<label class="bk-zeile">${lab}<input id="bk-${id}" value="${esc(wert ?? '')}" placeholder="${esc(ph)}"></label>`;
  let box = $('briefkopf');
  if (!box) { box = document.createElement('div'); box.id = 'briefkopf'; box.className = 'farbwahl briefkopf'; document.body.append(box); }
  box.innerHTML = `<div class="fw-titel">Ihr Briefkopf</div>
    <div class="holen-hinweis">Erscheint oben auf jedem Schriftsatz, den Sie hier anlegen, und hilft, Ihre eigenen Schriftsätze in einer Akte zu erkennen (grün).
    Bleibt auf diesem Rechner; Sie können ihn jederzeit unter „Design“ ändern.</div>
    ${feld('name', 'Name', name, 'z. B. Dr. Max Muster')}${feld('beruf', 'Beruf', beruf || 'Rechtsanwalt', 'Rechtsanwalt')}
    ${feld('kanzlei', 'Kanzlei', z[0], 'z. B. Kanzlei Muster')}${feld('strasse', 'Straße', z[2], 'Musterstraße 1')}
    ${feld('ort', 'PLZ Ort', z[3], '12345 Musterstadt')}${feld('tel', 'Telefon', (z[4] ?? '').replace(/^Telefon:\s*/, ''), '')}
    ${feld('mail', 'E-Mail', (z[5] ?? '').replace(/^E-Mail:\s*/, ''), '')}
    <div class="bk-knoepfe"><button type="button" id="bk-spaeter">Später</button><button type="button" id="bk-ok" class="holen-los">Speichern</button></div>`;
  box.hidden = false;
  $('bk-spaeter').onclick = () => { localStorage.setItem('briefkopfSpaeter', '1'); box.hidden = true; };
  $('bk-ok').onclick = async () => {
    const v = (id) => $('bk-' + id).value.trim();
    if (!v('name')) { $('bk-name').focus(); return; }
    const zeilen = [v('kanzlei'), '', v('strasse'), v('ort'), v('tel') ? 'Telefon: ' + v('tel') : '', v('mail') ? 'E-Mail: ' + v('mail') : ''];
    await fetch('/api/briefkopf', { method: 'PUT', body: JSON.stringify({ titel: `${v('name')} | ${v('beruf') || 'Rechtsanwalt'}`, zeilen }) });
    box.hidden = true; zeigeMeldung('Briefkopf gespeichert.');
  };
}
function zeichneDesign() {
  const jetzt = getComputedStyle(document.documentElement).getPropertyValue('--tischfarbe').trim().toLowerCase();
  const istHell = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(h); if (!m) return false; const z = parseInt(m[1], 16); return (0.299 * ((z >> 16) & 255) + 0.587 * ((z >> 8) & 255) + 0.114 * (z & 255)) > 150; };
  $('fw-felder').innerHTML = TISCHFARBEN.map(([f, n]) => `<button type="button" data-f="${f}" style="background:${f};color:${istHell(f) ? '#2b2418' : '#fff'};text-shadow:${istHell(f) ? 'none' : '0 1px 2px rgba(0,0,0,.45)'}" class="${f === jetzt ? 'an' : ''}">${n}</button>`).join('');
  $('fw-felder').querySelectorAll('button').forEach((b) => (b.onclick = () => waehleFarbe(b.dataset.f)));
  $('fw-briefkopf').onclick = () => { $('design').hidden = true; zeigeBriefkopf(); };
  $('fw-eigen').value = /^#[0-9a-f]{6}$/.test(jetzt) ? jetzt : TISCH_STD;
  for (const b of $('fw-kiste').children) b.classList.toggle('an', b.dataset.k === (einstellungen.kiste ?? 'holz'));
}
$('fw-eigen').oninput = (e) => waehleFarbe(e.target.value);
for (const b of $('fw-kiste').children) b.onclick = () => {
  einstellungen.kiste = b.dataset.k; localStorage.setItem('kistenStil', b.dataset.k); sichereEinstellungen();
  baueKiste(); zeichneDesign();
};
$('design-knopf').onclick = () => { const d = $('design'); d.hidden = !d.hidden; if (!d.hidden) zeichneDesign(); };
async function oeffneWord(name) {
  const r = await fetch(`/api/oeffnen?akte=${encodeURIComponent(akte.id)}&datei=${encodeURIComponent(name)}`, { method: 'POST' });
  zeigeMeldung(r.ok ? 'Word öffnet sich. Nach dem Speichern zeigt das Blatt den neuen Stand (nach etwa einer Minute).' : 'Die Word-Datei wurde nicht gefunden.');
}
// ---------- Akte aus RA-MICRO holen (14.12.2026) ----------
$('holen-knopf').onclick = () => {
  const h = $('holen'); h.hidden = !h.hidden; if (h.hidden) return;
  const nr = /^(\d{1,4})[-_/](\d{2})(?![\d-])/.exec(akte?.id ?? '');
  if (!$('holen-az').value && nr) $('holen-az').value = `${nr[1]}/${nr[2]}`;
  holenZuruecksetzen(); $('holen-az').focus(); $('holen-az').select();
  if (AZ_FERTIG.test($('holen-az').value.trim())) zeigeHolenOrdner($('holen-az').value.trim());
};
// Hans 14.12.: Ordner gleich beim Aktenzeichen wählen – sobald ein vollständiges Aktenzeichen dasteht, erscheinen die Ordner
const AZ_FERTIG = /^\d{1,4}\s*[/-]\s*\d{2}(\d{2})?$/;
let holenUhr = 0;
async function zeigeHolenOrdner(az) {
  const k = $('holen-los');
  k.textContent = 'RA-MICRO wird gelesen …'; $('holen-ergebnis').innerHTML = '';
  $('holen-ordner').innerHTML = '<div class="ho-kopf">Ordner der Akte werden gelesen …</div>';
  const r = await (await fetch('/api/ramicro/ordner?az=' + encodeURIComponent(az))).json();
  if ($('holen-az').value.trim() !== az) return; // inzwischen weitergetippt
  if (typeof r.fehler === 'string') { $('holen-ordner').innerHTML = ''; $('holen-ergebnis').innerHTML = `<span class="f">${esc(r.fehler)}</span>`; k.textContent = 'Ordner zeigen'; return; }
  const voll = r.ordner.filter((o) => o.dokumente);
  const prozess = voll.find((o) => o.name === 'Prozessteil');
  // vorangekreuzt: der Prozessteil; ist er leer, alle Ordner mit Dokumenten
  const vorwahl = (o) => o.dokumente && (prozess ? o === prozess : true);
  let h = `<div class="ho-kopf"><b>${esc(r.akte.nummer)}</b> ${esc(r.akte.kurz ?? '')} – welche Ordner? <a href="#" id="ho-alle">alle ankreuzen</a></div>`;
  for (const o of r.ordner) {
    const leer = !o.dokumente;
    h += `<label class="ho-zeile${leer ? ' leer' : ''}"><input type="checkbox" value="${esc(o.name)}"${leer ? ' disabled' : ''}${vorwahl(o) ? ' checked' : ''}>`;
    h += `<span>${esc(o.name)}</span><i>${o.dokumente ? o.dokumente + ' Dok.' : 'leer'}${o.liegt ? ' · liegt schon auf dem Tisch' : ''}</i></label>`;
  }
  $('holen-ordner').innerHTML = h; holenOrdnerFuer = az; k.textContent = 'Angekreuzte Ordner holen';
  $('ho-alle').onclick = (e) => { e.preventDefault(); for (const c of $('holen-ordner').querySelectorAll('input:not(:disabled)')) c.checked = true; };
}
// Schritt 1: Aktenzeichen → Ordnerliste aus RA-MICRO (mit Zahl der Dokumente); Schritt 2: angekreuzte Ordner holen
let holenOrdnerFuer = '';
function holenZuruecksetzen() { holenOrdnerFuer = ''; $('holen-ordner').innerHTML = ''; $('holen-ergebnis').innerHTML = ''; $('holen-los').textContent = 'Ordner zeigen'; }
$('holen-az').oninput = () => {
  holenZuruecksetzen(); clearTimeout(holenUhr);
  const az = $('holen-az').value.trim();
  if (AZ_FERTIG.test(az)) holenUhr = setTimeout(() => zeigeHolenOrdner(az).catch((e) => { $('holen-ergebnis').innerHTML = `<span class="f">${esc(e.message)}</span>`; }), 500);
};
$('holen-az').onkeydown = (e) => { if (e.key === 'Enter') $('holen-los').click(); };
$('holen-los').onclick = async () => {
  const az = $('holen-az').value.trim(); if (!az) return;
  const k = $('holen-los'); k.disabled = true;
  try {
    if (holenOrdnerFuer !== az) { await zeigeHolenOrdner(az); return; }
    const ordner = [...$('holen-ordner').querySelectorAll('input:checked')].map((c) => c.value);
    if (!ordner.length) { $('holen-ergebnis').innerHTML = '<span class="f">Bitte mindestens einen Ordner ankreuzen.</span>'; return; }
    k.textContent = 'Wird geholt …';
    $('holen-ergebnis').textContent = 'RA-MICRO wird gelesen, Word-Dateien werden in PDF umgewandelt – das dauert etwas.';
    const r = await (await fetch('/api/ramicro/holen', { method: 'POST', body: JSON.stringify({ az, ordner }) })).json();
    if (typeof r.fehler === 'string') { $('holen-ergebnis').innerHTML = `<span class="f">${esc(r.fehler)}</span>`; return; }
    const zeilen = (r.ergebnisse ?? [r]).map((e) => {
      if (!e.ok) return `<span class="f">${esc(e.ordnerName)}: ${esc(e.fehler)}</span>`;
      let t = `<b>${esc(e.ordnerName ?? 'Prozessteil')}</b>: ` + (e.neueAkte ? `neuer Tisch mit ${e.neu.length} Dokumenten.`
        : e.neu.length ? `${e.neu.length} neue${e.neu.length > 1 ? '' : 's'} Dokument${e.neu.length > 1 ? 'e' : ''} (mit NEU-Marke).` : 'nichts Neues – alles liegt schon da.');
      if (e.fehler?.length) t += `<br><span class="f">Nicht geholt: ${e.fehler.map(esc).join('; ')}</span>`;
      return t;
    });
    $('holen-ergebnis').innerHTML = zeilen.join('<br>');
    holenOrdnerFuer = ''; k.textContent = 'Ordner zeigen';
    await ladeAktenliste(r.id);
  } catch (e) { $('holen-ergebnis').innerHTML = `<span class="f">${esc(e.message)}</span>`; }
  finally { k.disabled = false; if (k.textContent.endsWith('…')) k.textContent = holenOrdnerFuer ? 'Angekreuzte Ordner holen' : 'Ordner zeigen'; }
};
function legeNebenKiste(el) {
  const k = $('kiste').getBoundingClientRect();
  el.style.right = 'auto'; el.style.left = Math.max(8, k.left - el.offsetWidth - 12) + 'px'; el.style.top = Math.max(62, k.top) + 'px';
}

// ---------- Zettel neben der Kiste: Erklärung mit Knöpfen (Akte als Buch, Unwichtig) ----------
function zeigeZettel(html, fest = false) {
  const z2 = $('zettel');
  z2.innerHTML = `<button type="button" class="zettel-zu" title="Schließen">✕</button>` + html; z2.hidden = false;
  z2.dataset.fest = fest ? '1' : '';
  z2.querySelector('.zettel-zu').onclick = () => (wegModus ? beendeWegModus() : schliesseZettel());
  legeNebenKiste(z2);
  return z2;
}
function schliesseZettel() { $('zettel').hidden = true; }
function zeigeBuchZettel() {
  $('mitnehmen-info').hidden = true; if (wegModus) beendeWegModus();
  const ex = aktiverTisch === EXZERPT, nEx = exzerpt().filter((x) => dokument(x.datei)).length;
  let h = `<b>${ex ? 'Exzerpt als Buch' : 'Akte als Buch'}</b>`;
  h += ex ? 'Alle Seiten des Exzerpts werden zu einer einzigen PDF-Datei zusammengefügt – jede mit ihrem Stempel (Dokument, Seite, Blatt) und mit Ihren Markierungen und Haftnotizen.'
    : 'Alle Dokumente dieser Akte werden wieder zu einer einzigen PDF-Datei zusammengefügt: jeder Schriftsatz mit seinen Anlagen. Mit dabei ist alles, was Sie bearbeitet haben – Markierungen, Haftnotizen, Lesezeichen (als Inhaltsverzeichnis links im PDF-Programm), eingelegte Blätter und Blattzahlen. Was unter „Unwichtig“ liegt, bleibt draußen.';
  h += '<br><br>Die Datei kommt in den Aktenordner unter „Ausgabe“ und öffnet sich von selbst. Die Blätter auf dem Tisch bleiben, wie sie sind.';
  h += `<div class="zettel-knoepfe"><button type="button" class="haupt" id="zb-los">${ex ? 'Exzerpt' : 'Akte'} als Buch erstellen</button>${!ex && nEx ? `<button type="button" id="zb-exz">Exzerpt als Buch (${nEx} Seite${nEx > 1 ? 'n' : ''})</button>` : ''}</div>`;
  const z2 = zeigeZettel(h);
  z2.querySelector('#zb-los').onclick = () => { schliesseZettel(); gibBuchAus(ex ? 'exzerpt' : 'akte'); };
  z2.querySelector('#zb-exz')?.addEventListener('click', () => { schliesseZettel(); gibBuchAus('exzerpt'); });
}
function starteWegModus() {
  $('mitnehmen-info').hidden = true;
  wegModus = true; document.body.classList.add('weg-modus'); $('k-unwichtig')?.classList.add('an');
  const z2 = zeigeZettel(`<b>Unwichtiges zur Seite legen</b>Klicken Sie jetzt nacheinander auf die Dokumente, die Sie nicht brauchen. Jedes wandert sofort auf die Ebene „Unwichtig“ (Reiter oben rechts).<br><br>Nichts wird gelöscht – dort holen Sie ein Blatt mit ↩ zurück. Sie können ein Blatt auch auf den Knopf „Unwichtig“ ziehen.
    <div class="zettel-knoepfe"><button type="button" class="haupt" id="zw-fertig">Fertig</button></div>`, true);
  z2.querySelector('#zw-fertig').onclick = beendeWegModus;
}
function beendeWegModus() { wegModus = false; document.body.classList.remove('weg-modus'); $('k-unwichtig')?.classList.remove('an'); schliesseZettel(); }

// ---------- Erklärfenster: kleines Fenster über einem Knopf, sobald die Maus kurz darauf ruht ----------
const TIPP_BEREICH = '.kiste, .ms-leiste, .ms-kopf, .umschalter, .leiste, .leser-kopf, .geraete, .block-menue, .zettel, .kiste-pop, .schnell, .farbwahl, .haft-rand, .haft-band';
let tippTimer = null, tippEl = null;
function versteckeTipp() { clearTimeout(tippTimer); tippEl = null; const t = $('tipp'); if (t) t.hidden = true; }
document.addEventListener('pointerover', (e) => {
  const el = e.target.closest?.('[title], [data-tip]');
  const ok = el && el.closest(TIPP_BEREICH);
  if (ok && el === tippEl) return;
  versteckeTipp();
  if (!ok) return;
  if (el.title) { el.dataset.tip = el.title; el.removeAttribute('title'); }
  if (!el.dataset.tip) return;
  tippEl = el;
  tippTimer = setTimeout(() => {
    if (!el.isConnected || tippEl !== el) return;
    let t = $('tipp'); if (!t) { t = document.createElement('div'); t.id = 'tipp'; t.className = 'tipp'; document.body.append(t); }
    t.textContent = el.dataset.tip; t.hidden = false;
    const r = el.getBoundingClientRect(), w = t.offsetWidth, h = t.offsetHeight;
    const x = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    let y = r.top - h - 10, unten = false; if (y < 8) { y = r.bottom + 10; unten = true; }
    t.style.left = x + 'px'; t.style.top = y + 'px'; t.classList.toggle('unten', unten);
    t.style.setProperty('--pfeil', Math.max(12, Math.min(w - 12, r.left + r.width / 2 - x)) + 'px');
  }, 450);
});
document.addEventListener('pointerdown', versteckeTipp, true);
addEventListener('scroll', versteckeTipp, true);

// ---------- Für den Termin mitnehmen ----------
function zeigeMitnehmenKnopf() {
  const b = $('mitnehmen'); if (!b) return;
  const an = !!(akte && z().mitnehmen);
  b.classList.toggle('an', an);
  b.querySelector('span').textContent = an ? 'Wird mitgenommen' : 'Mitnehmen';
}
async function zeigeMitnehmenInfo() {
  const box = $('mitnehmen-info'); const an = !!z().mitnehmen;
  let h = `<b>${an ? 'Diese Akte wird mitgenommen' : 'Akte für einen Termin mitnehmen?'}</b>`;
  if (!an) h += 'Dann holt der Laptop diese Akte auf seine Festplatte, sobald er im Kanzleinetz ist (spätestens mit der Sicherung um 10 bzw. 16 Uhr). Im Gericht ist sie dann auch ohne Internet da – mit allem, was Sie hier geordnet haben. Was Sie unterwegs schreiben, bringt der Laptop im Büro von selbst zurück.<br><button type="button" id="mn-an">Ja, mitnehmen</button>';
  else {
    const antwort = await (await fetch(`/api/mitnehmen?akte=${encodeURIComponent(akte.id)}`)).json();
    const staende = antwort.staende ?? antwort;
    const zeitVon = (t) => t ? new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    for (const s of staende.filter((s) => !s.hier || antwort.rolle === 'laptop')) {
      if (s.name === 'Kanzleirechner' && antwort.rolle !== 'laptop') continue;
      h += s.fertig ? `<div class="ok">✔ ${esc(s.name)}: fertig für unterwegs (${s.dateien} Dateien, Stand ${zeitVon(s.geprueft)})</div>`
        : s.fehlt ? `<div class="wartet">… ${esc(s.name)}: noch nicht geholt – er muss eingeschaltet und im Kanzleinetz sein</div>`
        : `<div class="wartet">… ${esc(s.name)}: holt gerade (${s.fehlend} von ${s.dateien} Dateien fehlen noch)</div>`;
    }
    if (antwort.rolle !== 'laptop' && !staende.some((s) => !s.hier)) h += '<div class="wartet">Der Laptop hat sich noch nicht gemeldet. Er holt die Akte, sobald er eingeschaltet und im Kanzleinetz ist.</div>';
    if (antwort.rolle === 'laptop' && antwort.letzterAbgleich) {
      const l = antwort.letzterAbgleich;
      h += `<div class="${l.quelle === 'kanzleinetz' ? 'ok' : 'wartet'}">${l.quelle === 'kanzleinetz' ? '✔ Mit dem Kanzleirechner abgeglichen' : l.quelle === 'spiegel' ? 'Nicht im Kanzleinetz – Stand aus der letzten Sicherung' : 'Nicht im Kanzleinetz'} (${zeitVon(l.zeit)}). Was Sie hier schreiben, geht im Büro von selbst zum Kanzleirechner.</div>`;
    }
    h += '<button type="button" id="mn-aus">Nicht mehr mitnehmen</button>';
  }
  box.innerHTML = h; box.hidden = false; legeNebenKiste(box);
  const setze = (wert) => { if (wert) z().mitnehmen = true; else delete z().mitnehmen; speichern(); zeigeMitnehmenKnopf(); setTimeout(zeigeMitnehmenInfo, 300); };
  $('mn-an')?.addEventListener('click', () => setze(true));
  $('mn-aus')?.addEventListener('click', () => setze(false));
}
document.addEventListener('mousedown', (e) => {
  for (const id of ['design', 'mitnehmen-info', 'holen']) if (!$(id).hidden && !$(id).contains(e.target) && !e.target.closest('#design-knopf,#mitnehmen,#holen-knopf')) $(id).hidden = true;
  const zt = $('zettel');
  if (!zt.hidden && !zt.dataset.fest && !zt.contains(e.target) && !e.target.closest('#k-buch')) schliesseZettel();
  if (!$('kiste-pop').hidden && !$('kiste-pop').contains(e.target) && !$('kiste').contains(e.target) && !e.target.closest('.lseite')) schliesseKistePop();
});

// ---------- Eingang: PDFs, die lose in den Akten-Ordner gelegt wurden (z. B. aus RA-MICRO nachgereicht) ----------
let eingangStand = '', eingangGesehen = 0, eingangGesehen0 = false;
async function pruefeEingang() {
  let liste = [], erledigt = [];
  try { const a = await (await fetch('/api/eingang')).json(); liste = a.offen; erledigt = a.erledigt; } catch { return; }
  const neuSeit = erledigt.filter((x) => x.zeit > eingangGesehen); if (erledigt.length) eingangGesehen = Math.max(eingangGesehen, ...erledigt.map((x) => x.zeit));
  if (neuSeit.length && eingangGesehen0 && !offen()) {
    const neueAkte = neuSeit.find((x) => x.neueAkte);
    if (neueAkte) { await ladeAktenliste(neueAkte.akte); return; }
    if (akte && neuSeit.some((x) => x.akte === akte.id)) { await oeffneAkte(akte.id); return; }
  }
  eingangGesehen0 = true;
  const box = $('eingang');
  const stand = JSON.stringify(liste) + (akte?.id ?? '');
  if (stand === eingangStand) return; eingangStand = stand;
  if (!liste.length) { box.hidden = true; return; }
  const akten = [...$('akte').options].map((o) => ({ id: o.value, name: o.text }));
  let h = '<b>Neu im Akten-Ordner</b>';
  liste.forEach((e, i) => {
    const vorschlag = e.passend[0] ?? akte?.id ?? null;
    const was = e.teile > 1 ? `${e.seiten} Seiten, ${e.teile} Teile` : `${e.seiten} Seite${e.seiten === 1 ? '' : 'n'}`;
    h += `<div class="eg-zeile"><span class="eg-name">${esc(e.datei)}</span> <span class="eg-was">(${was})</span><br>`;
    if (akten.length) {
      h += `<select data-i="${i}" class="eg-akte">${akten.map((a) => `<option value="${esc(a.id)}"${a.id === vorschlag ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`;
      h += `<button type="button" data-i="${i}" data-wie="akte" class="${e.vorschlag === 'akte' ? 'haupt' : ''}">In diese Akte legen</button>`;
    }
    h += `<button type="button" data-i="${i}" data-wie="neu" class="${e.vorschlag === 'neu' || !akten.length ? 'haupt' : ''}">Als neue Akte</button></div>`;
  });
  box.innerHTML = h; box.hidden = false;
  box.querySelectorAll('button').forEach((b) => b.onclick = async () => {
    const e = liste[b.dataset.i];
    const ziel = b.dataset.wie === 'neu' ? 'neu' : box.querySelector(`select[data-i="${b.dataset.i}"]`).value;
    arbeitet(`„${e.datei}“ wird ${ziel === 'neu' ? 'als neue Akte angelegt' : 'in die Akte gelegt'} …`);
    try {
      const r = await fetch(`/api/eingang?datei=${encodeURIComponent(e.datei)}&ziel=${encodeURIComponent(ziel)}`, { method: 'POST' });
      const j = await r.json(); if (!r.ok) throw new Error(j.fehler);
      eingangStand = '';
      if (ziel !== 'neu' && akte) localStorage.setItem('akte', j.akte);
      await ladeAktenliste(j.akte);
    } catch (err) { alert('Das hat nicht geklappt: ' + err.message); }
    arbeitet(null);
  });
}
setInterval(pruefeEingang, 10000);
addEventListener('focus', pruefeEingang);

// ---------- Kasten „Aufgaben“ (14.12.2026): Hans schreibt oder diktiert Aufgaben für das Juristen-Team ----------
// Liegt über „Ton“ und „Video & Bild“ auf dem Arbeitstisch. Eine Claude-Sitzung startet von selbst und arbeitet sie ab;
// Rückfragen kommen per E-Mail aufs Handy und stehen hier mit Antwortfeld. Auf anderen Ebenen: dasselbe als bewegliches Feld (#claude).
let auftraege = [], claudeOffen = false;
const AUFTRAG_STATUS = { 'offen': '⏳ wartet', get 'in Arbeit'() { return OHNE_RAMICRO ? '⚙ Claude arbeitet' : '⚙ Juristen-Team arbeitet'; }, 'rueckfrage': '❓ Rückfrage an Sie', 'erledigt': '✓ erledigt', 'abgelehnt': '⨯ nicht gemacht' };
const SPRACHE = window.SpeechRecognition || window.webkitSpeechRecognition;
function zeigeClaude() {
  if (!$('geraete').hidden && $('auf-text')) { $('auf-text').focus(); $('aufgaben').classList.add('blinken'); setTimeout(() => $('aufgaben').classList.remove('blinken'), 900); return; }
  claudeOffen = true; zeichneClaude(); pruefeAuftraege();
}
function schliesseClaude() { claudeOffen = false; $('claude').hidden = true; }
const zeitKurz = (z) => new Date(z).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function auftragListe() {
  // auf dem Tisch: nur die Aufgaben dieser Akte; ohne Akte alle
  return auftraege.filter((a) => !akte || a.akte === akte.id || (!a.akte && a.status !== 'erledigt'));
}
function auftragHtml(a) {
  const kl = { erledigt: 'fertig', abgelehnt: 'abgelehnt', 'in Arbeit': 'arbeit', rueckfrage: 'frage' }[a.status] ?? 'offen';
  let h = `<div class="cl-zeile cl-${kl}">`;
  h += `<div class="cl-stat">${AUFTRAG_STATUS[a.status] ?? esc(a.status)}<span class="cl-zeit"> · ${zeitKurz(a.zeit)}</span>`;
  if (a.status === 'offen' || a.status === 'rueckfrage') h += `<button type="button" class="cl-weg" data-id="${esc(a.id)}" title="Aufgabe zurückziehen">✕</button>`;
  h += `</div><div class="cl-text">${esc(a.text)}</div>`;
  // Verlauf: jede Rückfrage und jede Antwort von Hans in zeitlicher Folge
  const verlauf = [...(a.verlauf ?? []).map((v) => ({ zeit: v.zeit, frage: v.frage })), ...(a.antworten ?? []).map((v) => ({ zeit: v.zeit, antwort: v.text, quelle: v.quelle }))]
    .sort((x, y) => x.zeit.localeCompare(y.zeit));
  if (!a.verlauf && a.rueckfrage) verlauf.unshift({ zeit: a.rueckfrage.zeit, frage: a.rueckfrage.frage });
  for (const v of verlauf) {
    if (v.frage) h += `<div class="cl-frage"><b>Frage:</b> ${esc(v.frage)}</div>`;
    else h += `<div class="cl-hans"><b>Ihre Antwort${v.quelle === 'e-mail' ? ' (E-Mail)' : v.quelle === 'diktat' ? ' (Diktat)' : ''}:</b> ${esc(v.antwort)}</div>`;
  }
  if (a.status === 'rueckfrage') {
    const r = a.rueckfrage ?? {};
    h += `<div class="cl-mailstand">${r.gemailt ? '📱 Per E-Mail aufs Handy geschickt – Sie können dort antworten oder hier:' : r.mailFehler ? '⚠ E-Mail ging nicht raus (' + esc(r.mailFehler) + ') – bitte hier antworten:' : 'Bitte hier antworten:'}</div>`;
    h += `<div class="cl-antwortfeld"><textarea id="ant-${esc(a.id)}" rows="2" placeholder="Ihre Antwort …"></textarea>`;
    h += `<button type="button" class="haupt cl-antworten" data-id="${esc(a.id)}">Antworten</button></div>`;
  }
  if (a.antwort) h += `<div class="cl-antwort">${esc(a.antwort)}</div>`;
  return h + `</div>`;
}
/** Eingabe (Textfeld, Diktieren, Abschicken) + Liste in einen Behälter zeichnen; vid = Vorsilbe der Element-Kennungen */
function zeichneAufgabenIn(box, vid, mitKopf) {
  // Eingaben retten (die Liste wird alle 10 s neu gezeichnet)
  const merk = {}; box.querySelectorAll('textarea').forEach((t) => { merk[t.id] = t.value; });
  const fokus = document.activeElement && box.contains(document.activeElement) ? document.activeElement.id : null;
  const liste = auftragListe();
  let h = mitKopf ? `<div class="cl-kopf" id="cl-griff"><b>Aufgaben an ${TEAM()}</b><button type="button" id="cl-zu" title="Schließen">✕</button></div>`
    : `<div class="auf-kopf"><b>Aufgaben</b><span>an ${TEAM()}</span></div>`;
  h += `<div class="cl-eingabe"><textarea id="${vid}-text" rows="2" placeholder="Aufgabe schreiben oder diktieren … z. B. „Erstelle eine relationstechnische Synapse“"></textarea></div>`;
  h += `<div class="auf-knoepfe">`;
  if (SPRACHE) h += `<button type="button" class="auf-mikro" id="${vid}-mikro" title="Diktieren: anklicken, sprechen, nochmal anklicken zum Beenden. Hinweis: Edge schickt die Sprache dafür an Microsoft (Internet), um sie in Text umzuwandeln.">🎤 Diktieren</button>`;
  h += `<button type="button" id="${vid}-ab" class="haupt">Abschicken</button></div>`;
  h += `<div class="cl-liste">`;
  if (!liste.length) h += `<div class="cl-leer">Noch keine Aufgaben${akte ? ' zu dieser Akte' : ''}. ${OHNE_RAMICRO ? 'Claude arbeitet sie ab, wenn Sie in der Claude-App „Aufgaben vom RAM-Desk abarbeiten“ schreiben. Rückfragen stehen hier.' : 'Rückfragen des Juristen-Teams kommen per E-Mail aufs Handy und stehen hier.'}</div>`;
  for (const a of liste) h += auftragHtml(a);
  h += `</div>`;
  box.innerHTML = h; box.dataset.akte = akte?.id ?? '';
  for (const [id, v] of Object.entries(merk)) { const t = document.getElementById(id); if (t && box.contains(t)) t.value = v; }
  if (fokus && document.getElementById(fokus)) document.getElementById(fokus).focus();
  const feld = $(vid + '-text');
  const senden = async () => {
    const t = feld.value.trim(); if (!t) return;
    $(vid + '-ab').disabled = true;
    try {
      const r = await fetch('/api/auftrag', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t, akte: akte?.id ?? null, quelle: feld.dataset.diktiert ? 'diktat' : 'kasten' }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.fehler);
      feld.value = ''; delete feld.dataset.diktiert; await pruefeAuftraege(true);
    } catch (err) { alert('Das hat nicht geklappt: ' + err.message); }
    const ab = $(vid + '-ab'); if (ab) ab.disabled = false;
  };
  $(vid + '-ab').onclick = senden;
  feld.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); senden(); } };
  if (SPRACHE) $(vid + '-mikro').onclick = () => diktiere(feld, $(vid + '-mikro'));
  box.querySelectorAll('.cl-weg').forEach((b) => b.onclick = async () => {
    if (!confirm('Diese Aufgabe zurückziehen?')) return;
    await fetch('/api/auftrag', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.dataset.id, status: 'abgelehnt', antwort: 'Von Hans zurückgezogen.' }) });
    await pruefeAuftraege(true);
  });
  box.querySelectorAll('.cl-antworten').forEach((b) => b.onclick = async () => {
    const t = document.getElementById('ant-' + b.dataset.id); const text = t?.value.trim(); if (!text) { t?.focus(); return; }
    b.disabled = true;
    const r = await fetch('/api/juristen/antwort', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.dataset.id, text, quelle: 'kasten' }) });
    if (!r.ok) { alert('Die Antwort kam nicht an.'); b.disabled = false; return; }
    t.value = ''; await pruefeAuftraege(true);
  });
}
// Diktieren über die Spracherkennung von Edge (Deutsch). Erkannter Text wird angehängt.
let diktat = null;
function diktiere(feld, knopf) {
  if (diktat) { diktat.stop(); return; }
  const s = new SPRACHE(); s.lang = 'de-DE'; s.continuous = true; s.interimResults = true;
  const anfang = feld.value ? feld.value.replace(/\s*$/, ' ') : '';
  let fertig = '';
  s.onresult = (e) => {
    let zwischen = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) fertig += e.results[i][0].transcript.trim() + ' ';
      else zwischen += e.results[i][0].transcript;
    }
    feld.value = anfang + fertig + zwischen; feld.dataset.diktiert = '1';
  };
  s.onerror = (e) => { if (e.error === 'not-allowed') alert('Das Mikrofon ist nicht freigegeben. Bitte oben in der Adressleiste das Mikrofon erlauben.'); else if (e.error !== 'no-speech' && e.error !== 'aborted') alert('Diktieren ging nicht (' + e.error + ').'); };
  s.onend = () => { diktat = null; knopf.classList.remove('an'); knopf.textContent = '🎤 Diktieren'; feld.value = feld.value.trim(); };
  diktat = s; knopf.classList.add('an'); knopf.textContent = '⏹ Fertig diktiert';
  try { s.start(); } catch { diktat = null; }
}
function zeichneClaude() {
  // Kasten auf dem Arbeitstisch (immer, wenn Ton/Video sichtbar sind)
  const k = $('aufgaben'); if (k && !(diktat && k.contains(document.activeElement))) zeichneAufgabenIn(k, 'auf', false);
  const box = $('claude');
  if (!claudeOffen) { box.hidden = true; return; }
  zeichneAufgabenIn(box, 'cl', true); box.hidden = false;
  const p = JSON.parse(localStorage.getItem('claudeLage') || 'null');
  if (p) { box.style.left = Math.min(innerWidth - 220, p.x) + 'px'; box.style.top = Math.min(innerHeight - 100, Math.max(62, p.y)) + 'px'; }
  $('cl-zu').onclick = schliesseClaude;
  const griff = $('cl-griff');
  griff.onpointerdown = (e) => {
    if (e.target.closest('button')) return;
    const r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top; griff.setPointerCapture(e.pointerId);
    const bew = (m) => { box.style.left = Math.max(0, Math.min(innerWidth - 120, m.clientX - dx)) + 'px'; box.style.top = Math.max(58, Math.min(innerHeight - 40, m.clientY - dy)) + 'px'; };
    const los = () => { griff.removeEventListener('pointermove', bew); griff.removeEventListener('pointerup', los); localStorage.setItem('claudeLage', JSON.stringify({ x: parseFloat(box.style.left), y: parseFloat(box.style.top) })); };
    griff.addEventListener('pointermove', bew); griff.addEventListener('pointerup', los);
  };
}
function markiereClaudeKnopf() {
  const b = $('k-claude'); if (!b) return;
  const offen = auftraege.filter((a) => a.status === 'rueckfrage').length;   // Zahl = Rückfragen, die auf Hans warten
  let z = b.querySelector('.kw-zahl');
  if (offen) { if (!z) { z = document.createElement('span'); z.className = 'kw-zahl'; b.append(z); } z.textContent = offen; }
  else if (z) z.remove();
}
let auftragStand = '';
async function pruefeAuftraege(sofort) {
  try { const a = await (await fetch('/api/auftraege')).json(); auftraege = a.auftraege ?? []; } catch { return; }
  const stand = JSON.stringify(auftraege.map((a) => [a.id, a.status, a.antwort ?? '', a.antworten?.length ?? 0, a.rueckfrage?.zeit ?? '', a.rueckfrage?.gemailt ?? ''])) + (akte?.id ?? '');
  markiereClaudeKnopf();
  if (stand === auftragStand && sofort !== true) return; auftragStand = stand;
  zeichneClaude();
}
setInterval(pruefeAuftraege, 10000);
addEventListener('focus', pruefeAuftraege);
pruefeAuftraege();

// ---------- Beweismittel: Kassettenrekorder (Ton) und Videorekorder (Video und Bilder) ----------
let medienOffen = null; // { art: 'ton'|'video', datei }
const IST_TON = /\.(mp3|wav|m4a|aac|ogg|oga|opus|wma)$/i, IST_BILD = /\.(jpg|jpeg|png|gif|webp|bmp)$/i;
const zeitText = (t) => { t = Math.max(0, Math.floor(t)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
const medienUrl = (datei) => `/api/medium?akte=${encodeURIComponent(akte.id)}&datei=${encodeURIComponent(datei)}`;
function aktuellerSpieler() { return $('medien').querySelector('audio, video'); }
async function legeMedienAb(dateien) {
  arbeitet(dateien.length > 1 ? `${dateien.length} Beweismittel werden abgelegt …` : `„${dateien[0].name}“ wird zu den Beweismitteln gelegt …`);
  let letzte = null;
  try {
    for (const f of dateien) {
      const r = await fetch(`/api/medium?akte=${encodeURIComponent(akte.id)}&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f });
      const j = await r.json(); if (!r.ok) throw new Error(j.fehler); letzte = j.datei;
    }
  } catch (err) { alert('Ablegen hat nicht geklappt: ' + err.message); }
  arbeitet(null);
  if (letzte) zeigeMedien(IST_TON.test(letzte) ? 'ton' : 'video', letzte);
}
async function zeigeMedien(art, datei = null) {
  const box = $('medien');
  const liste = (await (await fetch(`/api/medien?akte=${encodeURIComponent(akte.id)}`)).json()).filter((m) => art === 'ton' ? IST_TON.test(m.datei) : !IST_TON.test(m.datei));
  if (!datei && medienOffen?.art === art) datei = medienOffen.datei;
  if (datei && !liste.some((m) => m.datei === datei)) datei = null;
  medienOffen = { art, datei };
  let h = `<div class="md-kopf" id="md-griff"><b>${art === 'ton' ? 'Kassettenrekorder – Tonaufnahmen' : 'Videorekorder – Videos und Bilder'}</b><button type="button" id="md-zu" title="Schließen">✕</button></div>`;
  h += `<div class="md-leib"><div class="md-liste">`;
  h += liste.length ? liste.map((m) => `<button type="button" class="md-datei${m.datei === datei ? ' an' : ''}" data-datei="${esc(m.datei)}">${IST_TON.test(m.datei) ? '🎧' : IST_BILD.test(m.datei) ? '🖼' : '🎬'} ${esc(m.datei)}</button>`).join('')
    : `<div class="md-leer">Noch keine ${art === 'ton' ? 'Tonaufnahmen' : 'Videos oder Bilder'} in dieser Akte.</div>`;
  h += `<div class="md-hinweis">Neue Dateien: einfach auf den Tisch ziehen.</div></div><div class="md-spieler">`;
  if (datei) {
    const url = medienUrl(datei);
    if (IST_TON.test(datei)) h += `<div class="md-kassette"><span class="spule"></span><span class="md-name">${esc(datei)}</span><span class="spule"></span></div><audio controls preload="metadata" src="${url}"></audio>`;
    else if (IST_BILD.test(datei)) h += `<img src="${url}" alt="">`;
    else h += `<video controls preload="metadata" src="${url}"></video>`;
    h += `<div class="md-knoepfe">`;
    if (!IST_BILD.test(datei)) h += `<button type="button" id="md-notiz">✍ Notiz zur Aufnahme (mit Zeitstellen)</button>`;
    if (!IST_TON.test(datei)) h += `<button type="button" id="md-blatt" class="haupt">${IST_BILD.test(datei) ? '📄 Bild als Blatt auf den Tisch' : '📄 Standbild als Blatt auf den Tisch'}</button>`;
    h += `</div>`;
  } else h += `<div class="md-leer">Links eine Datei auswählen.</div>`;
  h += `</div></div>`;
  box.innerHTML = h; box.hidden = false;
  const p = JSON.parse(localStorage.getItem('medienLage') || 'null');
  if (p) { box.style.left = Math.min(innerWidth - 200, p.x) + 'px'; box.style.top = Math.min(innerHeight - 100, Math.max(62, p.y)) + 'px'; }
  $('md-zu').onclick = () => { box.hidden = true; box.innerHTML = ''; medienOffen = null; };
  box.querySelectorAll('[data-datei]').forEach((b) => (b.onclick = () => zeigeMedien(art, b.dataset.datei)));
  $('md-notiz')?.addEventListener('click', () => oeffneBlock('medium:' + datei));
  $('md-blatt')?.addEventListener('click', () => legeStandbildAuf(datei));
  const sp = aktuellerSpieler();
  if (sp) { const k = box.querySelector('.md-kassette'); sp.addEventListener('play', () => k?.classList.add('laeuft')); sp.addEventListener('pause', () => k?.classList.remove('laeuft')); }
  const griff = $('md-griff');
  griff.onpointerdown = (e) => {
    if (e.target.closest('button')) return;
    const r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top; griff.setPointerCapture(e.pointerId);
    const bew = (m) => { box.style.left = Math.max(0, Math.min(innerWidth - 120, m.clientX - dx)) + 'px'; box.style.top = Math.max(58, Math.min(innerHeight - 40, m.clientY - dy)) + 'px'; };
    const los = () => { griff.removeEventListener('pointermove', bew); griff.removeEventListener('pointerup', los); localStorage.setItem('medienLage', JSON.stringify({ x: parseFloat(box.style.left), y: parseFloat(box.style.top) })); };
    griff.addEventListener('pointermove', bew); griff.addEventListener('pointerup', los);
  };
}
async function springeInAufnahme(datei, t) {
  if (!datei) return;
  if (medienOffen?.datei !== datei) await zeigeMedien(IST_TON.test(datei) ? 'ton' : 'video', datei);
  const sp = aktuellerSpieler(); if (!sp) return;
  const los = () => { sp.currentTime = t; sp.play().catch(() => {}); };
  if (sp.readyState >= 1) los(); else sp.addEventListener('loadedmetadata', los, { once: true });
}
async function legeStandbildAuf(datei) {
  let name;
  const sp = $('medien').querySelector('video'), img = $('medien').querySelector('img');
  const c = document.createElement('canvas');
  if (sp) { sp.pause(); c.width = sp.videoWidth; c.height = sp.videoHeight; c.getContext('2d').drawImage(sp, 0, 0); name = `Standbild ${datei.replace(/\.[^.]+$/, '')} bei ${zeitText(sp.currentTime).replace(/:/g, '.')}`; }
  else if (img) { c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); name = `Bild ${datei.replace(/\.[^.]+$/, '')}`; }
  else return;
  if (!c.width) { alert('Das Bild ist noch nicht geladen.'); return; }
  const bild = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
  arbeitet('Das Bild wird als Blatt auf den Tisch gelegt …');
  try {
    const r = await fetch(`/api/standbild?akte=${encodeURIComponent(akte.id)}&name=${encodeURIComponent(name)}&quelle=${encodeURIComponent(datei)}${sp ? '&zeit=' + sp.currentTime.toFixed(1) : ''}`, { method: 'POST', body: bild });
    const j = await r.json(); if (!r.ok) throw new Error(j.fehler);
    (z().dokumente ??= {})[j.datei] = { parent: null };
    z().aktiverTisch = 'haupt';
    await sofortSpeichern(); await oeffneAkte(akte.id);
    zeigeMeldung(`„${name}“ liegt jetzt als Blatt auf dem Arbeitstisch.`);
  } catch (err) { alert('Das hat nicht geklappt: ' + err.message); }
  arbeitet(null);
}
$('g-ton').onclick = () => zeigeMedien('ton');
$('g-video').onclick = () => zeigeMedien('video');

ladeAktenliste();

// Briefkopf beim ersten Start (fehlt er, erscheint das Formular)
setTimeout(pruefeBriefkopf, 1500);
