// Outlook-E-Mail (.msg) ohne Outlook lesen und als PDF-Blatt ausgeben (14.12.2026, für „Akte holen“ aus RA-MICRO).
// .msg ist eine „Compound File“ (CFB); hier nur das Nötigste: Betreff, Absender, Empfänger, Datum, Text, Anhangsnamen.
import { PDFDocument, StandardFonts, rgb } from './vendor/pdf-lib/pdf-lib.esm.min.js';

function cfb(buf) {
  const u16 = (o) => buf.readUInt16LE(o), u32 = (o) => buf.readUInt32LE(o);
  if (u32(0) !== 0xe011cfd0) throw new Error('keine .msg-Datei');
  const ss = 1 << u16(0x1e), mss = 1 << u16(0x20), cutoff = u32(0x38);
  const sek = (n) => buf.subarray(512 + n * ss, 512 + (n + 1) * ss);
  const difat = []; for (let i = 0; i < 109; i++) { const s = u32(0x4c + i * 4); if (s < 0xfffffffa) difat.push(s); }
  for (let d = u32(0x44), n = u32(0x48); n-- > 0 && d < 0xfffffffa;) { const b = sek(d); for (let i = 0; i < ss / 4 - 1; i++) { const s = b.readUInt32LE(i * 4); if (s < 0xfffffffa) difat.push(s); } d = b.readUInt32LE(ss - 4); }
  const fat = []; for (const s of difat) { const b = sek(s); for (let i = 0; i < ss / 4; i++) fat.push(b.readUInt32LE(i * 4)); }
  const kette = (start, tab) => { const out = []; for (let s = start, k = 0; s < 0xfffffffa && k < 1e6; s = tab[s], k++) out.push(s); return out; };
  const lies = (start) => Buffer.concat(kette(start, fat).map(sek));
  const dirBuf = lies(u32(0x30));
  const eintraege = [];
  for (let o = 0; o + 128 <= dirBuf.length; o += 128) {
    const len = dirBuf.readUInt16LE(o + 0x40);
    eintraege.push({ name: dirBuf.toString('utf16le', o, o + Math.max(0, len - 2)), typ: dirBuf[o + 0x42], links: dirBuf.readUInt32LE(o + 0x44),
      rechts: dirBuf.readUInt32LE(o + 0x48), kind: dirBuf.readUInt32LE(o + 0x4c), start: dirBuf.readUInt32LE(o + 0x74), groesse: dirBuf.readUInt32LE(o + 0x78) });
  }
  const root = eintraege[0];
  const miniStrom = lies(root.start);
  const miniFat = []; { const b = lies(u32(0x3c)); for (let i = 0; i + 4 <= b.length && u32(0x40) > 0; i += 4) miniFat.push(b.readUInt32LE(i)); }
  const inhalt = (e) => (e.groesse < cutoff
    ? Buffer.concat(kette(e.start, miniFat).map((s) => miniStrom.subarray(s * mss, (s + 1) * mss)))
    : lies(e.start)).subarray(0, e.groesse);
  const kinder = (i) => { const out = []; const geh = (n) => { if (n === 0xffffffff || !eintraege[n]) return; const e = eintraege[n]; geh(e.links); out.push(e); geh(e.rechts); }; geh(eintraege[i].kind); return out; };
  return { eintraege, kinder, inhalt, index: (e) => eintraege.indexOf(e) };
}

/** Liest eine .msg-Datei: {betreff, von, an, cc, datum (Date|null), text, anhaenge:[name]} */
export function liesMsg(buf) {
  const c = cfb(buf);
  const oben = c.kinder(0);
  const str = (liste, id) => {
    const u = liste.find((e) => e.name === `__substg1.0_${id}001F`); if (u) return c.inhalt(u).toString('utf16le').replace(/\0+$/, '');
    const a = liste.find((e) => e.name === `__substg1.0_${id}001E`); if (a) return new TextDecoder('windows-1252').decode(c.inhalt(a)).replace(/\0+$/, '');
    return '';
  };
  let text = str(oben, '1000');
  if (!text) {
    const h = oben.find((e) => e.name === '__substg1.0_10130102');
    if (h) text = c.inhalt(h).toString('utf8').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  }
  let datum = null;
  const props = oben.find((e) => e.name === '__properties_version1.0');
  if (props) {
    const b = c.inhalt(props);
    for (let o = 32; o + 16 <= b.length; o += 16) {
      const tag = b.readUInt32LE(o), id = tag >>> 16, typ = tag & 0xffff;
      if (typ === 0x40 && (id === 0x0039 || id === 0x0e06)) { const ft = b.readBigUInt64LE(o + 8); datum = new Date(Number(ft / 10000n - 11644473600000n)); if (id === 0x0039) break; }
    }
  }
  const anhaenge = oben.filter((e) => e.typ === 1 && e.name.startsWith('__attach_version1.0_'))
    .map((e) => { const k = c.kinder(c.index(e)); return str(k, '3707') || str(k, '3704') || 'Anhang'; });
  return { betreff: str(oben, '0037'), von: str(oben, '0C1A') || str(oben, '0065'), an: str(oben, '0E04'), cc: str(oben, '0E03'), datum, text: text.replace(/\r\n/g, '\n'), anhaenge };
}

const winAnsi = (t) => String(t ?? '').replace(/[‘’]/g, "'").replace(/[“”„]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')
  .replace(/\t/g, '    ').replace(/[^\n\x20-\x7e\xa0-\xff€]/g, '');

/** .msg → PDF (A4, Kopf mit Von/An/Datum/Betreff, darunter der Text) */
export async function msgAlsPdf(buf) {
  const m = liesMsg(buf);
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica), fb = await doc.embedFont(StandardFonts.HelveticaBold);
  const B = 595, H = 842, R = 56, breite = B - 2 * R;
  let seite = doc.addPage([B, H]), y = H - R;
  const zeile = (t, font = f, gr = 10.5, farbe = rgb(0, 0, 0)) => {
    const woerter = winAnsi(t).split(' '); let z = '';
    const raus = (s) => { if (y < R) { seite = doc.addPage([B, H]); y = H - R; } seite.drawText(s, { x: R, y, size: gr, font, color: farbe }); y -= gr * 1.4; };
    for (const w of woerter) { const v = z ? z + ' ' + w : w; if (font.widthOfTextAtSize(v, gr) > breite && z) { raus(z); z = w; } else z = v; }
    raus(z);
  };
  const datum = m.datum ? m.datum.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' }) : '';
  zeile('E-Mail', fb, 9, rgb(0.4, 0.4, 0.4));
  for (const [k, v] of [['Von', m.von], ['An', m.an], ['Cc', m.cc], ['Datum', datum], ['Betreff', m.betreff]]) if (v) zeile(`${k}: ${v}`, k === 'Betreff' ? fb : f);
  if (m.anhaenge.length) zeile('Anhänge: ' + m.anhaenge.join(', '), f, 9.5, rgb(0.3, 0.3, 0.3));
  y -= 8; seite.drawLine({ start: { x: R, y: y + 6 }, end: { x: B - R, y: y + 6 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) }); y -= 6;
  for (const absatz of m.text.split('\n')) { if (!absatz.trim()) { y -= 6; continue; } zeile(absatz); }
  doc.setTitle(winAnsi(m.betreff || 'E-Mail')); doc.setCreator('RAM-Desk');
  return Buffer.from(await doc.save());
}
