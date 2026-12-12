import { z } from 'zod';
import { and, asc, eq, getTableColumns, inArray, isNull } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Tx } from '../db/index.js';
import type { FastifyInstance } from 'fastify';
import {
  bodyMetrics,
  favorites,
  foodUnits,
  foods,
  goals,
  logEntries,
  mealTemplateItems,
  mealTemplates,
  mealTypes,
  profiles,
  recipeItems,
  recipes,
  users,
  waterLogs,
} from '../db/schema.js';
import { deleteUserCompletely } from '../lib/account.js';
import { badRequest, conflict } from '../lib/errors.js';
import { parse } from '../lib/validate.js';

/** Dátum típusú oszlopok → ms (export) / Date (import). */
function tsColumns(t: PgTable) {
  return Object.entries(getTableColumns(t))
    .filter(([, c]) => c.columnType === 'PgTimestamp')
    .map(([k]) => k);
}
const toJson = (t: PgTable) => {
  const ts = tsColumns(t);
  return (r: Record<string, unknown>) => {
    const o = { ...r };
    for (const k of ts) if (o[k] instanceof Date) o[k] = (o[k] as Date).getTime();
    return o;
  };
};
const fromJson = (t: PgTable) => {
  const ts = tsColumns(t);
  const cols = new Set(Object.keys(getTableColumns(t)));
  return (r: Record<string, unknown>) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r))
      if (cols.has(k)) o[k] = ts.includes(k) && typeof v === 'number' ? new Date(v) : v;
    return o;
  };
};

const ExportSchema = z.object({
  app: z.literal('kaloria'),
  version: z.literal(1),
  profile: z.record(z.string(), z.unknown()).nullable().optional(),
  goals: z.array(z.record(z.string(), z.unknown())).max(5000).default([]),
  meals: z.array(z.record(z.string(), z.unknown())).max(100).default([]),
  foods: z.array(z.record(z.string(), z.unknown())).max(50_000).default([]),
  foodUnits: z.array(z.record(z.string(), z.unknown())).max(100_000).default([]),
  recipes: z.array(z.record(z.string(), z.unknown())).max(10_000).default([]),
  recipeItems: z.array(z.record(z.string(), z.unknown())).max(200_000).default([]),
  favorites: z.array(z.record(z.string(), z.unknown())).max(10_000).default([]),
  entries: z.array(z.record(z.string(), z.unknown())).max(500_000).default([]),
  water: z.array(z.record(z.string(), z.unknown())).max(200_000).default([]),
  body: z.array(z.record(z.string(), z.unknown())).max(50_000).default([]),
  templates: z.array(z.record(z.string(), z.unknown())).max(2000).default([]),
  templateItems: z.array(z.record(z.string(), z.unknown())).max(50_000).default([]),
});

const csvCell = (v: unknown) => {
  if (v == null) return '';
  const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function accountRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireUser };
  const db = app.db;

  app.get(
    '/api/account/export',
    { ...pre, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const { format } = parse(z.object({ format: z.enum(['json', 'csv']).default('json') }), req.query);
      const uid = req.user!.id;
      const day = new Date().toISOString().slice(0, 10);

      if (format === 'csv') {
        const meals = new Map(
          (await db.select().from(mealTypes).where(eq(mealTypes.userId, uid))).map((m) => [m.id, m.name]),
        );
        const rows = await db
          .select()
          .from(logEntries)
          .where(and(eq(logEntries.userId, uid), isNull(logEntries.deletedAt)))
          .orderBy(asc(logEntries.date), asc(logEntries.createdAt));
        const head = [
          'Dátum',
          'Étkezés',
          'Étel',
          'Márka',
          'Mennyiség',
          'Egység',
          'Gramm',
          'kcal',
          'Fehérje (g)',
          'Szénhidrát (g)',
          'Cukor (g)',
          'Zsír (g)',
          'Telített zsír (g)',
          'Rost (g)',
          'Só (g)',
          'Forrás',
          'Megjegyzés',
        ];
        const lines = rows.map((r) =>
          [
            r.date,
            r.mealTypeId ? meals.get(r.mealTypeId) : '',
            r.name,
            r.brand,
            r.amount,
            r.unit,
            r.grams,
            r.kcal,
            r.protein,
            r.carbs,
            r.sugar,
            r.fat,
            r.satFat,
            r.fiber,
            r.salt,
            r.source,
            r.note,
          ]
            .map(csvCell)
            .join(';'),
        );
        // BOM + pontosvessző + tizedesvessző: a magyar Excel így nyitja meg helyesen
        return reply
          .header('content-type', 'text/csv; charset=utf-8')
          .header('content-disposition', `attachment; filename="kaloria-naplo-${day}.csv"`)
          .send('﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n');
      }

      const ownFoods = await db.select().from(foods).where(eq(foods.ownerId, uid));
      const ownRecipes = await db.select().from(recipes).where(eq(recipes.userId, uid));
      const ownTemplates = await db.select().from(mealTemplates).where(eq(mealTemplates.userId, uid));
      const data = {
        app: 'kaloria',
        version: 1,
        exportedAt: Date.now(),
        user: { username: req.user!.username, displayName: req.user!.displayName },
        profile: await (async () => {
          const p = (await db.select().from(profiles).where(eq(profiles.userId, uid)))[0];
          return p ? toJson(profiles)(p) : null;
        })(),
        goals: (await db.select().from(goals).where(eq(goals.userId, uid))).map(toJson(goals)),
        meals: (await db.select().from(mealTypes).where(eq(mealTypes.userId, uid))).map(toJson(mealTypes)),
        foods: ownFoods.map(toJson(foods)),
        foodUnits: ownFoods.length
          ? (
              await db
                .select()
                .from(foodUnits)
                .where(
                  inArray(
                    foodUnits.foodId,
                    ownFoods.map((f) => f.id),
                  ),
                )
            ).map(toJson(foodUnits))
          : [],
        recipes: ownRecipes.map(toJson(recipes)),
        recipeItems: ownRecipes.length
          ? (
              await db
                .select()
                .from(recipeItems)
                .where(
                  inArray(
                    recipeItems.recipeId,
                    ownRecipes.map((r) => r.id),
                  ),
                )
            ).map(toJson(recipeItems))
          : [],
        favorites: (await db.select().from(favorites).where(eq(favorites.userId, uid))).map(
          toJson(favorites),
        ),
        entries: (await db.select().from(logEntries).where(eq(logEntries.userId, uid))).map(
          toJson(logEntries),
        ),
        water: (await db.select().from(waterLogs).where(eq(waterLogs.userId, uid))).map(toJson(waterLogs)),
        body: (await db.select().from(bodyMetrics).where(eq(bodyMetrics.userId, uid))).map(
          toJson(bodyMetrics),
        ),
        templates: ownTemplates.map(toJson(mealTemplates)),
        templateItems: ownTemplates.length
          ? (
              await db
                .select()
                .from(mealTemplateItems)
                .where(
                  inArray(
                    mealTemplateItems.templateId,
                    ownTemplates.map((t) => t.id),
                  ),
                )
            ).map(toJson(mealTemplateItems))
          : [],
      };
      return reply
        .header('content-disposition', `attachment; filename="kaloria-export-${day}.json"`)
        .send(data);
    },
  );

  /**
   * Import korábbi JSON-exportból (akár másik szerverről). Meglévő azonosítójú sorokat nem írja felül;
   * más felhasználóhoz tartozó azonosítót kihagy. Minden sor a bejelentkezett felhasználóhoz kerül.
   */
  app.post(
    '/api/account/import',
    { ...pre, bodyLimit: 10 * 1024 * 1024, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req) => {
      const d = parse(ExportSchema, req.body);
      const uid = req.user!.id;
      const counts: Record<string, number> = {};
      const ins = async (
        tx: Tx,
        name: string,
        table: PgTable,
        rows: Record<string, unknown>[],
        patch: (r: Record<string, unknown>) => Record<string, unknown>,
      ) => {
        const conv = fromJson(table);
        let n = 0;
        for (const r of rows) {
          try {
            // mentési pont: egy hibás sor ne szakítsa meg az egész tranzakciót
            const res = await tx.transaction((sp) =>
              sp
                .insert(table)
                .values(patch(conv(r)) as never)
                .onConflictDoNothing()
                .returning(),
            );
            n += res.length;
          } catch {
            /* hibás / ütköző sor kihagyva */
          }
        }
        counts[name] = n;
      };
      await db.transaction(async (tx) => {
        if (d.profile) await ins(tx, 'profile', profiles, [d.profile], (r) => ({ ...r, userId: uid }));
        await ins(tx, 'goals', goals, d.goals, (r) => ({ ...r, userId: uid }));
        await ins(tx, 'meals', mealTypes, d.meals, (r) => ({ ...r, userId: uid }));
        await ins(tx, 'foods', foods, d.foods, (r) => ({ ...r, ownerId: uid }));
        await ins(tx, 'foodUnits', foodUnits, d.foodUnits, (r) => r);
        await ins(tx, 'recipes', recipes, d.recipes, (r) => ({ ...r, userId: uid }));
        await ins(tx, 'recipeItems', recipeItems, d.recipeItems, (r) => r);
        await ins(tx, 'favorites', favorites, d.favorites, (r) => ({ ...r, userId: uid }));
        await ins(tx, 'entries', logEntries, d.entries, (r) => ({ ...r, userId: uid }));
        await ins(tx, 'water', waterLogs, d.water, (r) => ({ ...r, userId: uid }));
        await ins(tx, 'body', bodyMetrics, d.body, (r) => ({ ...r, userId: uid }));
        await ins(tx, 'templates', mealTemplates, d.templates, (r) => ({ ...r, userId: uid }));
        // csak a saját (most beimportált vagy meglévő) menükhöz
        const mine = new Set(
          (
            await tx.select({ id: mealTemplates.id }).from(mealTemplates).where(eq(mealTemplates.userId, uid))
          ).map((t) => t.id),
        );
        await ins(
          tx,
          'templateItems',
          mealTemplateItems,
          d.templateItems.filter((r) => mine.has(String(r.templateId))),
          (r) => r,
        );
      });
      req.log.info({ counts }, 'adatimport');
      return { imported: counts };
    },
  );

  /** Fiók végleges törlése: a felhasználónév begépelésével kell megerősíteni. */
  app.delete('/api/account', pre, async (req, reply) => {
    const { confirm } = parse(z.object({ confirm: z.string() }), req.body);
    const u = req.user!;
    if (confirm.trim().toLowerCase() !== u.username.toLowerCase())
      throw badRequest('A megerősítéshez írd be pontosan a felhasználóneved.');
    if (u.role === 'admin') {
      const admins = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, 'admin'), eq(users.disabled, false)));
      const others = await db.select({ id: users.id }).from(users);
      if (admins.length === 1 && others.length > 1)
        throw conflict('Te vagy az egyetlen admin: előbb adj admin jogot valaki másnak.');
    }
    await app.destroySession(req, reply);
    await deleteUserCompletely(app, u.id); // a többi munkamenet kaszkádolva törlődik
    req.log.warn({ userId: u.id }, 'fiók törölve (saját kérésre)');
    return { ok: true };
  });
}
