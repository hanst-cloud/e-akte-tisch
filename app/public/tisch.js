// Akten-Tisch – Oberfläche
import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id);
const FARBEN = ['#d64541', '#e67e22', '#f1c40f', '#27ae60', '#2e86de', '#8e44ad'];
const BREITE = 170;          // Blattbreite bei Größe 1
const VERHAELTNIS = 1.414;   // DIN A4
const ABSTAND_X = 70, ABSTAND_Y = 110, RAND = 40;

let akte = null;             // { id, name, dokumente: [...], zustand }
let aktiverTisch = 'haupt';  // 'haupt' oder Dateiname des Schriftsatzes, dessen Anlagen gezeigt werden
let leserDok = null, leserSeite = 1, leserRender = null;
const MARKFARBEN = ['#ffeb3b', '#8bc34a', '#f48fb1', '#81d4fa', '#ffb74d'];
let lupeZoom = Number(localStorage.getItem('lupeZoom')) || 1.6; // mit dem Mausrad in der Lupe verstellbar
let lupeLetzte = null;
let modus = null;            // null, 'lupe', 'mark' oder 'notiz'
let markFarbe = MARKFARBEN[0];
let leserPdfSeite = null, leserScale = 1, lupeQuelle = null, lupeAuftrag = 0;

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
const groesse = () => z().groesse ?? 1;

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
async function ladeAktenliste(wunsch) {
  const r = await (await fetch('/api/akten')).json();
  const sel = $('akte');
  sel.innerHTML = '';
  for (const a of r.akten) sel.add(new Option(a.name, a.id));
  if (!r.akten.length) { pruefeEingang(); zeigeHinweis(`Noch keine Akte da.<br>Ziehen Sie ein PDF der Prozessakte hierher<br>oder legen Sie PDFs in den Ordner<br><b>${r.ordner}</b>.`); return; }
  const id = wunsch ?? localStorage.getItem('akte');
  sel.value = r.akten.some((a) => a.id === id) ? id : r.akten[0].id;
  await oeffneAkte(sel.value);
}
async function oeffneAkte(id) {
  akte = await (await fetch(`/api/akte?id=${encodeURIComponent(id)}`)).json();
  localStorage.setItem('akte', id);
  aktiverTisch = z().aktiverTisch && (z().aktiverTisch === 'haupt' || z().aktiverTisch === TEPPICH || akte.dokumente.some((d) => d.datei === z().aktiverTisch)) ? z().aktiverTisch : 'haupt';
  z().offeneTische = (z().offeneTische ?? []).filter((t) => akte.dokumente.some((d) => d.datei === t));
  zeichneReiter(); zeichneTisch(); pruefeEingang(); zeigeMitnehmenKnopf?.(); if ($('mitnehmen-info') && !$('mitnehmen-info').hidden) $('mitnehmen-info').hidden = true;
}

// ---------- Reiter ----------
const dokument = (datei) => akte.dokumente.find((d) => d.datei === datei);
const unterTeppich = (d) => !!z().dokumente?.[d.datei]?.teppich; // dritte Ebene: weggelegt, nicht gelöscht
const anlagenVon = (datei) => akte.dokumente.filter((d) => d.art === 'anlage' && d.parent === datei && !unterTeppich(d));
const TEPPICH = 'teppich';
function zeichneReiter() {
  const nav = $('reiter'); nav.innerHTML = '';
  const knopf = (text, id, schliessbar) => {
    const b = document.createElement('button'); b.type = 'button';
    b.className = aktiverTisch === id ? 'aktiv' : '';
    b.append(text);
    b.onclick = () => wechsleTisch(id);
    if (schliessbar) {
      const x = document.createElement('span'); x.className = 'zu'; x.textContent = '✕'; x.title = 'Anlagentisch schließen';
      x.onclick = (e) => { e.stopPropagation(); schliesseTisch(id); };
      b.append(x);
    }
    nav.append(b);
  };
  knopf('Arbeitstisch', 'haupt', false);
  for (const t of (z().offeneTische ?? []).filter((t) => t !== TEPPICH)) knopf('Anlagen ' + (dokument(t)?.titel ?? t), t, true);
  const n = akte.dokumente.filter(unterTeppich).length;
  knopf(`🧹 Unter dem Teppich${n ? ' (' + n + ')' : ''}`, TEPPICH, false);
  const t = nav.lastElementChild; t.classList.add('teppich-reiter');
  t.title = 'Blätter, die Sie hierher ziehen, verschwinden vom Tisch, bleiben aber in der Akte. Zurückholen: Blatt auf „Arbeitstisch“ ziehen.';
  // Reiter sind Ziele zum Hinziehen
  nav.querySelectorAll('button').forEach((b, i) => { b.dataset.ziel = i === 0 ? 'haupt' : b === t ? TEPPICH : (z().offeneTische ?? []).filter((x) => x !== TEPPICH)[i - 1]; });
}
/** Blatt auf einen anderen Tisch legen: 'haupt', TEPPICH oder Dateiname eines Schriftsatzes (dann Anlage) */
async function verlegeBlatt(datei, ziel) {
  const s = dz(datei), d = dokument(datei);
  if (ziel === TEPPICH) { if (s.teppich) return; s.teppich = true; }
  else {
    if (ziel === datei) return;
    if (ziel !== 'haupt' && anlagenVon(datei).length) { alert('Ein Schriftsatz mit eigenen Anlagen kann keine Anlage werden.'); return; }
    const neuParent = ziel === 'haupt' ? null : ziel;
    if (!s.teppich && (d.art === 'anlage' ? d.parent : null) === neuParent) return;
    delete s.teppich; s.parent = neuParent;
  }
  delete s.x; delete s.y; // auf dem neuen Tisch frei hinlegen
  clearTimeout(speicherTimer);
  await fetch(`/api/zustand?akte=${encodeURIComponent(akte.id)}`, { method: 'PUT', body: JSON.stringify(z()) });
  await oeffneAkte(akte.id);
}
function wechsleTisch(id) {
  aktiverTisch = id; z().aktiverTisch = id;
  if (id !== 'haupt' && id !== TEPPICH && !(z().offeneTische ??= []).includes(id)) z().offeneTische.push(id);
  speichern(); zeichneReiter(); zeichneTisch(); $('tisch').scrollTo(0, 0);
}
function schliesseTisch(id) {
  z().offeneTische = (z().offeneTische ?? []).filter((t) => t !== id);
  if (aktiverTisch === id) aktiverTisch = 'haupt';
  z().aktiverTisch = aktiverTisch;
  speichern(); zeichneReiter(); zeichneTisch();
}

// ---------- Der Tisch ----------
function zeigeHinweis(html) { const h = $('hinweis'); h.innerHTML = html; h.hidden = !html; }
function blaetterAufTisch() {
  if (aktiverTisch === TEPPICH) return akte.dokumente.filter(unterTeppich);
  return aktiverTisch === 'haupt' ? akte.dokumente.filter((d) => d.art !== 'anlage' && !unterTeppich(d)) : anlagenVon(aktiverTisch);
}
function legeAus(docs, nurFehlende) {
  const g = groesse();
  const b = BREITE, h = BREITE * VERHAELTNIS;
  const spalten = Math.max(1, Math.floor(($('tisch').clientWidth / g - RAND) / (b + ABSTAND_X)));
  let i = 0;
  const belegt = (x, y) => docs.some((d) => { const s = z().dokumente?.[d.datei]; return s && s.x !== undefined && Math.abs(s.x - x) < b && Math.abs(s.y - y) < h; });
  for (const d of docs) {
    const s = dz(d.datei);
    if (nurFehlende && s.x !== undefined) continue;
    let x, y;
    do { x = RAND + (i % spalten) * (b + ABSTAND_X); y = RAND + 10 + Math.floor(i / spalten) * (h + ABSTAND_Y); i++; } while (nurFehlende && belegt(x, y));
    s.x = x; s.y = y;
  }
}
function zeichneTisch() {
  const platte = $('platte'); platte.innerHTML = '';
  const docs = blaetterAufTisch();
  zeigeHinweis(docs.length ? '' : (aktiverTisch === 'haupt' ? 'Diese Akte ist leer.' : aktiverTisch === TEPPICH ? 'Unter dem Teppich liegt nichts.<br><br>Ziehen Sie ein Blatt auf diesen Reiter, um es wegzulegen. Es bleibt in der Akte und kann jederzeit zurück: Blatt auf „Arbeitstisch“ ziehen.' : 'Zu diesem Schriftsatz gibt es keine Anlagen.'));
  // Gesamtakte mit Inhaltsverzeichnis, noch nicht zerlegt? Dann gleich anbieten.
  if (aktiverTisch === 'haupt' && docs.length === 1 && docs[0].gliederung > 1) {
    zeigeHinweis(`Das ist eine ganze Prozessakte in einer Datei (${docs[0].seiten} Seiten, ${docs[0].gliederung} Dokumente im Inhaltsverzeichnis).<br><br>
      <button type="button" id="jetzt-zerlegen" style="font-size:18px;padding:10px 18px;border-radius:8px;border:0;background:#f1c40f;font-weight:700;cursor:pointer">In Schriftsätze und Anlagen zerlegen</button>`);
    $('jetzt-zerlegen').onclick = () => zerlegeDatei(docs[0].datei);
  }
  if (docs.some((d) => z().dokumente?.[d.datei]?.x === undefined)) { legeAus(docs, true); speichern(); }
  const g = groesse(); let maxX = 0, maxY = 0;
  for (const d of docs) { const el = baueBlatt(d, g); platte.append(el); const s = dz(d.datei); maxX = Math.max(maxX, s.x); maxY = Math.max(maxY, s.y); }
  platte.style.width = (maxX * g + BREITE * g + 400) + 'px';
  platte.style.height = (maxY * g + BREITE * VERHAELTNIS * g + 300) + 'px';
  zeigeBlock();
}

const KLAMMER_SVG = `<svg viewBox="0 0 40 70" aria-hidden="true"><path d="M14 58 V14 a8 8 0 0 1 16 0 V52 a12 12 0 0 1 -24 0 V20" fill="none" stroke="#e8e8e8" stroke-width="4.5" stroke-linecap="round"/><path d="M14 58 V14 a8 8 0 0 1 16 0 V52 a12 12 0 0 1 -24 0 V20" fill="none" stroke="#c0392b" stroke-width="2.5" stroke-linecap="round"/></svg>`;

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
  // Markierungen und Notizen der obenliegenden Seite auch auf dem kleinen Blatt zeigen
  const ueber = document.createElement('div'); ueber.className = 'ueberlagerung';
  for (const m of (s.markierungen ?? []).filter((m) => m.seite === seite)) {
    const el = document.createElement('div'); el.className = 'm';
    Object.assign(el.style, { left: prozent(m.x), top: prozent(m.y), width: prozent(m.w), height: prozent(m.h), background: m.farbe });
    ueber.append(el);
  }
  for (const n of (s.notizen ?? []).filter((n) => n.seite === seite)) {
    const el = document.createElement('div'); el.className = 'n'; el.style.left = prozent(n.x); el.style.top = prozent(n.y);
    ueber.append(el);
  }
  papier.append(ueber);
  if (seite > 1) papier.insertAdjacentHTML('beforeend', `<div class="seitenmarke">S. ${seite} / ${d.seiten || '?'}</div>`);
  // Lesezeichen ragen rechts heraus
  papier.append(lesezeichenReihe(d, s, h, false));
  el.append(papier);
  // Büroklammer für die Anlagen
  const anl = aktiverTisch === 'haupt' ? anlagenVon(d.datei) : [];
  if (anl.length) {
    const k = document.createElement('button'); k.type = 'button'; k.className = 'klammer';
    k.title = `${anl.length} Anlage${anl.length > 1 ? 'n' : ''} – anklicken öffnet den Anlagentisch`;
    k.innerHTML = KLAMMER_SVG + `<span class="zahl">${anl.length}</span>`;
    k.onclick = (e) => { e.stopPropagation(); wechsleTisch(d.datei); };
    k.onpointerdown = (e) => e.stopPropagation();
    el.append(k);
  }
  const datum = d.datum ? d.datum.split('-').reverse().join('.') : '';
  el.insertAdjacentHTML('beforeend', `<div class="beschriftung${d.art !== 'anlage' && d.herkunft ? ' von-' + d.herkunft : ''}"><div class="t"></div><div class="d"></div></div>`);
  el.querySelector('.beschriftung .t').textContent = d.titel;
  el.querySelector('.beschriftung .d').textContent = d.bezeichnung && d.bezeichnung !== d.titel ? d.bezeichnung : (datum + (d.zeit ? ' ' + d.zeit : ''));
  ziehbar(el, papier, d);
  return el;
}

function lesezeichenReihe(d, s, hoehe, gross) {
  const reihe = document.createElement('div'); reihe.className = 'lz-reihe' + (gross ? ' gross' : '');
  const lz = [...(s.lesezeichen ?? [])].sort((a, b) => a.seite - b.seite);
  const hz = gross ? 34 : 27;
  let letztes = -hz;
  for (const l of lz) {
    const anteil = d.seiten > 1 ? (l.seite - 1) / (d.seiten - 1) : 0;
    let top = Math.max(letztes + hz, Math.min(hoehe - hz, anteil * (hoehe - hz)));
    letztes = top;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'lz' + (gross && l.seite === leserSeite ? ' hier' : '');
    b.style.top = top + 'px'; b.style.background = l.farbe; b.textContent = 'S. ' + l.seite;
    b.title = 'Lesezeichen Seite ' + l.seite;
    b.onpointerdown = (e) => e.stopPropagation();
    b.onclick = (e) => { e.stopPropagation(); if (gross) zeigeSeite(l.seite); else oeffneLeser(d, l.seite); };
    reihe.append(b);
  }
  return reihe;
}

// Verschieben mit der Maus; ein kurzer Klick ohne Bewegung schlägt das Dokument auf
function ziehbar(el, griff, d) {
  griff.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const s = dz(d.datei), g = groesse();
    const start = { x: e.clientX, y: e.clientY, sx: s.x, sy: s.y };
    let gezogen = false;
    griff.setPointerCapture(e.pointerId);
    const letzte = { x: e.clientX, y: e.clientY };
    const bewegen = (m) => {
      letzte.x = m.clientX; letzte.y = m.clientY;
      const ueber = document.elementsFromPoint(m.clientX, m.clientY).find((x) => x.matches?.('.reiter button'));
      document.querySelectorAll('.reiter button').forEach((b) => b.classList.toggle('ziel', b === ueber));
      const dx = m.clientX - start.x, dy = m.clientY - start.y;
      if (!gezogen && Math.hypot(dx, dy) < 5) return;
      if (!gezogen) { gezogen = true; el.classList.add('zieht'); el.style.zIndex = 10; }
      s.x = Math.max(0, start.sx + dx / g); s.y = Math.max(0, start.sy + dy / g);
      el.style.left = s.x * g + 'px'; el.style.top = s.y * g + 'px';
    };
    const los = () => {
      griff.removeEventListener('pointermove', bewegen); griff.removeEventListener('pointerup', los); griff.removeEventListener('pointercancel', los);
      el.classList.remove('zieht'); el.style.zIndex = '';
      document.querySelectorAll('.reiter button.ziel').forEach((b) => b.classList.remove('ziel'));
      const reiter = gezogen && document.elementsFromPoint(letzte.x, letzte.y).find((x) => x.matches?.('.reiter button'));
      if (reiter) { s.x = start.sx; s.y = start.sy; verlegeBlatt(d.datei, reiter.dataset.ziel); return; }
      if (gezogen) speichern(); else oeffneLeser(d, s.seite ?? 1);
    };
    griff.addEventListener('pointermove', bewegen); griff.addEventListener('pointerup', los); griff.addEventListener('pointercancel', los);
  });
}

// ---------- Aufgeschlagenes Dokument ----------
async function oeffneLeser(d, seite) {
  leserDok = d; $('leser').hidden = false;
  if (dz(d.datei).neu) { delete dz(d.datei).neu; speichern(); }
  $('leser-titel').textContent = d.titel;
  $('leser-datei').textContent = d.bezeichnung ?? d.datei;
  $('zerlegen').hidden = !(d.gliederung > 1);
  $('herkunft').value = d.herkunft ?? 'gegner';
  $('herkunft-feld').hidden = d.art === 'anlage';
  // Zuordnung: Arbeitstisch oder Anlage zu …
  const sel = $('zuordnung'); sel.innerHTML = '';
  sel.add(new Option('dem Arbeitstisch', 'haupt'));
  const mitAnlagen = anlagenVon(d.datei).length > 0; // ein Schriftsatz mit eigenen Anlagen wird keine Anlage
  if (!mitAnlagen) for (const s of akte.dokumente.filter((x) => x.art !== 'anlage' && x.datei !== d.datei && !unterTeppich(x))) sel.add(new Option('Anlagentisch: ' + s.titel + (s.datum ? ' (' + s.datum.split('-').reverse().join('.') + ')' : ''), s.datei));
  sel.add(new Option('🧹 unter dem Teppich (weggelegt, nicht gelöscht)', TEPPICH));
  sel.value = unterTeppich(d) ? TEPPICH : d.art === 'anlage' ? d.parent : 'haupt';
  sel.disabled = false;
  const pdf = await ladePdf(d.datei);
  d.seiten = pdf.numPages;
  $('seitenzahl').textContent = pdf.numPages; $('seitennr').max = pdf.numPages;
  await zeigeSeite(seite);
}
async function zeigeSeite(n) {
  const pdf = await ladePdf(leserDok.datei);
  leserSeite = Math.min(Math.max(1, n), pdf.numPages);
  $('seitennr').value = leserSeite;
  $('zurueck').disabled = leserSeite <= 1; $('vor').disabled = leserSeite >= pdf.numPages;
  const seite = await pdf.getPage(leserSeite);
  const v1 = seite.getViewport({ scale: 1 });
  const mitte = document.querySelector('.leser-mitte');
  const kiste = $('kiste').offsetWidth + 22; // Werkzeugkiste rechts daneben
  const scale = Math.min((mitte.clientHeight - 16) / v1.height, (mitte.clientWidth - 220 - kiste) / v1.width);
  const v = seite.getViewport({ scale: scale * devicePixelRatio });
  const c = $('seite');
  if (leserRender) { leserRender.cancel(); leserRender = null; }
  const puffer = document.createElement('canvas'); puffer.width = Math.round(v.width); puffer.height = Math.round(v.height);
  leserRender = seite.render({ canvasContext: puffer.getContext('2d'), viewport: v });
  try { await leserRender.promise; } catch { return; }
  leserRender = null;
  c.width = puffer.width; c.height = puffer.height; c.getContext('2d').drawImage(puffer, 0, 0);
  c.style.width = v.width / devicePixelRatio + 'px'; c.style.height = v.height / devicePixelRatio + 'px';
  leserPdfSeite = seite; leserScale = scale; lupeQuelle = null;
  schliessePop();
  zeichneLeserLesezeichen();
  zeichneEbene();
  if (modus === 'lupe') bereiteLupe();
}

// ---------- Markierungen und Notizen im geöffneten Dokument ----------
const prozent = (v) => (v * 100).toFixed(3) + '%';
function zeichneEbene() {
  const ebene = $('ebene'); ebene.innerHTML = '';
  const s = dz(leserDok.datei);
  for (const m of (s.markierungen ?? []).filter((m) => m.seite === leserSeite)) {
    const el = document.createElement('div'); el.className = 'markierung';
    Object.assign(el.style, { left: prozent(m.x), top: prozent(m.y), width: prozent(m.w), height: prozent(m.h), background: m.farbe });
    el.title = 'Markierung – anklicken zum Entfernen';
    el.onclick = (e) => { if (modus) return; e.stopPropagation(); zeigePop(el, null, () => {
      s.markierungen = s.markierungen.filter((x) => x !== m); speichern(); zeichneEbene(); lupeQuelle = null;
    }); };
    ebene.append(el);
  }
  for (const n of (s.notizen ?? []).filter((n) => n.seite === leserSeite)) {
    const el = document.createElement('div'); el.className = 'notiz'; el.textContent = '✎';
    el.style.left = prozent(n.x); el.style.top = prozent(n.y);
    el.title = n.text || 'Haftnotiz';
    el.onclick = (e) => { e.stopPropagation(); oeffneNotiz(n, el); };
    el.onpointerdown = (e) => e.stopPropagation();
    ebene.append(el);
  }
}
function lageAufSeite(e) {
  const r = $('seite').getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, r };
}
// Textmarker: mit gedrückter Maustaste über die Zeile ziehen
$('ebene').addEventListener('pointerdown', (e) => {
  if (modus !== 'mark' || e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const start = lageAufSeite(e);
  const vorschau = document.createElement('div'); vorschau.className = 'markierung neu'; vorschau.style.background = markFarbe;
  $('ebene').append(vorschau);
  let ende = start;
  const rechteck = () => {
    const zeile = 15 / start.r.height; // Mindesthöhe ungefähr eine Textzeile
    let x = Math.min(start.x, ende.x), w = Math.abs(ende.x - start.x);
    let y = Math.min(start.y, ende.y), h = Math.abs(ende.y - start.y);
    if (h < zeile) { y = (start.y + ende.y) / 2 - zeile / 2; h = zeile; }
    return { x: Math.max(0, x), y: Math.max(0, y), w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
  };
  const zeig = () => { const q = rechteck(); Object.assign(vorschau.style, { left: prozent(q.x), top: prozent(q.y), width: prozent(q.w), height: prozent(q.h) }); };
  zeig();
  $('ebene').setPointerCapture(e.pointerId);
  const bewegen = (m) => { ende = lageAufSeite(m); zeig(); };
  const los = () => {
    $('ebene').removeEventListener('pointermove', bewegen); $('ebene').removeEventListener('pointerup', los);
    vorschau.remove();
    const q = rechteck();
    if (q.w * start.r.width < 6) return; // nur geklickt, nicht gezogen
    const s = dz(leserDok.datei);
    (s.markierungen ??= []).push({ seite: leserSeite, ...q, farbe: markFarbe });
    speichern(); zeichneEbene(); lupeQuelle = null;
  };
  $('ebene').addEventListener('pointermove', bewegen); $('ebene').addEventListener('pointerup', los);
});
// Notiz: auf die Stelle klicken
$('ebene').addEventListener('click', (e) => {
  if (modus !== 'notiz') return;
  e.stopPropagation();
  const p = lageAufSeite(e);
  const n = { seite: leserSeite, x: p.x, y: p.y, text: '' };
  (dz(leserDok.datei).notizen ??= []).push(n);
  speichern(); setzeModus(null); zeichneEbene();
  const el = [...$('ebene').querySelectorAll('.notiz')].pop();
  oeffneNotiz(n, el);
});
let popZiel = null;
function zeigePop(anker, notiz, beimLoeschen) {
  const pop = $('pop');
  pop.classList.toggle('nur-loeschen', !notiz);
  $('pop-loeschen').textContent = notiz ? 'Haftnotiz löschen' : 'Markierung entfernen';
  pop.hidden = false;
  const r = anker.getBoundingClientRect();
  const breite = pop.offsetWidth, hoehe = pop.offsetHeight;
  pop.style.left = Math.min(innerWidth - breite - 10, Math.max(10, r.right + 10)) + 'px';
  pop.style.top = Math.min(innerHeight - hoehe - 10, Math.max(70, r.top - 10)) + 'px';
  popZiel = { notiz, beimLoeschen };
  if (notiz) { $('pop-text').value = notiz.text; $('pop-text').focus(); }
}
function oeffneNotiz(n, el) {
  zeigePop(el, n, () => {
    const s = dz(leserDok.datei); s.notizen = (s.notizen ?? []).filter((x) => x !== n); speichern(); zeichneEbene();
  });
}
function schliessePop() {
  if (!popZiel) return;
  const { notiz } = popZiel; popZiel = null; $('pop').hidden = true;
  if (notiz && !notiz.text.trim()) { const s = dz(leserDok.datei); s.notizen = (s.notizen ?? []).filter((x) => x !== notiz); speichern(); }
  if (leserDok) zeichneEbene();
}
$('pop-text').addEventListener('input', (e) => { if (popZiel?.notiz) { popZiel.notiz.text = e.target.value; speichern(); } });
$('pop-fertig').onclick = schliessePop;
$('pop-loeschen').onclick = () => { const z2 = popZiel; popZiel = null; $('pop').hidden = true; z2?.beimLoeschen(); };

// ---------- Lupe ----------
async function bereiteLupe() {
  const auftrag = ++lupeAuftrag;
  const seite = leserPdfSeite; if (!seite) return;
  const v = seite.getViewport({ scale: leserScale * lupeZoom * devicePixelRatio });
  const c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height);
  const ctx = c.getContext('2d');
  await seite.render({ canvasContext: ctx, viewport: v }).promise;
  if (auftrag !== lupeAuftrag) return;
  ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = .55;
  for (const m of (dz(leserDok.datei).markierungen ?? []).filter((m) => m.seite === leserSeite)) {
    ctx.fillStyle = m.farbe; ctx.fillRect(m.x * c.width, m.y * c.height, m.w * c.width, m.h * c.height);
  }
  lupeQuelle = c;
}
$('seite-rahmen').addEventListener('pointermove', zeichneLupe);
async function zeichneLupe(e) {
  lupeLetzte = e;
  const lupe = $('lupe');
  if (modus !== 'lupe') { lupe.hidden = true; return; }
  if (!lupeQuelle) { await bereiteLupe(); if (!lupeQuelle) return; }
  const p = lageAufSeite(e);
  if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) { lupe.hidden = true; return; }
  lupe.hidden = false;
  const W = lupe.clientWidth, H = lupe.clientHeight, d = devicePixelRatio;
  const bild = $('lupe-bild');
  if (bild.width !== W * d) { bild.width = W * d; bild.height = H * d; }
  const ctx = bild.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, bild.width, bild.height);
  ctx.drawImage(lupeQuelle, p.x * lupeQuelle.width - bild.width / 2, p.y * lupeQuelle.height - bild.height / 2, bild.width, bild.height, 0, 0, bild.width, bild.height);
  lupe.style.left = e.clientX - W / 2 + 'px'; lupe.style.top = e.clientY - H / 2 + 'px';
  $('lupe-stufe').textContent = lupeZoom.toFixed(1).replace('.', ',') + '-fach · Mausrad: stärker/schwächer';
}
// Mausrad über der Seite bei eingeschalteter Lupe: Vergrößerung ändern statt blättern
$('seite-rahmen').addEventListener('wheel', (e) => {
  if (modus !== 'lupe') return;
  e.preventDefault(); e.stopPropagation();
  const neu = Math.round(Math.min(4, Math.max(1.2, lupeZoom + (e.deltaY < 0 ? 0.2 : -0.2))) * 10) / 10;
  if (neu === lupeZoom) return;
  lupeZoom = neu; localStorage.setItem('lupeZoom', String(lupeZoom));
  lupeQuelle = null; if (lupeLetzte) zeichneLupe(lupeLetzte);
}, { passive: false });
$('seite-rahmen').addEventListener('pointerleave', () => { $('lupe').hidden = true; });

function setzeModus(m) {
  modus = modus === m ? null : m;
  for (const [id, name] of [['m-lupe', 'lupe'], ['m-mark', 'mark'], ['m-notiz', 'notiz']]) $(id).classList.toggle('an', modus === name);
  $('mark-farben').hidden = modus !== 'mark';
  const r = $('seite-rahmen');
  r.classList.remove('modus-lupe', 'modus-mark', 'modus-notiz');
  if (modus) r.classList.add('modus-' + modus);
  r.title = modus ? '' : 'Anklicken zum Zuklappen';
  if (modus !== 'lupe') $('lupe').hidden = true; else if (!lupeQuelle) bereiteLupe();
}
function zeichneLeserLesezeichen() {
  const s = dz(leserDok.datei);
  const alt = $('lz-gross'); const neu = lesezeichenReihe(leserDok, s, parseFloat($('seite').style.height) || 800, true); neu.id = 'lz-gross';
  alt.replaceWith(neu);
  const hier = (s.lesezeichen ?? []).find((l) => l.seite === leserSeite);
  $('lz-weg').hidden = !hier;
}
function setzeLesezeichen(farbe) {
  const s = dz(leserDok.datei);
  s.lesezeichen = (s.lesezeichen ?? []).filter((l) => l.seite !== leserSeite);
  s.lesezeichen.push({ seite: leserSeite, farbe });
  speichern(); zeichneLeserLesezeichen();
}
function entferneLesezeichen() {
  const s = dz(leserDok.datei);
  s.lesezeichen = (s.lesezeichen ?? []).filter((l) => l.seite !== leserSeite);
  speichern(); zeichneLeserLesezeichen();
}
function zuklappen() {
  if (!leserDok) return;
  schliessePop(); if (modus) setzeModus(null);
  dz(leserDok.datei).seite = leserSeite; // zuletzt gelesene Seite bleibt oben
  leserDok = null; $('leser').hidden = true;
  speichern(); zeichneTisch();
}
async function aendereZuordnung(ziel) {
  const d = leserDok;
  leserDok = null; $('leser').hidden = true;
  await verlegeBlatt(d.datei, ziel);
}

// ---------- Zerlegen und Hereinziehen ----------
function arbeitet(text) { $('arbeitet-text').textContent = text ?? ''; $('arbeitet').hidden = !text; }
async function zerlegeDatei(datei) {
  arbeitet('Die Akte wird in Schriftsätze und Anlagen zerlegt …');
  try {
    const r = await fetch(`/api/zerlegen?akte=${encodeURIComponent(akte.id)}&datei=${encodeURIComponent(datei)}`, { method: 'POST' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.fehler);
    $('leser').hidden = true; leserDok = null;
    await ladeAktenliste(j.akte);
  } catch (e) { alert('Zerlegen hat nicht geklappt: ' + e.message); }
  arbeitet(null);
}
let ablageZaehler = 0;
addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  ablageZaehler++; $('ablage').hidden = false;
  $('ablage').firstElementChild.textContent = akte && $('leser').hidden
    ? 'PDF hier loslassen – kommt in diese Akte (auf einem Schriftsatz: wird dessen Anlage). Eine ganze Prozessakte aus RA-MICRO wird eine neue Akte.'
    : 'PDF hier loslassen – die Akte wird eingelesen';
});
addEventListener('dragleave', () => { if (--ablageZaehler <= 0) { ablageZaehler = 0; $('ablage').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault(); ablageZaehler = 0; $('ablage').hidden = true;
  const pdfs = [...(e.dataTransfer?.files ?? [])].filter((f) => f.name.toLowerCase().endsWith('.pdf'));
  if (!pdfs.length) { alert('Bitte eine PDF-Datei auf den Tisch ziehen.'); return; }
  // Akte offen (und kein Blatt aufgeschlagen): Dokument kommt in diese Akte.
  // Auf einem Schriftsatz losgelassen → dessen Anlage; auf einem Anlagentisch → Anlage dieses Schriftsatzes.
  if (akte && $('leser').hidden && !(akte.dokumente.length === 1 && akte.dokumente[0].gliederung > 1)) {
    const unter = document.elementFromPoint(e.clientX, e.clientY)?.closest('.blatt');
    const unterDok = unter ? dokument(unter.dataset.datei) : null;
    const parent = unterDok ? (unterDok.art === 'anlage' ? unterDok.parent : unterDok.datei) : (aktiverTisch === 'haupt' ? null : aktiverTisch);
    const r0 = $('platte').getBoundingClientRect(); const g = groesse();
    let x = Math.max(0, (e.clientX - r0.left) / g - 60), y = Math.max(0, (e.clientY - r0.top) / g - 40);
    arbeitet(pdfs.length > 1 ? `${pdfs.length} Dokumente werden aufgelegt …` : `„${pdfs[0].name}“ wird aufgelegt …`);
    try {
      for (const f of pdfs) {
        const r = await fetch(`/api/ablegen?akte=${encodeURIComponent(akte.id)}&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f });
        const j = await r.json(); if (!r.ok) throw new Error(j.fehler);
        if (j.neueAkte) { arbeitet(null); await ladeAktenliste(j.akte); return; } // ganze Prozessakte → neue Akte
        (z().dokumente ??= {})[j.datei] = parent ? { parent } : { parent: null, x, y };
        x += 30; y += 30;
      }
      clearTimeout(speicherTimer);
      await fetch(`/api/zustand?akte=${encodeURIComponent(akte.id)}`, { method: 'PUT', body: JSON.stringify(z()) });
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

// ---------- Knöpfe und Tasten ----------
$('akte').onchange = (e) => oeffneAkte(e.target.value);
$('kleiner').onclick = () => { z().groesse = Math.max(0.5, +(groesse() - 0.2).toFixed(1)); speichern(); zeichneTisch(); };
$('groesser').onclick = () => { z().groesse = Math.min(2.4, +(groesse() + 0.2).toFixed(1)); speichern(); zeichneTisch(); };
$('ordnen').onclick = () => { legeAus(blaetterAufTisch(), false); speichern(); zeichneTisch(); };
$('zuklappen').onclick = zuklappen;
$('k-vollbild').disabled = true; $('k-vollbild').title = 'Kommt als Nächstes (Stufe 2)';
$('seite-rahmen').onclick = (e) => {
  if (e.target.closest('.lz, .markierung, .notiz')) return;
  if (popZiel) { schliessePop(); return; }
  if (modus) return; // mit Lupe, Textmarker oder Notiz klappt ein Klick nicht zu
  zuklappen();
};
$('m-lupe').onclick = () => setzeModus('lupe');
$('m-mark').onclick = () => setzeModus('mark');
$('m-notiz').onclick = () => setzeModus('notiz');
for (const f of MARKFARBEN) {
  const b = document.createElement('button'); b.type = 'button'; b.style.background = f; b.title = 'Farbe des Textmarkers';
  if (f === markFarbe) b.classList.add('an');
  b.onclick = () => { markFarbe = f; for (const x of $('mark-farben').children) x.classList.toggle('an', x === b); };
  $('mark-farben').append(b);
}
$('zurueck').onclick = () => zeigeSeite(leserSeite - 1);
$('vor').onclick = () => zeigeSeite(leserSeite + 1);
$('seitennr').onchange = (e) => zeigeSeite(parseInt(e.target.value, 10) || 1);
$('lz-weg').onclick = entferneLesezeichen;
$('zuordnung').onchange = (e) => aendereZuordnung(e.target.value);
$('herkunft').onchange = (e) => {
  const d = leserDok; d.herkunft = e.target.value;
  if (d.herkunft === d.herkunftErkannt) delete dz(d.datei).herkunft; else dz(d.datei).herkunft = d.herkunft;
  speichern(); zeichneTisch();
};
$('zerlegen').onclick = () => zerlegeDatei(leserDok.datei);
for (const f of FARBEN) {
  const b = document.createElement('button'); b.type = 'button'; b.style.background = f; b.title = 'Lesezeichen auf diese Seite setzen';
  b.onclick = () => setzeLesezeichen(f); $('lz-farben').append(b);
}
$('leser').addEventListener('click', (e) => { if (e.target === $('leser') || e.target.classList.contains('leser-mitte')) zuklappen(); });
let radSperre = 0;
$('leser').addEventListener('wheel', (e) => {
  e.preventDefault();
  if (Date.now() < radSperre || Math.abs(e.deltaY) < 20) return;
  radSperre = Date.now() + 220; zeigeSeite(leserSeite + (e.deltaY > 0 ? 1 : -1));
}, { passive: false });
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && popZiel) { schliessePop(); return; }
  if ($('leser').hidden || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
  if (e.key === 'Escape') { if (popZiel) schliessePop(); else if (modus) setzeModus(null); else zuklappen(); }
  else if (e.key === 'ArrowRight' || e.key === 'PageDown') zeigeSeite(leserSeite + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') zeigeSeite(leserSeite - 1);
});
let groessenTimer;
addEventListener('resize', () => { clearTimeout(groessenTimer); groessenTimer = setTimeout(() => { if (leserDok) zeigeSeite(leserSeite); }, 200); });

ladeAktenliste();

// ---------- Neue Fassung des Tisches? Dann von selbst neu laden (nur wenn kein Blatt aufgeschlagen ist) ----------
let meinStand = null;
setInterval(async () => {
  try {
    const { stand } = await (await fetch('/api/stand', { cache: 'no-store' })).json();
    if (meinStand === null) meinStand = stand;
    else if (stand !== meinStand && $('leser').hidden && $('mitschrift').hidden) location.reload();
  } catch { /* Server gerade nicht da */ }
}, 15000);

// ---------- Notizblock / Terminsmitschrift ----------
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const deDatum = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
let blockSchluessel = () => 'notizblock'; // gerade aufgeschlagenes Blatt
function zeigeBlock() {
  const t = akte?.termin;
  $('block').hidden = !akte || aktiverTisch !== 'haupt';
  $('block-titel').textContent = 'Schreibblock';
  $('block-unter').innerHTML = (t ? `• Terminsmitschrift ${deDatum(t.datum)}<br>` : '') + '• Notiz<br>• Schriftsatz (Word)<br><i>anklicken zum Auswählen</i>';
  if (!$('block-menue').hidden && $('block').hidden) $('block-menue').hidden = true;
}
function kopfVorlage(t) {
  const hk = '<span class="hk" contenteditable="false">☐</span>';
  const z = (k, w) => `<tr><td>${k}</td><td>${w}</td></tr>`;
  let h = `<h2>Terminsmitschrift</h2><table>`;
  h += z('Gericht', esc([t.gericht, t.kammer].filter(Boolean).join(', ')) + (t.richter ? ' – ' + esc(t.richter) : ''));
  h += z('Aktenzeichen', esc(t.az));
  if (t.kurz) h += z('Sache', esc(t.kurz));
  h += z('Termin', `${esc(t.wochentag)}, ${deDatum(t.datum)}, ${esc(t.zeit)} Uhr – ${esc(t.art)}`);
  h += z('Ort', esc(t.ort));
  h += z('Beginn / Ende', '…… Uhr / …… Uhr');
  h += `</table><h3>Erschienen</h3><table>`;
  if (t.klaeger) h += z('Kläger', `${hk}${esc(t.klaeger)}`);
  if (t.klaegerAnwalt) h += z('für den Kläger', `${hk}${esc(t.klaegerAnwalt)}`);
  if (t.beklagte) h += z('Beklagte', `${hk}${esc(t.beklagte)}`);
  if (t.beklagteAnwalt) h += z('für die Beklagte', `${hk}${esc(t.beklagteAnwalt)}`);
  h += z('weitere', '…');
  h += `</table>`;
  if (t.zeugen?.length) {
    h += `<h3>Zeugen</h3><table>`;
    for (const w of t.zeugen) h += z(esc(w.zeit) + ' Uhr', `${hk}<b>${esc(w.name)}</b><br><span class="klein">Beweisthema: ${esc(w.thema)}</span>`);
    h += `</table>`;
  }
  h += `<h3>Verlauf</h3><p><br></p>`;
  return h;
}
function oeffneBlock(art) {
  $('block-menue').hidden = true;
  const termin = art === 'termin' && akte.termin;
  const k = termin ? 'termin-' + akte.termin.datum : 'notizblock';
  blockSchluessel = () => k;
  const m = ((z().mitschriften ??= {})[k] ??= { html: termin ? kopfVorlage(akte.termin) : '<h2>Notizen</h2><p><br></p>' });
  $('ms-titel').textContent = termin ? `Terminsmitschrift ${deDatum(akte.termin.datum)} – ${akte.name}` : `Notiz – ${akte.name}`;
  $('ms-papier').innerHTML = m.html;
  $('mitschrift').hidden = false; $('block').hidden = true;
  speichern();
  // Schreibmarke ans Ende
  const p = $('ms-papier'); p.focus();
  const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
}
function sichereBlock() {
  const k = blockSchluessel();
  (z().mitschriften ??= {})[k] = { html: $('ms-papier').innerHTML, geaendert: new Date().toISOString() };
  speichern();
  $('ms-fuss').textContent = 'Gespeichert ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
}
function schliesseBlock() { sichereBlock(); $('mitschrift').hidden = true; zeigeBlock(); }
$('block').onclick = zeigeMenue;

// ---------- Auswahl: Notiz, Terminsmitschrift, Schriftsatz (Word) ----------
async function zeigeMenue() {
  const m = $('block-menue'); const t = akte.termin;
  let h = '<div class="bm-kopf">Was möchten Sie schreiben?</div>';
  if (t) h += `<button type="button" class="bm-wahl" data-art="termin"><b>Terminsmitschrift</b><span>${esc(t.wochentag ?? '')} ${deDatum(t.datum)}, ${esc(t.zeit)} Uhr – Kopf schon ausgefüllt</span></button>`;
  h += `<button type="button" class="bm-wahl" data-art="notiz"><b>Notiz</b><span>freie Notizen zu dieser Akte</span></button>`;
  h += `<div class="bm-wahl bm-ss"><b>Schriftsatz an das Gericht (Word)</b><span>Briefkopf, Gericht und Rubrum sind schon eingetragen</span>
        <div class="bm-zeile"><input id="bm-titel" placeholder="Überschrift, z. B. Klageerwiderung" maxlength="80">
        <button type="button" id="bm-anlegen" class="haupt">In Word anlegen</button></div></div>`;
  h += '<div id="bm-entwuerfe"></div><button type="button" class="bm-schliessen" id="bm-zu">Schließen</button>';
  m.innerHTML = h; m.hidden = false;
  m.querySelectorAll('[data-art]').forEach((b) => (b.onclick = () => oeffneBlock(b.dataset.art)));
  $('bm-zu').onclick = () => (m.hidden = true);
  $('bm-anlegen').onclick = legeSchriftsatzAn;
  $('bm-titel').onkeydown = (e) => { if (e.key === 'Enter') legeSchriftsatzAn(); };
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
    setTimeout(() => ($('block-menue').hidden = true), 1500);
  }));
}
async function legeSchriftsatzAn() {
  const knopf = $('bm-anlegen'); knopf.disabled = true; knopf.textContent = 'Word öffnet …';
  const r = await (await fetch(`/api/schriftsatz?akte=${encodeURIComponent(akte.id)}&titel=${encodeURIComponent($('bm-titel').value)}`, { method: 'POST' })).json();
  knopf.textContent = r.datei ? 'Angelegt' : 'Fehler: ' + (r.fehler ?? '');
  await zeigeEntwuerfe();
  setTimeout(() => ($('block-menue').hidden = true), 2500);
}
$('ms-zu').onclick = schliesseBlock;
$('ms-papier').addEventListener('input', sichereBlock);
let letzteStelle = null;
document.addEventListener('selectionchange', () => {
  const sel = getSelection();
  if (sel.rangeCount && $('ms-papier').contains(sel.anchorNode)) letzteStelle = sel.getRangeAt(0).cloneRange();
});
$('ms-papier').addEventListener('click', (e) => {
  if (e.target.classList?.contains('hk')) { e.target.textContent = e.target.textContent === '☐' ? '☑' : '☐'; sichereBlock(); }
});
for (const b of document.querySelectorAll('.ms-knoepfe [data-befehl]')) {
  b.onmousedown = (e) => e.preventDefault(); // Schreibmarke im Text lassen
  b.onclick = () => {
    const c = b.dataset.befehl;
    // Schreibmarke zurückholen, falls der Klick sie aus dem Text genommen hat
    if (document.activeElement !== $('ms-papier')) {
      $('ms-papier').focus();
      if (letzteStelle) { getSelection().removeAllRanges(); getSelection().addRange(letzteStelle); }
    }
    if (c === 'drucken') { sichereBlock(); print(); return; }
    if (c === 'uhrzeit') {
      let n = getSelection().anchorNode;
      if (n === $('ms-papier')) n = n.childNodes[getSelection().anchorOffset - 1] ?? n;
      const blk = n && (n.nodeType === 1 ? n : n.parentElement)?.closest('p,div,li,h3');
      if (blk && blk !== $('ms-papier') && blk.textContent.trim()) document.execCommand('insertParagraph');
      document.execCommand('insertText', false, new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr: ');
    } else if (c === 'h3') document.execCommand('formatBlock', false, 'h3');
    else document.execCommand(c);
    sichereBlock();
  };
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('mitschrift').hidden) schliesseBlock(); else if (e.key === 'Escape') $('block-menue').hidden = true; });


// ---------- Tischfarbe (gilt auf allen Rechnern: Einstellung liegt bei den Akten in OneDrive) ----------
const TISCHFARBEN = [['#2f5d3a', 'Grün'], ['#1f6f43', 'Billard'], ['#5f7f63', 'Salbei'], ['#26453a', 'Tanne'],
  ['#2c4a6b', 'Blau'], ['#4a4f57', 'Grau'], ['#6b4a2f', 'Holz'], ['#5c2a2a', 'Bordeaux']];
let einstellungen = {};
function setzeFarbe(f) { document.documentElement.style.setProperty('--tischfarbe', f); localStorage.setItem('tischfarbe', f); }
setzeFarbe(localStorage.getItem('tischfarbe') || '#2f5d3a');
fetch('/api/einstellungen').then((r) => r.json()).then((e) => { einstellungen = e; if (e.tischfarbe) setzeFarbe(e.tischfarbe); }).catch(() => {});
function waehleFarbe(f) {
  setzeFarbe(f); einstellungen.tischfarbe = f;
  fetch('/api/einstellungen', { method: 'PUT', body: JSON.stringify(einstellungen) });
  zeichneFarbwahl();
}
function zeichneFarbwahl() {
  const jetzt = getComputedStyle(document.documentElement).getPropertyValue('--tischfarbe').trim().toLowerCase();
  $('fw-felder').innerHTML = TISCHFARBEN.map(([f, n]) => `<button type="button" data-f="${f}" style="background:${f}" class="${f === jetzt ? 'an' : ''}">${n}</button>`).join('');
  $('fw-felder').querySelectorAll('button').forEach((b) => (b.onclick = () => waehleFarbe(b.dataset.f)));
  $('fw-eigen').value = /^#[0-9a-f]{6}$/.test(jetzt) ? jetzt : '#2f5d3a';
}
$('fw-eigen').oninput = (e) => waehleFarbe(e.target.value);
$('farbe').onclick = () => { $('mitnehmen-info').hidden = true; const w = $('farbwahl'); w.hidden = !w.hidden; if (!w.hidden) zeichneFarbwahl(); };

// ---------- Für den Termin mitnehmen ----------
function zeigeMitnehmenKnopf() {
  const an = !!(akte && z().mitnehmen);
  $('mitnehmen').classList.toggle('an', an);
  $('mitnehmen').textContent = an ? '🧳 Wird mitgenommen' : '🧳 Mitnehmen';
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
  box.innerHTML = h; box.hidden = false;
  const setze = (wert) => { if (wert) z().mitnehmen = true; else delete z().mitnehmen; speichern(); zeigeMitnehmenKnopf(); setTimeout(zeigeMitnehmenInfo, 300); };
  $('mn-an')?.addEventListener('click', () => setze(true));
  $('mn-aus')?.addEventListener('click', () => setze(false));
}
$('mitnehmen').onclick = () => { $('farbwahl').hidden = true; if (!$('mitnehmen-info').hidden) { $('mitnehmen-info').hidden = true; return; } zeigeMitnehmenInfo(); };
document.addEventListener('mousedown', (e) => {
  for (const id of ['farbwahl', 'mitnehmen-info']) if (!$(id).hidden && !$(id).contains(e.target) && !e.target.closest('#farbe,#mitnehmen')) $(id).hidden = true;
});

// ---------- Eingang: PDFs, die lose in den Akten-Ordner gelegt wurden (z. B. aus RA-MICRO nachgereicht) ----------
let eingangStand = '', eingangGesehen = 0, eingangGesehen0 = false;
async function pruefeEingang() {
  let liste = [], erledigt = [];
  try { const a = await (await fetch('/api/eingang')).json(); liste = a.offen; erledigt = a.erledigt; } catch { return; }
  // von der Automatik Hereingelegtes: Akte neu laden bzw. neue Akte öffnen
  const neuSeit = erledigt.filter((x) => x.zeit > eingangGesehen); if (erledigt.length) eingangGesehen = Math.max(eingangGesehen, ...erledigt.map((x) => x.zeit));
  if (neuSeit.length && eingangGesehen0) {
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
      if (ziel !== 'neu' && akte) { // neu Hereingekommenes auf den Arbeitstisch, frei hingelegt
        localStorage.setItem('akte', j.akte);
      }
      await ladeAktenliste(j.akte);
    } catch (err) { alert('Das hat nicht geklappt: ' + err.message); }
    arbeitet(null);
  });
}
setInterval(pruefeEingang, 10000);
addEventListener('focus', pruefeEingang);
