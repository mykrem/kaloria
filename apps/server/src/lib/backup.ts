/**
 * Napi SQLite online backup (better-sqlite3 `backup()` – a futó alkalmazás mellett, konzisztensen),
 * gzip-tömörítéssel, N napos megőrzéssel. Fájlnév: kaloria-ÉÉÉÉ-HH-NN-ÓÓPP.db.gz
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

export const BACKUP_TAGS = ['manual', 'update', 'restore'] as const;
export type BackupTag = (typeof BACKUP_TAGS)[number];

export const BACKUP_RE = /^kaloria-\d{4}-\d{2}-\d{2}-\d{4}(\d{2})?(-[a-z]+)?\.db\.gz$/;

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
  const name = `kaloria-${stamp()}${tag ? `-${tag}` : ''}.db.gz`;
  const tmp = join(dir, `.${name}.tmp`);
  try {
    await app.db.$client.backup(tmp);
    await pipeline(
      createReadStream(tmp),
      createGzip({ level: 6 }),
      createWriteStream(join(dir, name), { mode: 0o600 }),
    );
  } finally {
    await rm(tmp, { force: true });
  }
  const s = await stat(join(dir, name));
  app.log.info({ name, bytes: s.size }, 'adatbázis-mentés elkészült');
  return { name, bytes: s.size, createdAt: s.mtimeMs };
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
    timer = setTimeout(run, t.getTime() - now.getTime());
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
