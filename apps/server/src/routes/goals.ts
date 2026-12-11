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

function latestWeight(db: Db, userId: string): number | null {
  return (
    db
      .select({ w: bodyMetrics.weightKg })
      .from(bodyMetrics)
      .where(
        and(eq(bodyMetrics.userId, userId), isNotNull(bodyMetrics.weightKg), isNull(bodyMetrics.deletedAt)),
      )
      .orderBy(desc(bodyMetrics.date), desc(bodyMetrics.createdAt))
      .limit(1)
      .get()?.w ?? null
  );
}

function profileOf(db: Db, userId: string): Partial<Profile> | null {
  const p = db.select().from(profiles).where(eq(profiles.userId, userId)).get();
  const w = latestWeight(db, userId);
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
    const profile = profileOf(db, uid);
    const full = ProfileSchema.safeParse(profile ?? {});
    return {
      profile,
      goal: goalFor(db, uid, todayISO()),
      suggestion: full.success ? suggestGoals(full.data) : null,
      history: db
        .select()
        .from(goals)
        .where(eq(goals.userId, uid))
        .orderBy(desc(goals.effectiveFrom))
        .limit(20)
        .all()
        .map((g) => ({ ...g, createdAt: g.createdAt.getTime() })),
    };
  });

  /** Profil mentése; a testsúly napi mérésként kerül a naplóba. Visszaadja a javasolt célt. */
  app.put('/api/profile', pre, async (req) => {
    const p = parse(ProfileSchema, req.body);
    const uid = req.user!.id;
    const today = todayISO();
    db.transaction((tx) => {
      const v = {
        sex: p.sex,
        birthYear: p.birthYear,
        heightCm: p.heightCm,
        activity: p.activity,
        goal: p.goal,
        goalRate: p.goalRate,
        updatedAt: new Date(),
      };
      tx.insert(profiles)
        .values({ userId: uid, ...v })
        .onConflictDoUpdate({ target: profiles.userId, set: v })
        .run();
      if (latestWeight(tx as unknown as Db, uid) !== p.weightKg) {
        const todayRow = tx
          .select({ id: bodyMetrics.id })
          .from(bodyMetrics)
          .where(and(eq(bodyMetrics.userId, uid), eq(bodyMetrics.date, today), isNull(bodyMetrics.deletedAt)))
          .get();
        if (todayRow)
          tx.update(bodyMetrics)
            .set({ weightKg: p.weightKg, updatedAt: new Date() })
            .where(eq(bodyMetrics.id, todayRow.id))
            .run();
        else
          tx.insert(bodyMetrics)
            .values({ id: crypto.randomUUID(), userId: uid, date: today, weightKg: p.weightKg })
            .run();
      }
    });
    return { profile: profileOf(db, uid), suggestion: suggestGoals(p) };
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
    db.insert(goals)
      .values({ userId: uid, effectiveFrom: from, manual, ...g })
      .onConflictDoUpdate({ target: [goals.userId, goals.effectiveFrom], set: { manual, ...g } })
      .run();
    return { goal: goalFor(db, uid, todayISO()) };
  });

  // ------------------------------------------------------------ testméretek
  app.get('/api/body', pre, async (req) => {
    const q = parse(z.object({ from: DateQ.optional(), to: DateQ.optional() }), req.query);
    const uid = req.user!.id;
    const rows = db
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
      .orderBy(asc(bodyMetrics.date), asc(bodyMetrics.createdAt))
      .all();
    return { items: rows.map(bodyDto) };
  });

  app.post('/api/body', pre, async (req) => {
    const b = parse(BodyInputSchema, req.body);
    const uid = req.user!.id;
    const ex = db
      .select({ userId: bodyMetrics.userId })
      .from(bodyMetrics)
      .where(eq(bodyMetrics.id, b.id))
      .get();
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
    const row = db
      .insert(bodyMetrics)
      .values({ id, userId: uid, ...values })
      .onConflictDoUpdate({
        target: bodyMetrics.id,
        set: { ...values, updatedAt: new Date(), deletedAt: null },
      })
      .returning()
      .get();
    return { item: bodyDto(row) };
  });

  app.delete('/api/body/:id', pre, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    db.update(bodyMetrics)
      .set({ deletedAt: new Date() })
      .where(and(eq(bodyMetrics.id, id), eq(bodyMetrics.userId, req.user!.id)))
      .run();
    return { ok: true };
  });
}
