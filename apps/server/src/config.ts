import { readFileSync, existsSync } from 'node:fs';
import { z } from 'zod';

/**
 * Docker secret támogatás: ha létezik <NÉV>_FILE env változó, a fájl tartalmát használjuk.
 */
function readEnv(name: string): string | undefined {
  const file = process.env[`${name}_FILE`];
  if (file && existsSync(file)) return readFileSync(file, 'utf8').trim();
  const v = process.env[name];
  return v === undefined || v === '' ? undefined : v;
}

const key32 = (name: string) =>
  z
    .string({ error: `${name} hiányzik (32 bájtos base64 kulcs, pl. openssl rand -base64 32)` })
    .refine((s) => s !== 'CHANGE_ME', `${name} még a példaérték (CHANGE_ME)`)
    .refine((s) => {
      try {
        return Buffer.from(s, 'base64').length >= 32;
      } catch {
        return false;
      }
    }, `${name} legalább 32 bájtos base64 érték legyen (openssl rand -base64 32)`);

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(8090),
    RP_ID: z
      .string({ error: 'RP_ID hiányzik (pl. kaloria.example.hu)' })
      .regex(/^[a-z0-9.-]+$/i, 'RP_ID csak domain lehet, séma és port nélkül (pl. kaloria.example.hu)'),
    ORIGIN: z.url({ error: 'ORIGIN érvényes URL legyen (pl. https://kaloria.example.hu)' }),
    RP_NAME: z.string().default('Kalória'),
    MASTER_KEY: key32('MASTER_KEY'),
    SESSION_SECRET: key32('SESSION_SECRET'),
    GROQ_API_KEY: z.string().optional(),
    GROQ_BASE_URL: z.url().default('https://api.groq.com/openai/v1'),
    GROQ_VISION_MODEL: z.string().default('qwen/qwen3.8-27b'),
    GROQ_TEXT_MODEL: z.string().default('openai/gpt-oss-120b'),
    USDA_API_KEY: z.string().optional(),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    DATA_DIR: z.string().default('./data'),
    /** PostgreSQL-kapcsolat; alapból beágyazott Postgres (PGlite) a DATA_DIR/pg mappában (fejlesztéshez) */
    DATABASE_URL: z
      .string()
      .regex(/^(postgres(ql)?:\/\/|pglite:)/, 'postgres://… vagy pglite:… formátum kell')
      .optional(),
    BACKUP_DIR: z.string().default('./backups'),
    BACKUP_HOUR: z.coerce.number().int().min(0).max(23).default(3),
    BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(14),
    STATIC_DIR: z.string().optional(),
    /** külső élelmiszer-adatbázisok (OFF) – teszteléshez kikapcsolható */
    EXTERNAL_LOOKUPS: z.enum(['true', 'false']).default('true'),
    OFF_USER_AGENT: z.string().default('Kaloria/1.0 (self-hosted; https://github.com/mykrem/kaloria)'),
    /** a kiadások forrása (GitHub Releases) az admin frissítés-ellenőrzéshez */
    GITHUB_REPO: z
      .string()
      .regex(/^[\w.-]+\/[\w.-]+$/, 'GITHUB_REPO formátuma: tulajdonos/repó')
      .default('mykrem/kaloria'),
    /** a hoston futó frissítő ügynökkel megosztott mappa (kérés, állapot, napló) */
    UPDATE_DIR: z.string().default('./control'),
  })
  .superRefine((c, ctx) => {
    const origin = new URL(c.ORIGIN);
    const host = origin.hostname;
    if (host !== c.RP_ID && !host.endsWith(`.${c.RP_ID}`)) {
      ctx.addIssue({
        code: 'custom',
        path: ['ORIGIN'],
        message: `Az ORIGIN hostja (${host}) nem egyezik az RP_ID-vel (${c.RP_ID}) és nem is aldomainje`,
      });
    }
    const local = host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1';
    if (origin.protocol !== 'https:' && !local) {
      ctx.addIssue({
        code: 'custom',
        path: ['ORIGIN'],
        message: 'Az ORIGIN csak https:// lehet (kivéve localhost) – a passkey és a PWA HTTPS-t igényel',
      });
    }
    if (origin.pathname !== '/' || origin.search) {
      ctx.addIssue({
        code: 'custom',
        path: ['ORIGIN'],
        message: 'Az ORIGIN-ben ne legyen útvonal (csak séma + host [+ port])',
      });
    }
  });

export type Config = z.infer<typeof ConfigSchema> & { secureCookies: boolean; origin: string };

const KEYS = Object.keys(ConfigSchema.shape);

export function loadConfig(env: Record<string, string | undefined> = {}): Config {
  const raw: Record<string, string | undefined> = {};
  for (const k of KEYS) raw[k] = env[k] ?? readEnv(k);
  // APP_PORT a compose-ban a hoston lévő port; a konténeren belül PORT.
  raw.PORT ??= readEnv('APP_PORT');
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  • ${i.path.join('.') || '?'}: ${i.message}`);
    throw new ConfigError(`Hibás beállítás – az alkalmazás nem indul el:\n${lines.join('\n')}`);
  }
  const c = parsed.data;
  const origin = new URL(c.ORIGIN).origin;
  return { ...c, origin, secureCookies: origin.startsWith('https:') };
}

export class ConfigError extends Error {}
