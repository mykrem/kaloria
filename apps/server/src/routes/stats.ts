import { z } from 'zod';
import { and, asc, desc, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { addDays, estimateTdee, isValidISODate } from '@kaloria/shared';
import { bodyMetrics, goals, logEntries, mealTypes, waterLogs } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';
import { parse } from '../lib/validate.js';

const DateQ = z.string().refine(isValidISODate, 'Érvénytelen dátum');

export async function statsRoutes(app: FastifyInstance) {
  const db = app.db;

  app.get('/api/stats', { preHandler: app.requireUser }, async (req) => {
    const { from, to } = parse(z.object({ from: DateQ, to: DateQ }), req.query);
    if (to < from) throw badRequest('A kezdő dátum nem lehet későbbi a záró dátumnál.');
    const uid = req.user!.id;
    const live = and(
      eq(logEntries.userId, uid),
      gte(logEntries.date, from),
      lte(logEntries.date, to),
      isNull(logEntries.deletedAt),
    );

    const days = await db
      .select({
        date: logEntries.date,
        kcal: sql<number>`round((sum(${logEntries.kcal}))::numeric, 1)`.mapWith(Number),
        protein: sql<number>`round((sum(${logEntries.protein}))::numeric, 1)`.mapWith(Number),
        carbs: sql<number>`round((sum(${logEntries.carbs}))::numeric, 1)`.mapWith(Number),
        fat: sql<number>`round((sum(${logEntries.fat}))::numeric, 1)`.mapWith(Number),
        fiber: sql<number>`round((sum(coalesce(${logEntries.fiber}, 0)))::numeric, 1)`.mapWith(Number),
        sugar: sql<number>`round((sum(coalesce(${logEntries.sugar}, 0)))::numeric, 1)`.mapWith(Number),
        salt: sql<number>`round((sum(coalesce(${logEntries.salt}, 0)))::numeric, 2)`.mapWith(Number),
        satFat: sql<number>`round((sum(coalesce(${logEntries.satFat}, 0)))::numeric, 1)`.mapWith(Number),
        entries: sql<number>`count(*)`.mapWith(Number),
      })
      .from(logEntries)
      .where(live)
      .groupBy(logEntries.date)
      .orderBy(asc(logEntries.date));

    const water = await db
      .select({ date: waterLogs.date, ml: sql<number>`sum(${waterLogs.ml})`.mapWith(Number) })
      .from(waterLogs)
      .where(
        and(
          eq(waterLogs.userId, uid),
          gte(waterLogs.date, from),
          lte(waterLogs.date, to),
          isNull(waterLogs.deletedAt),
        ),
      )
      .groupBy(waterLogs.date);

    // a periódusban érvényes célok (a kezdőnap előtti utolsóval együtt)
    const before = await db
      .select()
      .from(goals)
      .where(and(eq(goals.userId, uid), lte(goals.effectiveFrom, from)))
      .orderBy(desc(goals.effectiveFrom))
      .limit(1);
    const within = await db
      .select()
      .from(goals)
      .where(and(eq(goals.userId, uid), gte(goals.effectiveFrom, from), lte(goals.effectiveFrom, to)))
      .orderBy(asc(goals.effectiveFrom));
    const goalList = [...before, ...within.filter((g) => !before.some((b) => b.id === g.id))].map((g) => ({
      effectiveFrom: g.effectiveFrom,
      kcal: g.kcal,
      protein: g.protein,
      carbs: g.carbs,
      fat: g.fat,
      fiber: g.fiber,
      sugar: g.sugar,
      salt: g.salt,
      waterMl: g.waterMl,
    }));

    const weights = await db
      .select({ date: bodyMetrics.date, weightKg: bodyMetrics.weightKg })
      .from(bodyMetrics)
      .where(
        and(
          eq(bodyMetrics.userId, uid),
          gte(bodyMetrics.date, from),
          lte(bodyMetrics.date, to),
          isNotNull(bodyMetrics.weightKg),
          isNull(bodyMetrics.deletedAt),
        ),
      )
      .orderBy(asc(bodyMetrics.date));

    const topFoods = await db
      .select({
        name: logEntries.name,
        kcal: sql<number>`round((sum(${logEntries.kcal}))::numeric, 0)`.mapWith(Number),
        count: sql<number>`count(*)`.mapWith(Number),
      })
      .from(logEntries)
      .where(live)
      .groupBy(logEntries.name)
      .orderBy(desc(sql`sum(${logEntries.kcal})`))
      .limit(10);

    const byMeal = await db
      .select({
        name: sql<string>`coalesce(${mealTypes.name}, 'Egyéb')`,
        kcal: sql<number>`round((sum(${logEntries.kcal}))::numeric, 0)`.mapWith(Number),
      })
      .from(logEntries)
      .leftJoin(mealTypes, eq(mealTypes.id, logEntries.mealTypeId))
      .where(live)
      .groupBy(mealTypes.name)
      .orderBy(asc(sql`min(${mealTypes.sort})`));

    const bySource = await db
      .select({ source: logEntries.source, count: sql<number>`count(*)`.mapWith(Number) })
      .from(logEntries)
      .where(live)
      .groupBy(logEntries.source);

    // adaptív TDEE: mindig az utolsó 28 nap (a választott időszaktól függetlenül)
    const tFrom = addDays(to, -27);
    const tIntake = await db
      .select({
        date: logEntries.date,
        kcal: sql<number>`sum(${logEntries.kcal})`.mapWith(Number),
      })
      .from(logEntries)
      .where(
        and(
          eq(logEntries.userId, uid),
          gte(logEntries.date, tFrom),
          lte(logEntries.date, to),
          isNull(logEntries.deletedAt),
        ),
      )
      .groupBy(logEntries.date);
    const tWeights = await db
      .select({ date: bodyMetrics.date, weightKg: bodyMetrics.weightKg })
      .from(bodyMetrics)
      .where(
        and(
          eq(bodyMetrics.userId, uid),
          gte(bodyMetrics.date, tFrom),
          lte(bodyMetrics.date, to),
          isNotNull(bodyMetrics.weightKg),
          isNull(bodyMetrics.deletedAt),
        ),
      );
    const tdee = estimateTdee(
      tIntake,
      tWeights.map((w) => ({ date: w.date, weightKg: w.weightKg! })),
      28,
    );

    return { from, to, days, water, goals: goalList, weights, topFoods, byMeal, bySource, tdee };
  });
}
