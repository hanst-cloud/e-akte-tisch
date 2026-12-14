// Schriftsatz-Entwurf als Word-Datei (.docx) mit dem Briefkopf der Kanzlei (briefkopf.mjs) und Rubrum der Akte.
// Ohne npm-Pakete: kleiner ZIP-Schreiber mit node:zlib.
import { deflateRawSync, crc32 } from 'node:zlib';

// ---------- ZIP ----------
function zip(dateien) {
  const lokal = []; const zentral = []; let pos = 0;
  for (const [name, inhalt] of Object.entries(dateien)) {
    const roh = Buffer.from(inhalt, 'utf8'); const gepackt = deflateRawSync(roh); const n = Buffer.from(name, 'utf8');
    const crc = crc32(roh);
    const k = Buffer.alloc(30); k.writeUInt32LE(0x04034b50, 0); k.writeUInt16LE(20, 4); k.writeUInt16LE(0x0800, 6); k.writeUInt16LE(8, 8);
    k.writeUInt32LE(0, 10); k.writeUInt32LE(crc, 14); k.writeUInt32LE(gepackt.length, 18); k.writeUInt32LE(roh.length, 22); k.writeUInt16LE(n.length, 26);
    lokal.push(k, n, gepackt);
    const z = Buffer.alloc(46); z.writeUInt32LE(0x02014b50, 0); z.writeUInt16LE(20, 4); z.writeUInt16LE(20, 6); z.writeUInt16LE(0x0800, 8); z.writeUInt16LE(8, 10);
    z.writeUInt32LE(0, 12); z.writeUInt32LE(crc, 16); z.writeUInt32LE(gepackt.length, 20); z.writeUInt32LE(roh.length, 24); z.writeUInt16LE(n.length, 28);
    z.writeUInt32LE(pos, 42); zentral.push(z, n);
    pos += 30 + n.length + gepackt.length;
  }
  const zl = zentral.reduce((s, b) => s + b.length, 0);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); const anzahl = Object.keys(dateien).length;
  e.writeUInt16LE(anzahl, 8); e.writeUInt16LE(anzahl, 10); e.writeUInt32LE(zl, 12); e.writeUInt32LE(pos, 16);
  return Buffer.concat([...lokal, ...zentral, e]);
}

// ---------- Angaben aus der Akte ----------
const flach = (s) => (s ?? '').replace(/\s+/g, ' ').replace(/\s+-\s+/g, '-').trim();

/** Liest aus dem letzten eigenen Schriftsatz: internes Az., Kürzel, Kurzbezeichnung, Gericht, Rubrum, gerichtliches Az. */
export function kopfAus(eigenText, termin) {
  const t = eigenText ?? '';
  const k = {};
  const r = t.match(/(\d{1,4}\/\d{2})\s+(T\d+)\s+(.+?)\s+[\d ]{1,3}\s?\.\s?\d\d\s?\.\s?\d\d/);
  if (r) { k.intern = r[1]; k.kuerzel = r[2]; k.kurzIntern = flach(r[3]); }
  const g = t.match(/\b((Amts|Land|Oberlandes|Arbeits|Landesarbeits|Sozial|Verwaltungs|Finanz)gericht\s+[A-ZÄÖÜ][\wäöüß-]+)/);
  k.gericht = termin?.gericht ?? (g ? g[1] : '');
  const rs = t.match(/In dem Rechtsstreit\s*\n\s*([^\n]+?)\s*\n\s*([^\n]+?)\s*\n/);
  if (rs) { k.rubrum = flach(rs[1]); if (/\d+\s*[A-Z]{1,3}\s*\d+\/\d+/.test(rs[2])) k.az = flach(rs[2]); }
  k.rubrum ||= termin?.kurz ?? '';
  k.az ||= termin?.az ?? (t.match(/\b(\d+\s+[A-Z]{1,3}\s+\d+\/\d{2})\b/)?.[1] ?? '');
  return k;
}

// ---------- Word-Dokument ----------
const x = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lauf = (text, { b, i, gr, farbe, schrift, abstand } = {}) =>
  `<w:r><w:rPr>${schrift ? `<w:rFonts w:ascii="${schrift}" w:hAnsi="${schrift}" w:cs="${schrift}"/>` : ''}${b ? '<w:b/>' : ''}${i ? '<w:i/>' : ''}` +
  `${farbe ? `<w:color w:val="${farbe}"/>` : ''}${abstand ? `<w:spacing w:val="${abstand}"/>` : ''}${gr ? `<w:sz w:val="${gr}"/><w:szCs w:val="${gr}"/>` : ''}</w:rPr>` +
  `<w:t xml:space="preserve">${x(text)}</w:t></w:r>`;
const absatz = (inhalt, { vor = 0, nach = 0, zeile, tabs, buendig, stil } = {}) =>
  `<w:p><w:pPr>${stil ? `<w:pStyle w:val="${stil}"/>` : ''}${tabs ? `<w:tabs>${tabs.map((p) => `<w:tab w:val="left" w:pos="${p}"/>`).join('')}</w:tabs>` : ''}` +
  `<w:spacing w:before="${vor}" w:after="${nach}"${zeile ? ` w:line="${zeile}" w:lineRule="auto"` : ''}/>${buendig ? `<w:jc w:val="${buendig}"/>` : ''}</w:pPr>${inhalt}</w:p>`;
const tab = '<w:r><w:tab/></w:r>';

// Absatz-Stile für einen von Claude entworfenen Text (Punkt 5): Fließtext, Überschriften, Antrag (fett)
const STIL = { fliesstext: 'Fliesstext', ueberschrift1: 'berschrift1', ueberschrift2: 'berschrift2' };
export function schriftsatzDocx({ kopf, titel, datum = new Date(), absaetze, briefkopf }) {
  const d2 = datum.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const d4 = datum.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const klein = { schrift: 'Arial', gr: 17 };
  // Briefkopf der Kanzlei; fehlt er, ein neutraler Platzhalter zum Ausfüllen in Word
  const rechts = briefkopf?.zeilen?.length ? briefkopf.zeilen : ['[Kanzlei]', '', '[Straße Nr.]', '[PLZ Ort]', 'Telefon: [ … ]', 'E-Mail: [ … ]'];
  const kopfzeile = briefkopf?.titel || '[Name] | Rechtsanwalt';
  const zelle = (w, inhalt) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${inhalt}</w:tc>`;
  const kopfTabelle =
    `<w:tbl><w:tblPr><w:tblW w:w="9356" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="6350"/><w:gridCol w:w="3006"/></w:tblGrid><w:tr>` +
    zelle(6350,
      absatz(lauf(kopfzeile, { schrift: 'Segoe UI Light', gr: 36, abstand: 6 }), { nach: 0 }) +
      absatz('', { vor: 900 }) +
      absatz(lauf(kopf.gericht || '…', { b: true, gr: 24 })) +
      absatz('', { vor: 160 }) +
      absatz(lauf('Per ERV', { b: true, farbe: '8C8C8C', gr: 22 }))) +
    zelle(3006, rechts.map((z) => absatz(lauf(z, klein), { zeile: 240 })).join('')) +
    `</w:tr></w:tbl>`;
  const bezug = absatz(
    lauf(kopf.intern ? `${kopf.intern} ${kopf.kuerzel ?? ''}`.trim() : '') + tab + lauf(kopf.kurzIntern ?? '') + tab + lauf(d2),
    { vor: 720, nach: 480, tabs: [1700, 6350] });
  const rubrum =
    absatz(lauf('In dem Rechtsstreit'), { nach: 0 }) +
    absatz(lauf(kopf.rubrum || '…', { b: true }), { nach: 0 }) +
    absatz(lauf(kopf.az || ''), { nach: 360 });
  const ueberschrift = titel ? absatz(lauf(titel, { b: true, gr: 26 }), { nach: 240 }) : '';
  // Leerer Fließtext zum Weiterschreiben – oder der von Claude entworfene Text (Punkt 5)
  const text = Array.isArray(absaetze) && absaetze.length
    ? absaetze.map((p) => absatz(lauf(String(p?.text ?? ''), p?.stil === 'antrag' ? { b: true } : {}), { stil: STIL[p?.stil] || 'Fliesstext' })).join('')
    : absatz(lauf(''), { stil: 'Fliesstext' });

  const sect = `<w:sectPr><w:headerReference w:type="default" r:id="rKopf"/><w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1418" w:header="567" w:footer="567" w:gutter="0"/><w:titlePg/></w:sectPr>`;
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const dokument = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>` +
    kopfTabelle + bezug + rubrum + ueberschrift + text + sect + `</w:body></w:document>`;
  const folgeKopf = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${NS}>` +
    `<w:p><w:pPr><w:spacing w:after="360"/></w:pPr>${lauf('Seite ')}<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>2</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>${lauf(` zum Schriftsatz vom ${d4}`)}</w:p></w:hdr>`;
  const stile = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Garamond" w:hAnsi="Garamond" w:cs="Garamond" w:eastAsia="Garamond"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="de-DE"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Fliesstext"><w:name w:val="Fließtext Schriftsatz"/><w:basedOn w:val="Standard"/><w:qFormat/>` +
    `<w:pPr><w:spacing w:after="160" w:line="360" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Standard"/><w:next w:val="Fliesstext"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:basedOn w:val="Standard"/><w:next w:val="Fliesstext"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:i/></w:rPr></w:style></w:styles>`;
  return zip({
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
      `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rStile" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `<Relationship Id="rKopf" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>`,
    'word/document.xml': dokument,
    'word/styles.xml': stile,
    'word/header1.xml': folgeKopf,
  });
}
