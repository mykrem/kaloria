import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Config } from './config.js';
import { openDb, type Db, type DbHandle } from './db/index.js';
import { importLegacySqlite } from './db/legacy.js';
import { clientIp } from './lib/ip.js';
import { healthRoutes } from './routes/health.js';
import { adminRoutes } from './routes/admin.js';
import { HttpError } from './lib/errors.js';
import { SettingsStore } from './lib/settings.js';
import { sessionPlugin } from './auth/session.js';
import { authRoutes } from './auth/routes.js';
import { passkeyRoutes } from './auth/passkeys.js';
import { foodRoutes, foodsPlugin } from './routes/foods.js';
import { diaryRoutes } from './routes/diary.js';
import { goalRoutes } from './routes/goals.js';
import { recipeRoutes } from './routes/recipes.js';
import { aiRoutes } from './routes/ai.js';
import { adminAiRoutes } from './routes/admin-ai.js';
import { adminSystemRoutes } from './routes/admin-system.js';
import { adminFoodRoutes } from './routes/admin-foods.js';
import { adminUpdateRoutes } from './routes/admin-update.js';
import { accountRoutes } from './routes/account.js';
import { statsRoutes } from './routes/stats.js';
import { templateRoutes } from './routes/templates.js';
import { Groq } from './ai/groq.js';
import type { OpenFoodFacts } from './foods/off.js';
import type { Usda } from './foods/usda.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    dbKind: DbHandle['kind'];
    config: Config;
    appVersion: string;
    settings: SettingsStore;
    overrides: Overrides;
    aiConfigured: () => boolean;
    ai: Groq;
  }
}

export const CSRF_HEADER = 'x-kaloria-csrf';

/** Tesztekhez cserélhető külső függőségek. */
export interface Overrides {
  off?: OpenFoodFacts;
  usda?: Usda;
  fetch?: typeof fetch;
  /** az OFF-import oldalai közötti szünet (tesztben 0) */
}

export interface BuildOptions {
  config: Config;
  /** kész adatbázis (tesztek); különben a config.DATABASE_URL alapján nyitjuk meg */
  db?: DbHandle;
  logger?: FastifyServerOptions['logger'];
  overrides?: Overrides;
}

export async function buildApp({
  config,
  db,
  logger,
  overrides = {},
}: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({
    // A cloudflared a hoston fut, a kérés a 127.0.0.1-ről jön: megbízunk az X-Forwarded-* fejlécekben.
    trustProxy: true,
    bodyLimit: 1024 * 1024,
    logger: logger ?? {
      level: config.LOG_LEVEL,
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
      serializers: {
        req: (req) => ({
          method: req.method,
          url: req.url,
          ip: (req.headers?.['cf-connecting-ip'] as string | undefined) ?? req.ip,
        }),
      },
    },
    logController: new LogController({
      disableRequestLogging: config.LOG_LEVEL !== 'debug' && config.LOG_LEVEL !== 'trace',
    }),
  });

  app.decorate('config', config);
  const handle = db ?? (await openDb(config.DATABASE_URL ?? `pglite:${resolve(config.DATA_DIR, 'pg')}`));
  app.decorate('db', handle.db);
  app.decorate('dbKind', handle.kind);
  app.decorate('appVersion', process.env.APP_VERSION ?? '0.0.0-dev');
  // korábbi (1.x) SQLite-adatbázis egyszeri átvétele, ha az új adatbázis még üres
  await importLegacySqlite(app.db, resolve(config.DATA_DIR, 'kaloria.db'), app.log);
  app.decorate('settings', new SettingsStore(app.db));
  await app.settings.load();
  app.decorate('overrides', overrides);
  app.decorate('ai', new Groq(app));
  app.decorate('aiConfigured', () => Boolean(app.ai.globalKey()));

  app.addHook('onClose', async () => {
    await handle.close();
  });

  await app.register(cookie, { secret: config.SESSION_SECRET });

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // Recharts és az animációk inline style attribútumot használnak
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://images.openfoodfacts.org',
          'https://static.openfoodfacts.org',
        ],
        fontSrc: ["'self'", 'data:'],
        // a service worker a termékképeket fetch()-csel gyorsítótárazza → connect-src is kell
        connectSrc: ["'self'", 'https://images.openfoodfacts.org', 'https://static.openfoodfacts.org'],
        mediaSrc: ["'self'", 'blob:'],
        workerSrc: ["'self'", 'blob:'],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.secureCookies ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.secureCookies ? { maxAge: 15552000, includeSubDomains: false } : false,
    referrerPolicy: { policy: 'same-origin' },
  });
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=()');
  });

  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: '1 minute',
    keyGenerator: clientIp,
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: 429,
      error: 'too_many_requests',
      message: `Túl sok kérés. Próbáld újra ${Math.ceil(ctx.ttl / 1000)} másodperc múlva.`,
    }),
  });

  // CSRF: a módosító API-kéréseknek egyedi fejlécet kell küldeniük (cross-origin csak CORS preflighttal
  // tudná, amit nem engedélyezünk), és ha van Origin, annak egyeznie kell.
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const origin = req.headers.origin;
    if (origin && origin !== config.origin) {
      return reply.code(403).send({ error: 'forbidden', message: 'Érvénytelen kérés-eredet.' });
    }
    if (req.headers[CSRF_HEADER] !== '1') {
      return reply.code(403).send({ error: 'forbidden', message: 'Hiányzó CSRF-fejléc.' });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.code, message: err.message, details: err.details });
    }
    const e = err as { statusCode?: number; validation?: unknown; message: string; code?: string };
    // a Drizzle a Postgres-hibát `cause`-ba csomagolja; 23503 = foreign_key_violation, 23001 = restrict_violation
    const dbCode = (err as { cause?: { code?: string } }).cause?.code ?? e.code;
    if (dbCode === '23503' || dbCode === '23001') {
      return reply.code(409).send({
        error: 'in_use',
        message: 'Az elem használatban van (pl. egy receptben), ezért nem törölhető.',
      });
    }
    if (e.validation) {
      return reply
        .code(400)
        .send({ error: 'validation', message: 'Érvénytelen adatok.', details: e.validation });
    }
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.code ?? 'error', message: e.message });
    }
    req.log.error({ err }, 'kezeletlen hiba');
    return reply.code(500).send({ error: 'internal', message: 'Váratlan szerverhiba történt.' });
  });

  await app.register(sessionPlugin);
  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(passkeyRoutes);
  await app.register(adminRoutes);
  await app.register(foodsPlugin);
  await app.register(foodRoutes);
  await app.register(diaryRoutes);
  await app.register(templateRoutes);
  await app.register(goalRoutes);
  await app.register(recipeRoutes);
  await app.register(aiRoutes);
  await app.register(adminAiRoutes);
  await app.register(adminSystemRoutes);
  await app.register(adminFoodRoutes);
  await app.register(adminUpdateRoutes);
  await app.register(accountRoutes);
  await app.register(statsRoutes);

  // ------------------------------------------------------------ statikus frontend (SPA)
  const staticDir = config.STATIC_DIR ? resolve(config.STATIC_DIR) : undefined;
  if (staticDir && existsSync(resolve(staticDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: staticDir,
      wildcard: false,
      setHeaders: (res, path) => {
        if (/[\\/]assets[\\/]/.test(path)) res.header('Cache-Control', 'public, max-age=31536000, immutable');
        else res.header('Cache-Control', 'no-cache');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.method !== 'GET') {
        return reply.code(404).send({ error: 'not_found', message: 'Nincs ilyen végpont.' });
      }
      reply.header('Cache-Control', 'no-cache');
      return reply.sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((_req, reply) =>
      reply.code(404).send({ error: 'not_found', message: 'Nincs ilyen végpont.' }),
    );
  }

  return app;
}
