/**
 * Képek ellenőrzése és metaadat-eltávolítás újrakódolás nélkül (nincs natív függőség, kevés RAM).
 * JPEG: APPn (kivéve APP0/JFIF, APP2/ICC, APP14/Adobe) és COM szegmensek törlése → EXIF, GPS, XMP eltűnik.
 * PNG: eXIf, tEXt, iTXt, zTXt, tIME chunkok törlése. WebP: EXIF és XMP chunkok törlése.
 */
import { badRequest } from './errors.js';

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export function sniffImage(b: Buffer): ImageMime | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp';
  return null;
}

function stripJpeg(b: Buffer): Buffer {
  const out: Buffer[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) throw badRequest('Sérült JPEG kép.');
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xda) {
      // Start of Scan: innentől a tömörített adat (és a fájl vége) változatlanul
      out.push(b.subarray(i));
      return Buffer.concat(out);
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    const len = b.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > b.length) throw badRequest('Sérült JPEG kép.');
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = !(isApp && marker !== 0xe0 && marker !== 0xe2 && marker !== 0xee) && marker !== 0xfe;
    if (keep) out.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  throw badRequest('Sérült JPEG kép.');
}

function stripPng(b: Buffer): Buffer {
  const drop = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);
  const out: Buffer[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = b.readUInt32BE(i);
    const type = b.toString('ascii', i + 4, i + 8);
    const end = i + 12 + len;
    if (end > b.length) throw badRequest('Sérült PNG kép.');
    if (!drop.has(type)) out.push(b.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return Buffer.concat(out);
}

function stripWebp(b: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = b.toString('ascii', i, i + 4);
    const len = b.readUInt32LE(i + 4);
    const end = i + 8 + len + (len % 2);
    if (i + 8 + len > b.length) throw badRequest('Sérült WebP kép.');
    if (type !== 'EXIF' && type !== 'XMP ') {
      const c = Buffer.from(b.subarray(i, Math.min(end, b.length)));
      // VP8X jelzőbitek: EXIF (0x08) és XMP (0x04) törlése
      if (type === 'VP8X' && c.length > 8) c[8] = c[8]! & ~0x0c;
      chunks.push(c);
    }
    i = end;
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(body.length + 4, 4);
  head.write('WEBP', 8, 'ascii');
  return Buffer.concat([head, body]);
}

export interface CleanImage {
  data: Buffer;
  mime: ImageMime;
}

/** base64 vagy data URL → ellenőrzött, metaadat nélküli kép. */
export function cleanImage(input: string, maxBytes: number): CleanImage {
  const m = /^data:([^;,]+);base64,/.exec(input);
  const b64 = m ? input.slice(m[0].length) : input;
  if (b64.length > Math.ceil((maxBytes * 4) / 3) + 4) throw badRequest('A kép túl nagy (max. 8 MB).');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0) throw badRequest('Üres kép.');
  if (buf.length > maxBytes) throw badRequest('A kép túl nagy (max. 8 MB).');
  const mime = sniffImage(buf);
  if (!mime) throw badRequest('Nem támogatott képformátum (JPEG, PNG vagy WebP lehet).');
  const data = mime === 'image/jpeg' ? stripJpeg(buf) : mime === 'image/png' ? stripPng(buf) : stripWebp(buf);
  return { data, mime };
}

export const toDataUrl = (img: CleanImage) => `data:${img.mime};base64,${img.data.toString('base64')}`;
