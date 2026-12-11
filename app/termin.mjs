// Liest aus den Schreiben des Gerichts den (nächsten) Termin und was für den Kopf der Terminsmitschrift nützlich ist:
// Gericht, Kammer, Richter, Aktenzeichen, Kurzrubrum, Parteien mit Prozessbevollmächtigten, geladene Zeugen.
// Alles ist eine Vermutung aus dem Text; Hans kann im Kopf der Mitschrift alles überschreiben.

const TAG = '(Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag)';
const zeile = (t) => t.replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();
// Silbentrennung am Zeilenende zusammenziehen: "Schlü - \nter" → "Schlüter"
const ohneTrennung = (t) => t.replace(/(\p{Ll})\s*-\s*\n\s*(\p{Ll})/gu, '$1$2');
const iso = (d) => d.split('.').reverse().join('-');

function termineAus(text, quelle) {
  const aus = [];
  const art = text.match(/Termin\s+(zur|zum)\s+([\s\S]{3,160}?)\s+(wird\s+)?(bestimmt|verlegt)\s+auf/);
  const re = new RegExp(`${TAG},?\\s+(\\d{2}\\.\\d{2}\\.\\d{4})\\s+(\\d{1,2}:\\d{2})\\s*Uhr\\s+([^\\n]*(?:\\n(?!\\s*\\d+\\.\\s)[^\\n]*)?)`, 'g');
  let m;
  while ((m = re.exec(text))) {
    let ort = zeile(m[4]).replace(/\s+-\s+Zugang.*$/, '').replace(/^Straße/, '');
    aus.push({ wochentag: m[1], datum: iso(m[2]), zeit: m[3], ort, art: art ? zeile(art[2]).replace(/\s*\(.*$/, '') : 'Termin', quelle });
  }
  return aus;
}

function rubrumAus(text) {
  const r = {};
  const block = text.match(/In dem Rechtsstreit\s*([\s\S]*?)wegen\s/);
  if (!block) return r;
  const b = block[1];
  const k = b.match(/^([\s\S]*?)-\s*Kläger(in)?\s*-/); if (k) r.klaeger = zeile(k[1]);
  const kp = b.match(/Kläger(in)?\s*-\s*Prozessbevollmächtigte?r?:\s*([^\n]+)/); if (kp) r.klaegerAnwalt = zeile(kp[2]).replace(/,\s*Gz\.?:.*$/, '');
  const be = b.match(/gegen\s*([\s\S]*?)-\s*Beklagte?r?\s*-/); if (be) r.beklagte = zeile(be[1]);
  const bp = b.match(/Beklagte?r?\s*-\s*Prozessbevollmächtigte?r?:\s*([^\n]+)/); if (bp) r.beklagteAnwalt = zeile(bp[1]).replace(/,\s*Gz\.?:.*$/, '');
  return r;
}

function zeugenAus(text) {
  const t = ohneTrennung(text);
  const ab = t.search(/Folgende Zeugen/);
  if (ab < 0) return [];
  const teil = t.slice(ab, ab + 6000);
  const aus = [];
  // Tabelle: "Name, Ort | 09:30 | Beweisthema | …"
  const re = /\n([^|\n]+(?:\n[^|\n]+)?)\|\s*\n?\s*(\d{1,2}:\d{2})\s*\|\s*([^|]*)\|/g;
  let m;
  while ((m = re.exec(teil))) {
    const name = zeile(m[1].replace(/Seite\s*\d+/g, '').replace(/[¬]/g, '')).replace(/^(von über EUR|Vorschuss anfordern)\s*/i, '');
    if (!name || /Zeuge\/in|Uhrzeit/.test(name)) continue;
    aus.push({ name, zeit: m[2], thema: zeile(m[3]) });
  }
  return aus;
}

/** texte: [{datei, datum, text}] der Gerichtsschreiben, älteste zuerst */
export function terminAus(texte, heute = new Date().toISOString().slice(0, 10)) {
  const termine = []; let gericht = '', kammer = '', richter = '', az = '', kurz = '', rubrum = {}, zeugen = [];
  for (const { datei, text } of texte) {
    termine.push(...termineAus(text, datei));
    const g = text.match(/\b((Amts|Land|Oberlandes|Arbeits|Landesarbeits|Sozial|Verwaltungs|Finanz)gericht\s+[A-ZÄÖÜ][\wäöüß-]+)/); if (g) gericht = g[1];
    const k = text.match(/(\d+\.\s*(Zivil|Straf|Kammer für Handels)\w*kammer|\d+\.\s*Zivilsenat)/); if (k) kammer = zeile(k[1]);
    const ri = text.match(/(Richter(in)?(\s+am\s+\w+)?)\s+([A-ZÄÖÜ][\wäöüß-]+)\s+als\s+Einzelrichter/) || text.match(/\n\s*([A-ZÄÖÜ][\wäöüß-]+)\s*\n\s*Richter(in)?\b/);
    if (ri) richter = ri[4] ? `${ri[1]} ${ri[4]}` : `Richter ${ri[1]}`;
    const a = text.match(/Aktenzeichen:\s*(\d+\s*[A-Z]{1,3}\s*\d+\/\d+)/); if (a) az = zeile(a[1]);
    const ku = text.match(/Rechtsstreit\s*\n?\s*([^\n]+?\.\/\.[^\n]+?)\s*\n/); if (ku) kurz = zeile(ku[1]);
    const r = rubrumAus(text); if (r.klaeger) rubrum = r;
    const z = zeugenAus(text); if (z.length) zeugen = z;
  }
  if (!termine.length) return null;
  const kommend = termine.filter((t) => t.datum >= heute).sort((x, y) => (x.datum + x.zeit).localeCompare(y.datum + y.zeit));
  const termin = kommend[0] ?? termine.sort((x, y) => (y.datum + y.zeit).localeCompare(x.datum + x.zeit))[0];
  return { ...termin, gericht, kammer, richter, az, kurz, ...rubrum, zeugen };
}
