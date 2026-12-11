/**
 * xAI Grok kliens – OpenAI-kompatibilis Responses API (`POST /v1/responses`), strukturált kimenettel
 * (`text.format: json_schema`). A választ mindig Zod-dal is ellenőrizzük.
 * A kulcs kizárólag a szerveren él; a kliens soha nem kapja meg.
 */
import { z } from 'zod';
import { and, count, eq, gte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { aiCalls, users } from '../db/schema.js';
import { decryptSecret } from '../lib/crypto.js';
import { HttpError } from '../lib/errors.js';
import { fetchWithRetry, UpstreamError } from '../lib/http.js';

export type AiKind = 'photo' | 'label' | 'text' | 'summary' | 'translate' | 'test';

export class AiError extends HttpError {
  constructor(status: number, code: string, message: string) {
    super(status, code, message);
  }
}

/** Zod → JSON Schema a strict structured outputhoz: minden mező kötelező, nincs extra mező. */
export function strictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
  const DROP = new Set([
    '$schema',
    'minimum',
    'maximum',
    'exclusiveMinimum',
    'exclusiveMaximum',
    'minLength',
    'maxLength',
    'maxItems',
    'minItems',
    'pattern',
    'format',
  ]);
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) if (!DROP.has(k)) o[k] = walk(v);
    if (o.type === 'object' && o.properties) {
      o.additionalProperties = false;
      o.required = Object.keys(o.properties as object);
    }
    return o;
  };
  return walk(js) as Record<string, unknown>;
}

export interface KeyInfo {
  key: string;
  ownKey: boolean;
  source: 'user' | 'settings' | 'env';
}

export interface CallInput<T> {
  kind: AiKind;
  userId: string | null;
  /** szöveges modell vagy vision modell */
  vision?: boolean;
  system: string;
  text: string;
  imageDataUrl?: string;
  schema: z.ZodType<T>;
  schemaName: string;
  maxOutputTokens?: number;
  /** limit-ellenőrzés kihagyása (pl. fordítás, teszt) */
  skipLimit?: boolean;
  timeoutMs?: number;
}

export interface CallResult<T> {
  data: T;
  model: string;
  usage: { input: number; output: number; cached: number; costUsd: number };
}

export class Grok {
  constructor(private app: FastifyInstance) {}

  private get fetch() {
    return this.app.overrides.fetch ?? fetch;
  }

  /** Globális kulcs: az admin által beállított (titkosított) felülírja az env-et. */
  globalKey(): KeyInfo | null {
    const enc = this.app.settings.get('xaiKeyEnc');
    if (enc) {
      try {
        return { key: decryptSecret(this.app.config.MASTER_KEY, enc), ownKey: false, source: 'settings' };
      } catch {
        this.app.log.error('A tárolt xAI kulcs nem fejthető vissza (megváltozott a MASTER_KEY?)');
      }
    }
    return this.app.config.XAI_API_KEY
      ? { key: this.app.config.XAI_API_KEY, ownKey: false, source: 'env' }
      : null;
  }

  keyFor(userId: string | null): KeyInfo | null {
    if (userId && this.app.settings.get('allowUserKeys')) {
      const u = this.app.db.select({ k: users.xaiKeyEnc }).from(users).where(eq(users.id, userId)).get();
      if (u?.k) {
        try {
          return { key: decryptSecret(this.app.config.MASTER_KEY, u.k), ownKey: true, source: 'user' };
        } catch {
          /* hibás saját kulcs → globális */
        }
      }
    }
    return this.globalKey();
  }

  model(vision: boolean) {
    const s = this.app.settings;
    return vision
      ? (s.get('grokVisionModel') ?? this.app.config.GROK_VISION_MODEL)
      : (s.get('grokTextModel') ?? this.app.config.GROK_TEXT_MODEL);
  }

  limitFor(userId: string): number {
    const u = this.app.db.select({ l: users.aiDailyLimit }).from(users).where(eq(users.id, userId)).get();
    return u?.l ?? this.app.settings.get('aiDailyLimit');
  }

  /** A mai (helyi idő szerinti) hívások száma, saját kulcsos és teszthívások nélkül. */
  usedToday(userId: string): number {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return (
      this.app.db
        .select({ c: count() })
        .from(aiCalls)
        .where(
          and(
            eq(aiCalls.userId, userId),
            gte(aiCalls.createdAt, start),
            eq(aiCalls.ownKey, false),
            sql`${aiCalls.kind} not in ('test', 'translate')`,
          ),
        )
        .get()?.c ?? 0
    );
  }

  private cost(input: number, output: number) {
    const s = this.app.settings;
    return (input * s.get('aiPriceInput') + output * s.get('aiPriceOutput')) / 1_000_000;
  }

  private record(v: Omit<typeof aiCalls.$inferInsert, 'id'>) {
    try {
      this.app.db.insert(aiCalls).values(v).run();
    } catch (e) {
      this.app.log.warn({ err: e }, 'ai_calls naplózás sikertelen');
    }
  }

  async call<T>(c: CallInput<T>): Promise<CallResult<T>> {
    const key = this.keyFor(c.userId);
    if (!key)
      throw new AiError(
        503,
        'ai_unavailable',
        'Az AI-funkciók nincsenek beállítva. Kérd meg az adminisztrátort, vagy rögzíts kézzel.',
      );
    if (c.userId && !key.ownKey && !c.skipLimit) {
      const limit = this.limitFor(c.userId);
      if (this.usedToday(c.userId) >= limit)
        throw new AiError(
          429,
          'ai_limit',
          `Elérted a napi AI-limitet (${limit} elemzés). Holnap újra próbálhatod, addig rögzíts kézzel.`,
        );
    }
    const model = this.model(Boolean(c.vision));
    const content: unknown[] = [{ type: 'input_text', text: c.text }];
    if (c.imageDataUrl) content.push({ type: 'input_image', image_url: c.imageDataUrl, detail: 'high' });
    const body = {
      model,
      store: false,
      max_output_tokens: c.maxOutputTokens ?? 2000,
      input: [
        { role: 'system', content: c.system },
        { role: 'user', content },
      ],
      text: {
        format: { type: 'json_schema', name: c.schemaName, schema: strictJsonSchema(c.schema), strict: true },
      },
    };
    const t0 = Date.now();
    const base = { userId: c.userId, kind: c.kind, model, ownKey: key.ownKey };
    let res: Response;
    try {
      res = await fetchWithRetry(`${this.app.config.XAI_BASE_URL.replace(/\/$/, '')}/responses`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key.key}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: c.timeoutMs ?? 60_000,
        retries: 2,
        backoffMs: 800,
        fetchImpl: this.fetch,
      });
    } catch (e) {
      const msg =
        e instanceof UpstreamError && e.status === 429
          ? 'Az xAI most túlterhelt vagy elfogyott a keret. Próbáld újra később.'
          : e instanceof UpstreamError && /Időtúllépés/.test(e.message)
            ? 'Az AI nem válaszolt időben. Próbáld újra, vagy rögzíts kézzel.'
            : 'Az AI-szolgáltatás most nem érhető el. Próbáld újra később, vagy rögzíts kézzel.';
      this.record({
        ...base,
        ok: false,
        error: (e as Error).message.slice(0, 300),
        latencyMs: Date.now() - t0,
      });
      throw new AiError(502, 'ai_upstream', msg);
    }
    const raw = (await res.json().catch(() => null)) as XaiResponse | null;
    if (!res.ok) {
      const detail =
        (typeof raw?.error === 'string' ? raw.error : raw?.error?.message) ?? `HTTP ${res.status}`;
      this.record({ ...base, ok: false, error: String(detail).slice(0, 300), latencyMs: Date.now() - t0 });
      if (res.status === 401 || res.status === 403)
        throw new AiError(
          502,
          'ai_key',
          key.ownKey
            ? 'A saját xAI API-kulcsod érvénytelen.'
            : 'Az xAI API-kulcs érvénytelen – szólj az adminisztrátornak.',
        );
      if (res.status === 404 || (res.status === 400 && /model/i.test(String(detail))))
        throw new AiError(502, 'ai_model', `A beállított modell („${model}”) nem elérhető.`);
      if (res.status === 400 && /image/i.test(String(detail)))
        throw new AiError(400, 'ai_image', 'Az AI nem tudta feldolgozni a képet. Próbálj másik fotót.');
      throw new AiError(502, 'ai_upstream', 'Az AI-szolgáltatás hibát adott. Próbáld újra később.');
    }
    const usage = {
      input: raw?.usage?.input_tokens ?? 0,
      output: raw?.usage?.output_tokens ?? 0,
      cached: raw?.usage?.input_tokens_details?.cached_tokens ?? 0,
      costUsd: 0,
    };
    usage.costUsd = this.cost(usage.input, usage.output);
    const text = extractText(raw);
    let data: T;
    try {
      data = c.schema.parse(JSON.parse(text ?? ''));
    } catch (e) {
      this.record({
        ...base,
        ok: false,
        error: 'érvénytelen válasz: ' + (e as Error).message.slice(0, 200),
        inputTokens: usage.input,
        outputTokens: usage.output,
        costUsd: usage.costUsd,
        latencyMs: Date.now() - t0,
      });
      throw new AiError(502, 'ai_invalid', 'Az AI válasza nem volt értelmezhető. Próbáld újra.');
    }
    this.record({
      ...base,
      ok: true,
      inputTokens: usage.input,
      outputTokens: usage.output,
      cachedTokens: usage.cached,
      costUsd: usage.costUsd,
      latencyMs: Date.now() - t0,
    });
    return { data, model, usage };
  }

  /** Kapcsolat tesztelése tokenköltség nélkül: modell-lista lekérése. */
  async test(key: string): Promise<{ ok: boolean; message: string; models?: string[] }> {
    try {
      const res = await fetchWithRetry(`${this.app.config.XAI_BASE_URL.replace(/\/$/, '')}/models`, {
        headers: { authorization: `Bearer ${key}` },
        timeoutMs: 10_000,
        retries: 1,
        fetchImpl: this.fetch,
      });
      if (res.status === 401 || res.status === 403) return { ok: false, message: 'Érvénytelen API-kulcs.' };
      if (!res.ok) return { ok: false, message: `Az xAI hibát adott (HTTP ${res.status}).` };
      const j = (await res.json()) as { data?: { id: string }[] };
      const models = (j.data ?? []).map((m) => m.id);
      const want = [this.model(true), this.model(false)];
      const missing = want.filter((m) => models.length && !models.includes(m));
      return missing.length
        ? {
            ok: false,
            models,
            message: `A kulcs működik, de ez a modell nem érhető el: ${[...new Set(missing)].join(', ')}.`,
          }
        : { ok: true, models, message: 'A kapcsolat működik.' };
    } catch {
      return { ok: false, message: 'Az xAI nem érhető el (hálózati hiba vagy időtúllépés).' };
    }
  }
}

interface XaiResponse {
  output_text?: string;
  output?: { type: string; content?: { type: string; text?: string }[] }[];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
  };
  error?: { message?: string } | string;
}

function extractText(r: XaiResponse | null): string | null {
  if (!r) return null;
  if (typeof r.output_text === 'string' && r.output_text) return r.output_text;
  for (const o of r.output ?? []) {
    if (o.type !== 'message') continue;
    for (const c of o.content ?? []) if (c.type === 'output_text' && c.text) return c.text;
  }
  return null;
}
