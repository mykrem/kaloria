import { randomBytes } from 'node:crypto';
import { buildApp, type Overrides } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';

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
  const app = await buildApp({ config, db: openDb(':memory:'), logger, overrides });
  await app.ready();
  return app;
}

export const csrf = { 'x-kaloria-csrf': '1', origin: 'http://localhost:5173' };
