/** A Kalória 1.x SQLite-adatbázisának átvétele (egyszer, ha az új adatbázis még üres). */
import { existsSync } from 'node:fs';
import { count } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './index.js';
import { users } from './schema.js';
import { importAll, orderedTables, tableName } from './transfer.js';

/** Az összes ismert tábla beolvasása egy SQLite-fájlból (oszlopnevekkel). */
export async function readSqlite(file: string): Promise<Record<string, Record<string, unknown>[]>> {
  const Database = (await import('better-sqlite3')).default;
  const sqlite = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const have = new Set(
      (sqlite.prepare(`select name from sqlite_master where type = 'table'`).all() as { name: string }[]).map(
        (r) => r.name,
      ),
    );
    const out: Record<string, Record<string, unknown>[]> = {};
    for (const t of orderedTables()) {
      const name = tableName(t);
      if (have.has(name))
        out[name] = sqlite.prepare(`select * from "${name}"`).all() as Record<string, unknown>[];
    }
    return out;
  } finally {
    sqlite.close();
  }
}

export async function importLegacySqlite(db: Db, file: string, log: FastifyBaseLogger) {
  if (!existsSync(file)) return;
  const n = (await db.select({ n: count() }).from(users))[0]?.n ?? 0;
  if (n > 0) return;
  const data = await readSqlite(file);
  if (!data.users?.length) return;
  const rows = await importAll(db, data, 'sql');
  // a régi fájl megmarad (visszaállás az 1.x verzióra), de többé nem olvassuk: az adatbázis már nem üres
  log.warn({ file, rows }, 'a korábbi SQLite-adatbázis átvéve PostgreSQL-be');
}
