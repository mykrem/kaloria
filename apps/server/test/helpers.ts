import { randomBytes } from 'node:crypto';
import { buildApp, type Overrides } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { migrationsFolder, schema, type Db, type DbHandle } from '../src/db/index.js';

// egy migrált sablon-adatbázis workerenként; tesztenként annak gyors klónja
let template: Promise<PGlite> | null = null;
export async function testDb(): Promise<DbHandle> {
  template ??= (async () => {
    const p = new PGlite();
    await migrate(drizzle(p, { schema }), { migrationsFolder: migrationsFolder() });
    return p;
  })();
  const client = (await (await template).clone()) as PGlite;
  return { db: drizzle(client, { schema }) as unknown as Db, kind: 'pglite', close: () => client.close() };
}

export const testEnv = (over: Record<string, string> = {}) => ({
  NODE_ENV: 'test',
  RP_ID: 'localhost',
  ORIGIN: 'http://localhost:5173',
  MASTER_KEY: randomBytes(32).toString('base64'),
  SESSION_SECRET: randomBytes(32).toString('base64'),
  LOG_LEVEL: 'silent',
  ...over,
});

export async function makeApp(over: Record<string, string> = {}, overrides: Overrides = {}) {
  const config = loadConfig(testEnv(over));
  const logger = process.env.TEST_LOG ? { level: 'error' } : false;
  const app = await buildApp({ config, db: await testDb(), logger, overrides });
  await app.ready();
  return app;
}

export const csrf = { 'x-kaloria-csrf': '1', origin: 'http://localhost:5173' };
