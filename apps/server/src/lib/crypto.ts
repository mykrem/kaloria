import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export function hmac(key: string, value: string): string {
  return createHmac('sha256', Buffer.from(key, 'base64')).update(value).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// Crockford base32 – nincs 0/O, 1/I/L keveredés.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Olvasható kód, pl. "K7QM-4XPV-9TZD" (14 karakter, ~74 bit). */
export function humanCode(groups = 3, size = 4): string {
  const out: string[] = [];
  for (let g = 0; g < groups; g++) {
    let s = '';
    const bytes = randomBytes(size);
    for (let i = 0; i < size; i++) s += ALPHABET[bytes[i]! % ALPHABET.length];
    out.push(s);
  }
  return out.join('-');
}

/** Felhasználói bevitel normalizálása: kis/nagybetű, szóköz és kötőjel nem számít. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

/**
 * AES-256-GCM titkosítás a MASTER_KEY-jel (pl. Groq API-kulcsok tárolásához).
 * Formátum: v1.<iv>.<tag>.<ciphertext> (base64url)
 */
export function encryptSecret(masterKeyB64: string, plain: string): string {
  const key = Buffer.from(masterKeyB64, 'base64').subarray(0, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptSecret(masterKeyB64: string, payload: string): string {
  const [v, iv, tag, ct] = payload.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('ismeretlen titkosítási formátum');
  const key = Buffer.from(masterKeyB64, 'base64').subarray(0, 32);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

/** Megjelenítéshez: sk-…AbCd */
export function maskSecret(s: string): string {
  return s.length <= 8 ? '••••' : `${s.slice(0, 4)}…${s.slice(-4)}`;
}
