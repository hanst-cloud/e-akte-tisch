// Ordnet die PDFs einer Akte: Was ist Schriftsatz/Gerichtsdokument (Haupttisch), was ist Anlage und zu wem gehört sie?
// Grundlage sind die Dateinamen aus der E-Akte; was hier falsch erkannt wird, kann Hans im Tisch umhängen
// (gespeichert als "parent" in tisch.json, geht der Erkennung vor).

const vergleich = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

const RE_DATUM_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[\s_]+(\d{1,2})[.:](\d{2}))?[\s_]*-?[\s_]*/;
const RE_DATUM_DE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[\s_]+(\d{1,2})[.:](\d{2}))?[\s_]*-?[\s_]*/;
const RE_NUMMER = /^(\d{1,3})(?:-(\d{1,3}))?[\s_.)-]+/;
const RE_ANLAGE = /\bAnlage(?:n|nkonvolut)?\b/i;
const RE_KURZ = /(?:^|[\s_(])(?:Anlage\s*)?((?:BK|AST|AG|K|B|A)\s?\d{1,3}[a-z]?)(?=$|[\s_).,-])/i;

export function zerlegeName(datei) {
  let rest = datei.replace(/\.pdf$/i, '').replace(/_/g, ' ');
  let datum = null, zeit = '', gruppe = null, unternummer = null;
  let m;
  if ((m = rest.match(RE_DATUM_ISO))) { datum = `${m[1]}-${m[2]}-${m[3]}`; zeit = m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : ''; rest = rest.slice(m[0].length); }
  else if ((m = rest.match(RE_DATUM_DE))) { datum = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; zeit = m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : ''; rest = rest.slice(m[0].length); }
  if ((m = rest.match(RE_NUMMER)) && rest.length > m[0].length) { gruppe = m[1].padStart(3, '0'); unternummer = m[2] ?? null; rest = rest.slice(m[0].length); }
  const titel = rest.trim() || datei.replace(/\.pdf$/i, '');
  const kurzTreffer = titel.match(RE_KURZ);
  const kurz = kurzTreffer ? kurzTreffer[1].replace(/\s+/g, '').toUpperCase() : null;
  const istAnlage = unternummer !== null || RE_ANLAGE.test(titel) || /^(?:BK|AST|AG|K|B|A)\s?\d{1,3}[a-z]?\b/i.test(titel);
  return { titel: titel.replace(/\s+\(\d+\)$/, ''), datum, zeit, gruppe, kurz, istAnlage };
}

export function ordneAkte(infos, zustand) {
  const z = zustand?.dokumente ?? {};
  const docs = infos.map((i) => ({ ...i, ...zerlegeName(i.datei) }));
  for (const d of docs) d.art = d.istAnlage ? 'anlage' : 'schriftsatz';
  // Von Hans umgehängt? Dann gilt das.
  for (const d of docs) {
    const p = z[d.datei]?.parent;
    if (p === null) d.art = 'schriftsatz';
    else if (typeof p === 'string' && docs.some((x) => x.datei === p)) { d.art = 'anlage'; d.parent = p; }
  }
  // Anlage einer Anlage ist erlaubt (14.12.2026) – aber kein Kreis: wer über die Kette bei sich selbst ankommt, liegt auf dem Haupttisch.
  const nachName = new Map(docs.map((d) => [d.datei, d]));
  for (const d of docs) {
    const gesehen = new Set([d.datei]);
    for (let p = d.parent; p; p = nachName.get(p)?.parent) {
      if (gesehen.has(p)) { d.art = 'schriftsatz'; d.parent = undefined; break; }
      gesehen.add(p);
    }
  }
  const schriftsaetze = docs.filter((d) => d.art === 'schriftsatz')
    .sort((a, b) => vergleich.compare(a.datum ?? '', b.datum ?? '') || vergleich.compare(a.gruppe ?? '', b.gruppe ?? '') || vergleich.compare(a.datei, b.datei));
  const index = new Map(docs.map((d, i) => [d.datei, i]));
  for (const d of docs) {
    if (d.art !== 'anlage' || d.parent) continue;
    let ziel = null;
    if (d.gruppe) ziel = schriftsaetze.find((s) => s.gruppe === d.gruppe);
    if (!ziel && d.datum) ziel = schriftsaetze.find((s) => s.datum === d.datum);
    if (!ziel && d.datum) ziel = [...schriftsaetze].reverse().find((s) => s.datum && s.datum <= d.datum);
    if (!ziel) ziel = [...schriftsaetze].reverse().find((s) => index.get(s.datei) < index.get(d.datei));
    d.parent = ziel ? ziel.datei : null;
    if (!ziel) d.art = 'schriftsatz'; // ohne passenden Schriftsatz: auf den Haupttisch
  }
  const reihenfolge = [
    ...docs.filter((d) => d.art === 'schriftsatz')
      .sort((a, b) => vergleich.compare((a.datum ?? '9999') + a.zeit, (b.datum ?? '9999') + b.zeit) || vergleich.compare(a.gruppe ?? '', b.gruppe ?? '') || vergleich.compare(a.datei, b.datei)),
    ...docs.filter((d) => d.art === 'anlage')
      .sort((a, b) => vergleich.compare(a.kurz ?? a.titel, b.kurz ?? b.titel) || vergleich.compare(a.datei, b.datei)),
  ];
  return reihenfolge.map(({ datei, titel, datum, zeit, kurz, art, parent, seiten, gliederung, herkunft }) =>
    ({ datei, titel, datum, zeit, kurz, art, parent: art === 'anlage' ? parent : null, seiten, gliederung,
      bezeichnung: z[datei]?.bezeichnung ?? datei.replace(/\.pdf$/i, ''),
      herkunft: z[datei]?.herkunft ?? herkunft, herkunftErkannt: herkunft,
      // Rubrik aus RA-MICRO (Nummer, Name, Farbe), falls die Akte von dort geholt wurde
      word: z[datei]?.word ?? null, // Word-Blatt: zugehörige .docx in „Schriftsätze“
      rubrik: z[datei]?.rubrik ?? null, rubrikName: z[datei]?.rubrikName ?? null, rubrikFarbe: z[datei]?.rubrikFarbe ?? null }));
}
