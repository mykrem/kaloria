import { z } from 'zod';
import { and, asc, desc, eq, gte, isNull, isNotNull, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  BodyInputSchema,
  GoalSchema,
  ProfileSchema,
  isValidISODate,
  suggestGoals,
  todayISO,
  type BodyDto,
  type Profile,
} from '@kaloria/shared';
import type { Db } from '../db/index.js';
import { bodyMetrics, goals, profiles } from '../db/schema.js';
import { conflict } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { goalFor } from './diary.js';

const DateQ = z.string().refine(isValidISODate, 'Érvénytelen dátum');

async function latestWeight(db: Db, userId: string): Promise<number | null> {
  return (
    (
      await db
        .select({ w: bodyMetrics.weightKg })
        .from(bodyMetrics)
        .where(
          and(eq(bodyMetrics.userId, userId), isNotNull(bodyMetrics.weightKg), isNull(bodyMetrics.deletedAt)),
        )
        .orderBy(desc(bodyMetrics.date), desc(bodyMetrics.createdAt))
        .limit(1)
    )[0]?.w ?? null
  );
}

async function profileOf(db: Db, userId: string): Promise<Partial<Profile> | null> {
  const p = (await db.select().from(profiles).where(eq(profiles.userId, userId)))[0];
  const w = await latestWeight(db, userId);
  if (!p && w === null) return null;
  return {
    sex: p?.sex ?? undefined,
    birthYear: p?.birthYear ?? undefined,
    heightCm: p?.heightCm ?? undefined,
    activity: p?.activity ?? undefined,
    goal: p?.goal ?? undefined,
    goalRate: p?.goalRate ?? 0.5,
    weightKg: w ?? undefined,
  };
}

const bodyDto = (r: typeof bodyMetrics.$inferSelect): BodyDto => ({
  id: r.id,
  date: r.date,
  weightKg: r.weightKg,
  waistCm: r.waistCm,
  hipCm: r.hipCm,
  chestCm: r.chestCm,
  armCm: r.armCm,
  thighCm: r.thighCm,
  bodyFatPct: r.bodyFatPct,
  note: r.note,
  createdAt: r.createdAt.getTime(),
});

export async function goalRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireUser };
  const db = app.db;

  app.get('/api/goals', pre, async (req) => {
    const uid = req.user!.id;
    const profile = await profileOf(db, uid);
    const full = ProfileSchema.safeParse(profile ?? {});
    return {
      profile,
      goal: await goalFor(db, uid, todayISO()),
      suggestion: full.success ? suggestGoals(full.data) : null,
      history: (
        await db
          .select()
          .from(goals)
          .where(eq(goals.userId, uid))
          .orderBy(desc(goals.effectiveFrom))
          .limit(20)
      ).map((g) => ({ ...g, createdAt: g.createdAt.getTime() })),
    };
  });

  /** Profil mentése; a testsúly napi mérésként kerül a naplóba. Visszaadja a javasolt célt. */
  app.put('/api/profile', pre, async (req) => {
    const p = parse(ProfileSchema, req.body);
    const uid = req.user!.id;
    const today = todayISO();
    await db.transaction(async (tx) => {
      const v = {
        sex: p.sex,
        birthYear: p.birthYear,
        heightCm: p.heightCm,
        activity: p.activity,
        goal: p.goal,
        goalRate: p.goalRate,
        updatedAt: new Date(),
      };
      await tx
        .insert(profiles)
        .values({ userId: uid, ...v })
        .onConflictDoUpdate({ target: profiles.userId, set: v });
      if ((await latestWeight(tx as unknown as Db, uid)) !== p.weightKg) {
        const todayRow = (
          await tx
            .select({ id: bodyMetrics.id })
            .from(bodyMetrics)
            .where(
              and(eq(bodyMetrics.userId, uid), eq(bodyMetrics.date, today), isNull(bodyMetrics.deletedAt)),
            )
        )[0];
        if (todayRow)
          await tx
            .update(bodyMetrics)
            .set({ weightKg: p.weightKg, updatedAt: new Date() })
            .where(eq(bodyMetrics.id, todayRow.id));
        else
          await tx
            .insert(bodyMetrics)
            .values({ id: crypto.randomUUID(), userId: uid, date: today, weightKg: p.weightKg });
      }
    });
    return { profile: await profileOf(db, uid), suggestion: suggestGoals(p) };
  });

  /** Cél mentése (javasolt vagy kézzel felülírt), adott naptól érvényes. */
  app.put('/api/goals', pre, async (req) => {
    const body = parse(
      GoalSchema.extend({ effectiveFrom: DateQ.optional(), manual: z.boolean().default(false) }),
      req.body,
    );
    const uid = req.user!.id;
    const from = body.effectiveFrom ?? todayISO();
    const { effectiveFrom: _e, manual, ...g } = body;
    await db
      .insert(goals)
      .values({ userId: uid, effectiveFrom: from, manual, ...g })
      .onConflictDoUpdate({ target: [goals.userId, goals.effectiveFrom], set: { manual, ...g } });
    return { goal: await goalFor(db, uid, todayISO()) };
  });

  // ------------------------------------------------------------ testméretek
  app.get('/api/body', pre, async (req) => {
    const q = parse(z.object({ from: DateQ.optional(), to: DateQ.optional() }), req.query);
    const uid = req.user!.id;
    const rows = await db
      .select()
      .from(bodyMetrics)
      .where(
        and(
          eq(bodyMetrics.userId, uid),
          isNull(bodyMetrics.deletedAt),
          q.from ? gte(bodyMetrics.date, q.from) : undefined,
          q.to ? lte(bodyMetrics.date, q.to) : undefined,
        ),
      )
      .orderBy(asc(bodyMetrics.date), asc(bodyMetrics.createdAt));
    return { items: rows.map(bodyDto) };
  });

  app.post('/api/body', pre, async (req) => {
    const b = parse(BodyInputSchema, req.body);
    const uid = req.user!.id;
    const ex = (
      await db.select({ userId: bodyMetrics.userId }).from(bodyMetrics).where(eq(bodyMetrics.id, b.id))
    )[0];
    if (ex && ex.userId !== uid) throw conflict('Ütköző azonosító.');
    const { id, ...v } = b;
    const values = {
      date: v.date,
      weightKg: v.weightKg ?? null,
      waistCm: v.waistCm ?? null,
      hipCm: v.hipCm ?? null,
      chestCm: v.chestCm ?? null,
      armCm: v.armCm ?? null,
      thighCm: v.thighCm ?? null,
      bodyFatPct: v.bodyFatPct ?? null,
      note: v.note ?? null,
    };
    const row = (
      await db
        .insert(bodyMetrics)
        .values({ id, userId: uid, ...values })
        .onConflictDoUpdate({
          target: bodyMetrics.id,
          set: { ...values, updatedAt: new Date(), deletedAt: null },
        })
        .returning()
    )[0]!;
    return { item: bodyDto(row) };
  });

  app.delete('/api/body/:id', pre, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await db
      .update(bodyMetrics)
      .set({ deletedAt: new Date() })
      .where(and(eq(bodyMetrics.id, id), eq(bodyMetrics.userId, req.user!.id)));
    return { ok: true };
  });
}
