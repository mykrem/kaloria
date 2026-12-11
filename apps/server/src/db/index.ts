import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema.js';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface DbHandle {
  db: Db;
  kind: 'postgres' | 'pglite';
  close(): Promise<void>;
}

/** A drizzle/ mappa: forrásból futtatva ../../drizzle, bundle-ből ../drizzle. */
export function migrationsFolder(): string {
  if (process.env.MIGRATIONS_DIR) return resolve(process.env.MIGRATIONS_DIR);
  const here = dirname(fileURLToPath(import.meta.url));
  return here.endsWith('dist') ? join(here, '..', 'drizzle') : join(here, '..', '..', 'drizzle');
}

/**
 * Kapcsolódás és migrálás.
 *   postgres://… / postgresql://…  – PostgreSQL (élesben Unix-socketen: ?host=/var/run/postgresql)
 *   pglite:memory                   – beágyazott, memóriabeli Postgres (tesztek)
 *   pglite:<mappa>                  – beágyazott, lemezre író Postgres (fejlesztés)
 */
export async function openDb(url: string): Promise<DbHandle> {
  if (url.startsWith('pglite:')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    const target = url.slice('pglite:'.length).replace(/^\/\//, '');
    let client;
    if (!target || target === 'memory') client = new PGlite();
    else {
      mkdirSync(resolve(target), { recursive: true });
      client = new PGlite(resolve(target));
    }
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: migrationsFolder() });
    return { db: db as unknown as Db, kind: 'pglite', close: () => client.close() };
  }
  const pg = (await import('pg')).default;
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const { migrate } = await import('drizzle-orm/node-postgres/migrator');
  // Pi: kevés kapcsolat elég
  const pool = new pg.Pool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  // az adatbázis indulása után kapcsolódunk (compose: a db healthcheck után indul az app, de biztos ami biztos)
  for (let i = 0; ; i++) {
    try {
      (await pool.connect()).release();
      break;
    } catch (e) {
      if (i >= 30) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder: migrationsFolder() });
  return { db: db as unknown as Db, kind: 'postgres', close: () => pool.end() };
}

export { schema };
