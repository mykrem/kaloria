import { z } from 'zod';
import { and, gte, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { aiCalls, users } from '../db/schema.js';
import { encryptSecret, maskSecret } from '../lib/crypto.js';
import { badRequest } from '../lib/errors.js';
import { parse } from '../lib/validate.js';

const ModelName = z
  .string()
  .trim()
  .regex(/^[\w.:-]{2,80}$/, 'Érvénytelen modellnév')
  .nullable();

export async function adminAiRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireAdmin };
  const s = app.settings;

  const view = () => {
    const k = app.ai.globalKey();
    return {
      configured: Boolean(k),
      source: k?.source ?? null,
      masked: k ? maskSecret(k.key) : null,
      envKey: Boolean(app.config.GROQ_API_KEY),
      visionModel: app.ai.model(true),
      textModel: app.ai.model(false),
      visionModelOverride: s.get('aiVisionModel'),
      textModelOverride: s.get('aiTextModel'),
      aiDailyLimit: s.get('aiDailyLimit'),
      aiPriceInput: s.get('aiPriceInput'),
      aiPriceOutput: s.get('aiPriceOutput'),
      aiPriceVisionInput: s.get('aiPriceVisionInput'),
      aiPriceVisionOutput: s.get('aiPriceVisionOutput'),
      allowUserKeys: s.get('allowUserKeys'),
    };
  };

  app.get('/api/admin/ai', pre, async () => view());

  app.put('/api/admin/ai', pre, async (req) => {
    const b = parse(
      z.object({
        /** undefined = nem változik, null = törlés (vissza az env-kulcsra) */
        key: z.string().trim().min(20).max(300).nullable().optional(),
        visionModel: ModelName.optional(),
        textModel: ModelName.optional(),
        aiDailyLimit: z.number().int().min(0).max(10_000).optional(),
        aiPriceInput: z.number().min(0).max(1000).optional(),
        aiPriceOutput: z.number().min(0).max(1000).optional(),
        aiPriceVisionInput: z.number().min(0).max(1000).optional(),
        aiPriceVisionOutput: z.number().min(0).max(1000).optional(),
        allowUserKeys: z.boolean().optional(),
      }),
      req.body,
    );
    if (b.key !== undefined) {
      if (b.key === null) await s.delete('aiKeyEnc');
      else await s.set('aiKeyEnc', encryptSecret(app.config.MASTER_KEY, b.key));
      req.log.info({ cleared: b.key === null }, 'Groq-kulcs módosítva');
    }
    if (b.visionModel !== undefined) await s.set('aiVisionModel', b.visionModel || null);
    if (b.textModel !== undefined) await s.set('aiTextModel', b.textModel || null);
    if (b.aiDailyLimit !== undefined) await s.set('aiDailyLimit', b.aiDailyLimit);
    if (b.aiPriceInput !== undefined) await s.set('aiPriceInput', b.aiPriceInput);
    if (b.aiPriceOutput !== undefined) await s.set('aiPriceOutput', b.aiPriceOutput);
    if (b.aiPriceVisionInput !== undefined) await s.set('aiPriceVisionInput', b.aiPriceVisionInput);
    if (b.aiPriceVisionOutput !== undefined) await s.set('aiPriceVisionOutput', b.aiPriceVisionOutput);
    if (b.allowUserKeys !== undefined) await s.set('allowUserKeys', b.allowUserKeys);
    return view();
  });

  /** „Kapcsolat tesztelése” – a megadott (még nem mentett) vagy a jelenlegi kulccsal. */
  app.post(
    '/api/admin/ai/test',
    { ...pre, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const { key } = parse(z.object({ key: z.string().trim().min(20).max(300).optional() }), req.body ?? {});
      const k = key ?? app.ai.globalKey()?.key;
      if (!k) throw badRequest('Nincs beállított API-kulcs.');
      const r = await app.ai.test(k);
      await app.db
        .insert(aiCalls)
        .values({ userId: req.user!.id, kind: 'test', model: '-', ok: r.ok, error: r.ok ? null : r.message });
      return r;
    },
  );

  /** Havi felhasználás felhasználónként (becsült költség USD-ben). */
  app.get('/api/admin/ai/usage', pre, async (req) => {
    const { month } = parse(
      z.object({
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/)
          .optional(),
      }),
      req.query,
    );
    const now = new Date();
    const [y, m] = (month ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`)
      .split('-')
      .map(Number);
    const from = new Date(y!, m! - 1, 1);
    const to = new Date(y!, m!, 1);
    const rows = await app.db
      .select({
        userId: aiCalls.userId,
        username: users.username,
        calls: sql<number>`count(*)`.mapWith(Number),
        failed: sql<number>`sum(case when ${aiCalls.ok} then 0 else 1 end)`.mapWith(Number),
        inputTokens: sql<number>`sum(${aiCalls.inputTokens})`.mapWith(Number),
        outputTokens: sql<number>`sum(${aiCalls.outputTokens})`.mapWith(Number),
        costUsd: sql<number>`round((sum(${aiCalls.costUsd}))::numeric, 4)`.mapWith(Number),
        ownKeyCalls: sql<number>`sum(case when ${aiCalls.ownKey} then 1 else 0 end)`.mapWith(Number),
      })
      .from(aiCalls)
      .leftJoin(users, sql`${users.id} = ${aiCalls.userId}`)
      .where(and(gte(aiCalls.createdAt, from), lt(aiCalls.createdAt, to)))
      .groupBy(aiCalls.userId, users.username)
      .orderBy(sql`sum(${aiCalls.costUsd}) desc`);
    const total = rows.reduce(
      (t, r) => ({
        calls: t.calls + r.calls,
        inputTokens: t.inputTokens + (r.inputTokens ?? 0),
        outputTokens: t.outputTokens + (r.outputTokens ?? 0),
        costUsd: Math.round((t.costUsd + (r.costUsd ?? 0)) * 10_000) / 10_000,
      }),
      { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    );
    return { month: `${y}-${String(m).padStart(2, '0')}`, users: rows, total };
  });
}
