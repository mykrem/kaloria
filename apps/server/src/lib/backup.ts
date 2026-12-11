/**
 * Napi mentés: az összes tábla JSON-ban (konzisztens pillanatkép egy tranzakcióból), gzip-tömörítéssel,
 * N napos megőrzéssel. Fájlnév: kaloria-ÉÉÉÉ-HH-NN-ÓÓPPMM[-címke].json.gz
 * A Kalória 1.x SQLite-mentései (.db.gz) is visszaállíthatók.
 */
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip, gunzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { BACKUP_FORMAT, exportAll, importAll, resetSchema } from '../db/transfer.js';
import { readSqlite } from '../db/legacy.js';

export const BACKUP_TAGS = ['manual', 'update', 'restore'] as const;
export type BackupTag = (typeof BACKUP_TAGS)[number];

export const BACKUP_RE = /^kaloria-\d{4}-\d{2}-\d{2}-\d{4}(\d{2})?(-[a-z]+)?\.(json|db)\.gz$/;
export interface BackupInfo {
  name: string;
  bytes: number;
  createdAt: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

export async function createBackup(app: FastifyInstance, tag?: BackupTag): Promise<BackupInfo> {
  const dir = resolve(app.config.BACKUP_DIR);
  await mkdir(dir, { recursive: true });
  const name = `kaloria-${stamp()}${tag ? `-${tag}` : ''}.json.gz`;
  const tmp = join(dir, `.${name}.tmp`);
  try {
    const data = await exportAll(app.db, app.appVersion);
    await pipeline(
      Readable.from([JSON.stringify(data)]),
      createGzip({ level: 6 }),
      createWriteStream(tmp, { mode: 0o600 }),
    );
    await rename(tmp, join(dir, name));
  } finally {
    await rm(tmp, { force: true });
  }
  const s = await stat(join(dir, name));
  app.log.info({ name, bytes: s.size }, 'adatbázis-mentés elkészült');
  return { name, bytes: s.size, createdAt: s.mtimeMs };
}

async function gunzipToBuffer(file: string): Promise<Buffer> {
  return gunzipSync(await readFile(file));
}

/**
 * Visszaállítás: a séma újralétrehozása a jelenlegi verzió migrációival, majd az adatok betöltése.
 * JSON-mentés (2.x) vagy SQLite-mentés (1.x) is lehet. Visszaadja a betöltött sorok számát.
 */
export async function restoreBackup(app: FastifyInstance, file: string): Promise<number> {
  const buf = await gunzipToBuffer(file);
  let data: Record<string, Record<string, unknown>[]>;
  let keys: 'js' | 'sql';
  if (buf.subarray(0, 15).toString('latin1') === 'SQLite format 3') {
    const tmp = join(tmpdir(), `kaloria-restore-${process.pid}.db`);
    await writeFile(tmp, buf, { mode: 0o600 });
    try {
      data = await readSqlite(tmp);
    } finally {
      await rm(tmp, { force: true });
    }
    keys = 'sql';
  } else {
    const parsed = JSON.parse(buf.toString('utf8')) as { format?: string; tables?: typeof data };
    if (parsed.format !== BACKUP_FORMAT || !parsed.tables) throw new Error('A fájl nem Kalória-mentés.');
    data = parsed.tables;
    keys = 'js';
  }
  if (!data.users?.length) throw new Error('A mentésben nincs felhasználó – nem állítom vissza.');
  await resetSchema(app.db);
  const rows = await importAll(app.db, data, keys);
  await app.settings.load();
  app.log.warn({ file, rows }, 'adatbázis visszaállítva mentésből');
  return rows;
}

export async function listBackups(app: FastifyInstance): Promise<BackupInfo[]> {
  const dir = resolve(app.config.BACKUP_DIR);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: BackupInfo[] = [];
  for (const name of names.filter((n) => BACKUP_RE.test(n))) {
    const s = await stat(join(dir, name));
    out.push({ name, bytes: s.size, createdAt: s.mtimeMs });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** A megőrzési időnél régebbi mentések törlése (a legutóbbi mindig megmarad). */
export async function pruneBackups(app: FastifyInstance) {
  const list = await listBackups(app);
  const limit = Date.now() - app.config.BACKUP_RETENTION_DAYS * 86_400_000;
  for (const b of list.slice(1)) {
    if (b.createdAt < limit) await rm(join(resolve(app.config.BACKUP_DIR), b.name), { force: true });
  }
}

/** Ütemező: minden nap BACKUP_HOUR órakor (helyi idő, TZ). */
export function scheduleBackups(app: FastifyInstance) {
  let timer: NodeJS.Timeout | null = null;
  const next = () => {
    const now = new Date();
    const t = new Date(now);
    t.setHours(app.config.BACKUP_HOUR, 0, 0, 0);
    if (t <= now) t.setDate(t.getDate() + 1);
    timer = setTimeout(() => void run(), t.getTime() - now.getTime());
    timer.unref();
  };
  const run = async () => {
    try {
      await createBackup(app);
      await pruneBackups(app);
    } catch (e) {
      app.log.error({ err: e }, 'az automatikus mentés sikertelen');
    }
    next();
  };
  next();
  app.addHook('onClose', async () => {
    if (timer) clearTimeout(timer);
  });
}
