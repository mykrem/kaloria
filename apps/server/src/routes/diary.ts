import { z } from 'zod';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  DEFAULT_MEALS,
  LogEntryInputSchema,
  WaterInputSchema,
  isValidISODate,
  scaleNutrients,
  sumNutrients,
  toBaseQty,
  type DayDto,
  type Goal,
  type LogEntryDto,
  type MealType,
} from '@kaloria/shared';
import type { Db } from '../db/index.js';
import { favorites, foods, goals, logEntries, mealTypes, waterLogs } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';

const DateQ = z.string().refine(isValidISODate, 'Érvénytelen dátum (ÉÉÉÉ-HH-NN)');
const IdParam = z.object({ id: z.string().uuid() });

type EntryRow = typeof logEntries.$inferSelect;

export function entryDto(r: EntryRow): LogEntryDto {
  return {
    id: r.id,
    date: r.date,
    mealTypeId: r.mealTypeId,
    foodId: r.foodId,
    name: r.name,
    brand: r.brand,
    source: r.source,
    amount: r.amount,
    unit: r.unit,
    grams: r.grams,
    kcal: r.kcal,
    protein: r.protein,
    carbs: r.carbs,
    sugar: r.sugar,
    fat: r.fat,
    satFat: r.satFat,
    fiber: r.fiber,
    salt: r.salt,
    note: r.note,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
  };
}

/** A felhasználó étkezései; első használatkor létrehozza az alapértelmezetteket. */
export function ensureMeals(db: Db, userId: string): MealType[] {
  let rows = db
    .select()
    .from(mealTypes)
    .where(eq(mealTypes.userId, userId))
    .orderBy(asc(mealTypes.sort))
    .all();
  if (rows.length === 0) {
    db.insert(mealTypes)
      .values(DEFAULT_MEALS.map((name, i) => ({ userId, name, sort: i })))
      .run();
    rows = db.select().from(mealTypes).where(eq(mealTypes.userId, userId)).orderBy(asc(mealTypes.sort)).all();
  }
  return rows.map((r) => ({ id: r.id, name: r.name, sort: r.sort, archived: r.archived }));
}

/** Az adott napon érvényes cél (a legutóbbi, ami nem későbbi). */
export function goalFor(db: Db, userId: string, date: string): Goal | null {
  const g = db
    .select()
    .from(goals)
    .where(and(eq(goals.userId, userId), lte(goals.effectiveFrom, date)))
    .orderBy(desc(goals.effectiveFrom))
    .limit(1)
    .get();
  return g
    ? {
        kcal: g.kcal,
        protein: g.protein,
        carbs: g.carbs,
        fat: g.fat,
        fiber: g.fiber,
        sugar: g.sugar,
        salt: g.salt,
        waterMl: g.waterMl,
      }
    : null;
}

export function dayDto(db: Db, userId: string, date: string): DayDto {
  const entries = db
    .select()
    .from(logEntries)
    .where(and(eq(logEntries.userId, userId), eq(logEntries.date, date), isNull(logEntries.deletedAt)))
    .orderBy(asc(logEntries.createdAt))
    .all()
    .map(entryDto);
  const water = db
    .select()
    .from(waterLogs)
    .where(and(eq(waterLogs.userId, userId), eq(waterLogs.date, date), isNull(waterLogs.deletedAt)))
    .orderBy(asc(waterLogs.createdAt))
    .all()
    .map((w) => ({ id: w.id, date: w.date, ml: w.ml, createdAt: w.createdAt.getTime() }));
  return {
    date,
    meals: ensureMeals(db, userId),
    entries,
    totals: sumNutrients(entries),
    goal: goalFor(db, userId, date),
    water,
    waterTotal: water.reduce((s, w) => s + w.ml, 0),
  };
}

export async function diaryRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireUser };
  const db = app.db;

  // ------------------------------------------------------------ étkezések
  app.get('/api/meals', pre, async (req) => ({ meals: ensureMeals(db, req.user!.id) }));

  app.post('/api/meals', pre, async (req) => {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(40) }), req.body);
    const uid = req.user!.id;
    const max = ensureMeals(db, uid).reduce((m, x) => Math.max(m, x.sort), -1);
    db.insert(mealTypes)
      .values({ userId: uid, name, sort: max + 1 })
      .run();
    return { meals: ensureMeals(db, uid) };
  });

  app.patch('/api/meals/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(40).optional(),
        sort: z.number().int().min(0).max(100).optional(),
        archived: z.boolean().optional(),
      }),
      req.body,
    );
    const r = db
      .update(mealTypes)
      .set(body)
      .where(and(eq(mealTypes.id, id), eq(mealTypes.userId, req.user!.id)))
      .returning({ id: mealTypes.id })
      .get();
    if (!r) throw notFound('Nincs ilyen étkezés.');
    return { meals: ensureMeals(db, req.user!.id) };
  });

  app.put('/api/meals/order', pre, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(30) }), req.body);
    const uid = req.user!.id;
    db.transaction((tx) => {
      ids.forEach((id, i) =>
        tx
          .update(mealTypes)
          .set({ sort: i })
          .where(and(eq(mealTypes.id, id), eq(mealTypes.userId, uid)))
          .run(),
      );
    });
    return { meals: ensureMeals(db, uid) };
  });

  // ------------------------------------------------------------ napi napló
  app.get('/api/log', pre, async (req) => {
    const { date } = parse(z.object({ date: DateQ }), req.query);
    return dayDto(db, req.user!.id, date);
  });

  /**
   * Létrehozás vagy frissítés (upsert az ügyfél által generált id-vel).
   * Offline szinkronnál ugyanaz a kérés többször is megérkezhet – ez idempotens.
   */
  app.post('/api/log', pre, async (req) => {
    const input = parse(LogEntryInputSchema, req.body);
    const uid = req.user!.id;
    const existing = db.select().from(logEntries).where(eq(logEntries.id, input.id)).get();
    if (existing && existing.userId !== uid) throw conflict('Ütköző azonosító.');
    if (existing && input.clientUpdatedAt && existing.updatedAt.getTime() > input.clientUpdatedAt) {
      // a szerveren frissebb változat van – azt adjuk vissza
      return { entry: entryDto(existing), stale: true };
    }
    if (input.mealTypeId) {
      const m = db
        .select({ id: mealTypes.id })
        .from(mealTypes)
        .where(and(eq(mealTypes.id, input.mealTypeId), eq(mealTypes.userId, uid)))
        .get();
      if (!m) throw badRequest('Ismeretlen étkezés.');
    }

    let values: Omit<typeof logEntries.$inferInsert, 'id' | 'userId'>;
    if (input.foodId) {
      const food = app.foods.get(input.foodId, uid);
      if (!food) throw badRequest('Ismeretlen élelmiszer.');
      const qty = toBaseQty(input.amount, input.unit, food);
      if (qty === null) throw badRequest(`A(z) „${input.unit}” egység ennél az ételnél nem használható.`);
      values = {
        date: input.date,
        mealTypeId: input.mealTypeId,
        foodId: food.id,
        name: input.name ?? food.name,
        brand: food.brand,
        source: food.source,
        amount: input.amount,
        unit: input.unit,
        grams: qty,
        ...scaleNutrients(food, qty),
        note: input.note ?? null,
      };
    } else {
      values = {
        date: input.date,
        mealTypeId: input.mealTypeId,
        foodId: null,
        name: input.name!,
        brand: input.brand ?? null,
        source: input.source ?? 'own',
        amount: input.amount,
        unit: input.unit,
        grams: input.grams ?? 0,
        ...input.nutrients!,
        note: input.note ?? null,
      };
    }
    const now = new Date(input.clientUpdatedAt ?? Date.now());
    const row = db
      .insert(logEntries)
      .values({ id: input.id, userId: uid, ...values, updatedAt: now })
      .onConflictDoUpdate({ target: logEntries.id, set: { ...values, updatedAt: now, deletedAt: null } })
      .returning()
      .get();
    return { entry: entryDto(row) };
  });

  app.delete('/api/log/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    // idempotens: már törölt / nem létező bejegyzésre is 200 (offline szinkron)
    db.update(logEntries)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(logEntries.id, id), eq(logEntries.userId, req.user!.id)))
      .run();
    return { ok: true };
  });

  /** Másolás egy másik napról (pl. tegnapról), opcionálisan csak egy étkezést. */
  app.post('/api/log/copy', pre, async (req) => {
    const body = parse(
      z.object({
        from: DateQ,
        to: DateQ,
        mealTypeId: z.string().uuid().nullish(),
        toMealTypeId: z.string().uuid().nullish(),
      }),
      req.body,
    );
    const uid = req.user!.id;
    const src = db
      .select()
      .from(logEntries)
      .where(
        and(
          eq(logEntries.userId, uid),
          eq(logEntries.date, body.from),
          isNull(logEntries.deletedAt),
          body.mealTypeId ? eq(logEntries.mealTypeId, body.mealTypeId) : undefined,
        ),
      )
      .all();
    if (src.length === 0) return { copied: 0, day: dayDto(db, uid, body.to) };
    db.insert(logEntries)
      .values(
        src.map(({ id: _id, createdAt: _c, updatedAt: _u, deletedAt: _d, ...r }) => ({
          ...r,
          id: crypto.randomUUID(),
          date: body.to,
          mealTypeId: body.toMealTypeId ?? r.mealTypeId,
        })),
      )
      .run();
    return { copied: src.length, day: dayDto(db, uid, body.to) };
  });

  /** Legutóbb (vagy ?sort=top: leggyakrabban) használt ételek gyors hozzáadáshoz, az utolsó mennyiséggel. */
  app.get('/api/log/recent', pre, async (req) => {
    const uid = req.user!.id;
    const { sort } = parse(z.object({ sort: z.enum(['recent', 'top']).default('recent') }), req.query ?? {});
    const rows = db
      .select({
        foodId: logEntries.foodId,
        last: sql<number>`max(${logEntries.createdAt})`.as('last'),
        uses: sql<number>`count(*)`.as('uses'),
      })
      .from(logEntries)
      .where(and(eq(logEntries.userId, uid), sql`${logEntries.foodId} is not null`))
      .groupBy(logEntries.foodId)
      .orderBy(...(sort === 'top' ? [desc(sql`uses`), desc(sql`last`)] : [desc(sql`last`)]))
      .limit(25)
      .all();
    const ids = rows.map((r) => r.foodId!);
    if (ids.length === 0) return { items: [] };
    const foodRows = db.select().from(foods).where(inArray(foods.id, ids)).all();
    const dtos = new Map(app.foods.toDto(foodRows, uid).map((f) => [f.id, f]));
    const lastAmounts = new Map(
      db
        .select({
          foodId: logEntries.foodId,
          amount: logEntries.amount,
          unit: logEntries.unit,
          createdAt: logEntries.createdAt,
        })
        .from(logEntries)
        .where(and(eq(logEntries.userId, uid), inArray(logEntries.foodId, ids)))
        .orderBy(asc(logEntries.createdAt))
        .all()
        .map((r) => [r.foodId!, { amount: r.amount, unit: r.unit }]),
    );
    return {
      items: rows
        .filter((r) => dtos.has(r.foodId!))
        .map((r) => ({ food: dtos.get(r.foodId!)!, uses: r.uses, last: lastAmounts.get(r.foodId!) ?? null })),
    };
  });

  app.get('/api/favorites', pre, async (req) => {
    const uid = req.user!.id;
    const favs = db
      .select()
      .from(favorites)
      .where(eq(favorites.userId, uid))
      .orderBy(desc(favorites.createdAt))
      .all();
    if (favs.length === 0) return { items: [] };
    const rows = db
      .select()
      .from(foods)
      .where(
        inArray(
          foods.id,
          favs.map((f) => f.foodId),
        ),
      )
      .all();
    const dtos = new Map(app.foods.toDto(rows, uid).map((f) => [f.id, f]));
    return {
      items: favs
        .filter((f) => dtos.has(f.foodId))
        .map((f) => ({
          food: dtos.get(f.foodId)!,
          last: f.defaultAmount && f.defaultUnit ? { amount: f.defaultAmount, unit: f.defaultUnit } : null,
        })),
    };
  });

  // ------------------------------------------------------------ víz
  app.post('/api/water', pre, async (req) => {
    const w = parse(WaterInputSchema, req.body);
    const uid = req.user!.id;
    const ex = db.select({ userId: waterLogs.userId }).from(waterLogs).where(eq(waterLogs.id, w.id)).get();
    if (ex && ex.userId !== uid) throw conflict('Ütköző azonosító.');
    db.insert(waterLogs)
      .values({ id: w.id, userId: uid, date: w.date, ml: w.ml })
      .onConflictDoUpdate({ target: waterLogs.id, set: { ml: w.ml, date: w.date, deletedAt: null } })
      .run();
    return dayDto(db, uid, w.date);
  });

  app.delete('/api/water/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    db.update(waterLogs)
      .set({ deletedAt: new Date() })
      .where(and(eq(waterLogs.id, id), eq(waterLogs.userId, req.user!.id)))
      .run();
    return { ok: true };
  });

  // ------------------------------------------------------------ időszak (statisztikához is)
  app.get('/api/log/range', pre, async (req) => {
    const { from, to } = parse(z.object({ from: DateQ, to: DateQ }), req.query);
    if (to < from) throw badRequest('A kezdő dátum nem lehet későbbi a záró dátumnál.');
    const uid = req.user!.id;
    const rows = db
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
      .where(
        and(
          eq(logEntries.userId, uid),
          gte(logEntries.date, from),
          lte(logEntries.date, to),
          isNull(logEntries.deletedAt),
        ),
      )
      .groupBy(logEntries.date)
      .orderBy(asc(logEntries.date))
      .all();
    return { days: rows };
  });
}
