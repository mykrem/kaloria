/**
 * Groq kliens – OpenAI-kompatibilis Chat Completions API (`POST /openai/v1/chat/completions`),
 * strukturált kimenettel (`response_format: json_schema`, strict). Ha a modell nem támogatja a szigorú
 * sémát, JSON-módra vált (a séma a promptba kerül). A választ mindig Zod-dal is ellenőrizzük.
 * A kulcs kizárólag a szerveren él; a kliens soha nem kapja meg.
 */
import { z } from 'zod';
import { and, count, eq, gte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { aiCalls, users } from '../db/schema.js';
import { decryptSecret } from '../lib/crypto.js';
import { HttpError } from '../lib/errors.js';
import { fetchWithRetry, UpstreamError } from '../lib/http.js';

export type AiKind =
  'photo' | 'label' | 'text' | 'generate' | 'portion' | 'dedupe' | 'summary' | 'translate' | 'test';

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
  /** a kimeneti keret – reasoning-modelleknél a gondolkodás is ebbe számít */
  maxOutputTokens?: number;
  /** gpt-oss reasoning-modellek gondolkodási mélysége (alapból medium) */
  reasoning?: 'low' | 'medium' | 'high';
  /** limit-ellenőrzés kihagyása (pl. fordítás, teszt) */
  skipLimit?: boolean;
  timeoutMs?: number;
}

export interface CallResult<T> {
  data: T;
  model: string;
  usage: { input: number; output: number; cached: number; costUsd: number };
}

/** Modellek, amelyeknél a Groq szigorú (constrained decoding) JSON-sémát támogat. */
const STRICT_SCHEMA_RE = /gpt-oss|qwen3|muse-spark/i;

export class Groq {
  constructor(private app: FastifyInstance) {}

  private get fetch() {
    return this.app.overrides.fetch ?? fetch;
  }

  private get baseUrl() {
    return this.app.config.GROQ_BASE_URL.replace(/\/$/, '');
  }

  /** Globális kulcs: az admin által beállított (titkosított) felülírja az env-et. */
  globalKey(): KeyInfo | null {
    const enc = this.app.settings.get('aiKeyEnc');
    if (enc) {
      try {
        return { key: decryptSecret(this.app.config.MASTER_KEY, enc), ownKey: false, source: 'settings' };
      } catch {
        this.app.log.error('A tárolt Groq-kulcs nem fejthető vissza (megváltozott a MASTER_KEY?)');
      }
    }
    return this.app.config.GROQ_API_KEY
      ? { key: this.app.config.GROQ_API_KEY, ownKey: false, source: 'env' }
      : null;
  }

  async keyFor(userId: string | null): Promise<KeyInfo | null> {
    if (userId && this.app.settings.get('allowUserKeys')) {
      const u = (await this.app.db.select({ k: users.aiKeyEnc }).from(users).where(eq(users.id, userId)))[0];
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
      ? (s.get('aiVisionModel') ?? this.app.config.GROQ_VISION_MODEL)
      : (s.get('aiTextModel') ?? this.app.config.GROQ_TEXT_MODEL);
  }

  async limitFor(userId: string): Promise<number> {
    const u = (
      await this.app.db.select({ l: users.aiDailyLimit }).from(users).where(eq(users.id, userId))
    )[0];
    return u?.l ?? this.app.settings.get('aiDailyLimit');
  }

  /** A mai (helyi idő szerinti) hívások száma, saját kulcsos és teszthívások nélkül. */
  async usedToday(userId: string): Promise<number> {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return (
      (
        await this.app.db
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
      )[0]?.c ?? 0
    );
  }

  private cost(vision: boolean, input: number, output: number) {
    const s = this.app.settings;
    const [pin, pout] = vision
      ? [s.get('aiPriceVisionInput'), s.get('aiPriceVisionOutput')]
      : [s.get('aiPriceInput'), s.get('aiPriceOutput')];
    return (input * pin + output * pout) / 1_000_000;
  }

  private async record(v: Omit<typeof aiCalls.$inferInsert, 'id'>) {
    try {
      await this.app.db.insert(aiCalls).values(v);
    } catch (e) {
      this.app.log.warn({ err: e }, 'ai_calls naplózás sikertelen');
    }
  }

  private buildBody<T>(c: CallInput<T>, model: string, strict: boolean) {
    const schema = strictJsonSchema(c.schema);
    const system = strict
      ? c.system
      : `${c.system}\n\nVálaszolj KIZÁRÓLAG egyetlen érvényes JSON-objektummal, pontosan ennek a JSON Schemának ` +
        `megfelelően (minden mező kötelező):\n${JSON.stringify(schema)}`;
    const user = c.imageDataUrl
      ? [
          { type: 'text', text: c.text },
          { type: 'image_url', image_url: { url: c.imageDataUrl } },
        ]
      : c.text;
    return {
      model,
      max_completion_tokens: c.maxOutputTokens ?? 8000,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      response_format: strict
        ? { type: 'json_schema', json_schema: { name: c.schemaName, schema, strict: true } }
        : { type: 'json_object' },
      ...(/gpt-oss/i.test(model)
        ? { reasoning_effort: c.reasoning ?? 'medium', include_reasoning: false }
        : {}),
    };
  }

  private async post(key: string, body: unknown, timeoutMs: number) {
    return fetchWithRetry(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      timeoutMs,
      retries: 2,
      backoffMs: 800,
      fetchImpl: this.fetch,
    });
  }

  async call<T>(c: CallInput<T>): Promise<CallResult<T>> {
    const key = await this.keyFor(c.userId);
    if (!key)
      throw new AiError(
        503,
        'ai_unavailable',
        'Az AI-funkciók nincsenek beállítva. Kérd meg az adminisztrátort, vagy rögzíts kézzel.',
      );
    if (c.userId && !key.ownKey && !c.skipLimit) {
      const limit = await this.limitFor(c.userId);
      // 0 = korlátlan
      if (limit > 0 && (await this.usedToday(c.userId)) >= limit)
        throw new AiError(
          429,
          'ai_limit',
          `Elérted a napi AI-limitet (${limit} elemzés). Holnap újra próbálhatod, addig rögzíts kézzel.`,
        );
    }
    const vision = Boolean(c.vision);
    const model = this.model(vision);
    const timeoutMs = c.timeoutMs ?? 60_000;
    let strict = STRICT_SCHEMA_RE.test(model);
    const t0 = Date.now();
    const base = { userId: c.userId, kind: c.kind, model, ownKey: key.ownKey };
    let res: Response;
    let raw: GroqResponse | null;
    try {
      res = await this.post(key.key, this.buildBody(c, model, strict), timeoutMs);
      raw = (await res.json().catch(() => null)) as GroqResponse | null;
      // a modell mégsem támogatja a szigorú sémát (pl. képpel) → egyszer újra JSON-módban
      if (strict && res.status === 400 && /response_format|json_schema|structured/i.test(errorText(raw))) {
        strict = false;
        res = await this.post(key.key, this.buildBody(c, model, false), timeoutMs);
        raw = (await res.json().catch(() => null)) as GroqResponse | null;
      }
    } catch (e) {
      const msg =
        e instanceof UpstreamError && e.status === 429
          ? 'A Groq most túlterhelt, vagy elfogyott a keret. Próbáld újra később.'
          : e instanceof UpstreamError && /Időtúllépés/.test(e.message)
            ? 'Az AI nem válaszolt időben. Próbáld újra, vagy rögzíts kézzel.'
            : 'Az AI-szolgáltatás most nem érhető el. Próbáld újra később, vagy rögzíts kézzel.';
      await this.record({
        ...base,
        ok: false,
        error: (e as Error).message.slice(0, 300),
        latencyMs: Date.now() - t0,
      });
      throw new AiError(502, 'ai_upstream', msg);
    }
    if (!res.ok) {
      const detail = errorText(raw) || `HTTP ${res.status}`;
      const code = typeof raw?.error === 'object' ? (raw.error.code ?? '') : '';
      await this.record({ ...base, ok: false, error: detail.slice(0, 300), latencyMs: Date.now() - t0 });
      if (res.status === 401 || res.status === 403)
        throw new AiError(
          502,
          'ai_key',
          key.ownKey
            ? 'A saját Groq API-kulcsod érvénytelen.'
            : 'A Groq API-kulcs érvénytelen – szólj az adminisztrátornak.',
        );
      if (res.status === 404 || code === 'model_not_found' || (res.status === 400 && /model/i.test(detail)))
        throw new AiError(502, 'ai_model', `A beállított modell („${model}”) nem elérhető.`);
      if (res.status === 413)
        throw new AiError(400, 'ai_image', 'A kép túl nagy az AI számára. Próbálj kisebb fotót.');
      if (res.status === 400 && /image/i.test(detail))
        throw new AiError(400, 'ai_image', 'Az AI nem tudta feldolgozni a képet. Próbálj másik fotót.');
      if (code === 'json_validate_failed' || /does not match the expected schema/i.test(detail))
        throw new AiError(502, 'ai_invalid', 'Az AI válasza nem volt értelmezhető. Próbáld újra.');
      throw new AiError(502, 'ai_upstream', 'Az AI-szolgáltatás hibát adott. Próbáld újra később.');
    }
    const usage = {
      input: raw?.usage?.prompt_tokens ?? 0,
      output: raw?.usage?.completion_tokens ?? 0,
      cached: raw?.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      costUsd: 0,
    };
    usage.costUsd = this.cost(vision, usage.input, usage.output);
    const choice = raw?.choices?.[0];
    let data: T;
    try {
      if (choice?.finish_reason === 'length') throw new Error('a válasz túl hosszú (max_completion_tokens)');
      data = c.schema.parse(parseJsonLoose(choice?.message?.content ?? ''));
    } catch (e) {
      await this.record({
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
    await this.record({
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
      const res = await fetchWithRetry(`${this.baseUrl}/models`, {
        headers: { authorization: `Bearer ${key}` },
        timeoutMs: 10_000,
        retries: 1,
        fetchImpl: this.fetch,
      });
      if (res.status === 401 || res.status === 403) return { ok: false, message: 'Érvénytelen API-kulcs.' };
      if (!res.ok) return { ok: false, message: `A Groq hibát adott (HTTP ${res.status}).` };
      const j = (await res.json()) as { data?: { id: string; active?: boolean }[] };
      const models = (j.data ?? []).filter((m) => m.active !== false).map((m) => m.id);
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
      return { ok: false, message: 'A Groq nem érhető el (hálózati hiba vagy időtúllépés).' };
    }
  }
}

interface GroqResponse {
  choices?: { finish_reason?: string; message?: { content?: string | null } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
  error?: { message?: string; code?: string; type?: string } | string;
}

function errorText(r: GroqResponse | null): string {
  if (!r?.error) return '';
  return typeof r.error === 'string' ? r.error : (r.error.message ?? '');
}

/** JSON a modell válaszából: esetleges <think>…</think> blokk és kódkerítés nélkül. */
export function parseJsonLoose(text: string): unknown {
  const t = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')
    .trim();
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error('nem JSON');
  }
}
