import { z } from 'zod';
import { and, asc, desc, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { isValidISODate } from '@kaloria/shared';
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

    const days = db
      .select({
        date: logEntries.date,
        kcal: sql<number>`round(sum(${logEntries.kcal}), 1)`,
        protein: sql<number>`round(sum(${logEntries.protein}), 1)`,
        carbs: sql<number>`round(sum(${logEntries.carbs}), 1)`,
        fat: sql<number>`round(sum(${logEntries.fat}), 1)`,
        fiber: sql<number>`round(sum(coalesce(${logEntries.fiber}, 0)), 1)`,
        sugar: sql<number>`round(sum(coalesce(${logEntries.sugar}, 0)), 1)`,
        salt: sql<number>`round(sum(coalesce(${logEntries.salt}, 0)), 2)`,
        entries: sql<number>`count(*)`,
      })
      .from(logEntries)
      .where(live)
      .groupBy(logEntries.date)
      .orderBy(asc(logEntries.date))
      .all();

    const water = db
      .select({ date: waterLogs.date, ml: sql<number>`sum(${waterLogs.ml})` })
      .from(waterLogs)
      .where(
        and(
          eq(waterLogs.userId, uid),
          gte(waterLogs.date, from),
          lte(waterLogs.date, to),
          isNull(waterLogs.deletedAt),
        ),
      )
      .groupBy(waterLogs.date)
      .all();

    // a periódusban érvényes célok (a kezdőnap előtti utolsóval együtt)
    const before = db
      .select()
      .from(goals)
      .where(and(eq(goals.userId, uid), lte(goals.effectiveFrom, from)))
      .orderBy(desc(goals.effectiveFrom))
      .limit(1)
      .all();
    const within = db
      .select()
      .from(goals)
      .where(and(eq(goals.userId, uid), gte(goals.effectiveFrom, from), lte(goals.effectiveFrom, to)))
      .orderBy(asc(goals.effectiveFrom))
      .all();
    const goalList = [...before, ...within.filter((g) => !before.some((b) => b.id === g.id))].map((g) => ({
      effectiveFrom: g.effectiveFrom,
      kcal: g.kcal,
      protein: g.protein,
      carbs: g.carbs,
      fat: g.fat,
      waterMl: g.waterMl,
    }));

    const weights = db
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
      .orderBy(asc(bodyMetrics.date))
      .all();

    const topFoods = db
      .select({
        name: logEntries.name,
        kcal: sql<number>`round(sum(${logEntries.kcal}))`,
        count: sql<number>`count(*)`,
      })
      .from(logEntries)
      .where(live)
      .groupBy(logEntries.name)
      .orderBy(desc(sql`sum(${logEntries.kcal})`))
      .limit(10)
      .all();

    const byMeal = db
      .select({
        name: sql<string>`coalesce(${mealTypes.name}, 'Egyéb')`,
        kcal: sql<number>`round(sum(${logEntries.kcal}))`,
      })
      .from(logEntries)
      .leftJoin(mealTypes, eq(mealTypes.id, logEntries.mealTypeId))
      .where(live)
      .groupBy(mealTypes.name)
      .orderBy(asc(sql`min(${mealTypes.sort})`))
      .all();

    const bySource = db
      .select({ source: logEntries.source, count: sql<number>`count(*)` })
      .from(logEntries)
      .where(live)
      .groupBy(logEntries.source)
      .all();

    return { from, to, days, water, goals: goalList, weights, topFoods, byMeal, bySource };
  });
}
