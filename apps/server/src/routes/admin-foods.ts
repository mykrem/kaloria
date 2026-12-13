import { z } from 'zod';
import { and, asc, count, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { favorites, foodReports, foods, logEntries, recipeItems, users } from '../db/schema.js';
import {
  FOODS_EXPORT_FORMAT,
  FoodImportItemSchema,
  type DuplicateGroup,
  type FoodReportDto,
  type FoodsExport,
} from '@kaloria/shared';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { MergeError, normalizeName } from '../foods/service.js';

/**
 * Admin: a helyi élelmiszer-adatbázis böngészése, szerkesztése (a /api/foods/:id útvonalon), összevonása,
 * tömeges törlése/módosítása és JSON exportja/importja.
 */
export async function adminFoodRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireAdmin };

  /**
   * scope: user = a felhasználók által felvitt / ellenőrzött tételek (minden, ami nem AI), ai = AI-ételek
   * (szerkesztés, ellenőrzés után is ott maradnak), all = mind. pending=1: csak az ellenőrzésre várók.
   * A régi „verified” érték = user + ellenőrzött.
   */
  const Filter = z.object({
    q: z.string().trim().max(100).default(''),
    scope: z.enum(['user', 'ai', 'all', 'verified']).default('user'),
    pending: z
      .union([z.boolean(), z.enum(['0', '1'])])
      .transform((v) => v === true || v === '1')
      .default(false),
  });
  type Filter = z.infer<typeof Filter>;
  const whereOf = ({ q, scope, pending }: Filter) => {
    const conds = [];
    if (scope === 'user' || scope === 'verified') conds.push(sql`${foods.source} <> 'ai'`);
    if (scope === 'verified') conds.push(eq(foods.verified, true));
    if (scope === 'ai') conds.push(eq(foods.source, 'ai'));
    if (pending) conds.push(eq(foods.verified, false));
    if (q) {
      const n = `%${normalizeName(q).replace(/[%_]/g, '')}%`;
      const digits = q.replace(/\D/g, '');
      conds.push(or(like(foods.nameNorm, n), digits ? like(foods.barcode, `${digits}%`) : undefined)!);
    }
    return conds.length ? and(...conds) : undefined;
  };
  const Ids = z.array(z.string().uuid()).min(1).max(5000);

  app.get('/api/admin/foods', pre, async (req) => {
    const { page, ...f } = parse(
      Filter.extend({ page: z.coerce.number().int().min(0).max(10_000).default(0) }),
      req.query ?? {},
    );
    const size = 50;
    const where = whereOf(f);
    const uses =
      sql<number>`(select count(*) from ${logEntries} where ${logEntries.foodId} = ${foods.id})`.mapWith(
        Number,
      );
    const rows = await app.db
      .select({
        id: foods.id,
        name: foods.name,
        brand: foods.brand,
        barcode: foods.barcode,
        source: foods.source,
        basis: foods.basis,
        kcal: foods.kcal,
        protein: foods.protein,
        carbs: foods.carbs,
        fat: foods.fat,
        shared: foods.shared,
        verified: foods.verified,
        owner: users.username,
        uses,
        updatedAt: foods.updatedAt,
      })
      .from(foods)
      .leftJoin(users, eq(users.id, foods.ownerId))
      .where(where)
      .orderBy(asc(foods.nameNorm), desc(foods.updatedAt))
      .limit(size + 1)
      .offset(page * size);
    const total = (await app.db.select({ n: count() }).from(foods).where(where))[0]!.n;
    return { items: rows.slice(0, size), total, page, hasMore: rows.length > size };
  });

  app.post('/api/admin/foods/merge', pre, async (req) => {
    const { targetId, sourceIds } = parse(
      z.object({ targetId: z.string().uuid(), sourceIds: z.array(z.string().uuid()).min(1).max(50) }),
      req.body,
    );
    try {
      const r = await app.foods.merge(targetId, sourceIds);
      req.log.warn({ targetId, ...r }, 'élelmiszerek összevonva');
      return r;
    } catch (e) {
      if (e instanceof MergeError) throw badRequest(e.message);
      throw e;
    }
  });

  /**
   * Lehetséges duplikátumok: azonos normalizált név+márka vagy azonos vonalkód (a receptek nélkül).
   * A régebben (a duplikáció-ellenőrzés előtt) keletkezett párok összevonásához.
   */
  app.get('/api/admin/foods/duplicates', pre, async (req): Promise<{ groups: DuplicateGroup[] }> => {
    const notRecipe = sql`${foods.source} <> 'recipe'`;
    const byName = await app.db
      .select({ key: foods.nameNorm })
      .from(foods)
      .where(notRecipe)
      .groupBy(foods.nameNorm)
      .having(sql`count(*) > 1`)
      .limit(200);
    const byBarcode = await app.db
      .select({ key: foods.barcode })
      .from(foods)
      .where(and(notRecipe, sql`${foods.barcode} is not null`))
      .groupBy(foods.barcode)
      .having(sql`count(*) > 1`)
      .limit(200);
    const rows = await app.db
      .select()
      .from(foods)
      .where(
        and(
          notRecipe,
          or(
            byName.length
              ? inArray(
                  foods.nameNorm,
                  byName.map((r) => r.key),
                )
              : sql`false`,
            byBarcode.length
              ? inArray(
                  foods.barcode,
                  byBarcode.map((r) => r.key!),
                )
              : sql`false`,
          ),
        ),
      )
      .orderBy(desc(foods.verified), asc(foods.createdAt));
    const dtos = new Map((await app.foods.toDto(rows, req.user!.id)).map((f) => [f.id, f]));
    const ids = rows.map((r) => r.id);
    const countBy = async (
      col: typeof logEntries.foodId | typeof recipeItems.foodId | typeof favorites.foodId,
    ) => {
      if (ids.length === 0) return new Map<string, number>();
      const res = await app.db
        .select({ id: col, n: count() })
        .from(col.table)
        .where(inArray(col, ids))
        .groupBy(col);
      return new Map(res.map((r) => [r.id as string, r.n]));
    };
    const entries = await countBy(logEntries.foodId);
    const recipesN = await countBy(recipeItems.foodId);
    const favs = await countBy(favorites.foodId);
    const withUses = (id: string) => ({
      ...dtos.get(id)!,
      uses: { entries: entries.get(id) ?? 0, recipes: recipesN.get(id) ?? 0, favorites: favs.get(id) ?? 0 },
    });
    const groups: DuplicateGroup[] = [];
    const seen = new Set<string>();
    for (const b of byBarcode) {
      const g = rows.filter((r) => r.barcode === b.key);
      if (g.length < 2) continue;
      g.forEach((r) => seen.add(r.id));
      groups.push({ key: `barcode:${b.key}`, reason: 'barcode', foods: g.map((r) => withUses(r.id)) });
    }
    for (const n of byName) {
      const g = rows.filter((r) => r.nameNorm === n.key && !seen.has(r.id));
      if (g.length < 2) continue;
      groups.push({ key: `name:${n.key}`, reason: 'name', foods: g.map((r) => withUses(r.id)) });
    }
    return { groups };
  });

  // ------------------------------------------------------------ hibajelzések
  app.get('/api/admin/reports', pre, async (req): Promise<{ reports: FoodReportDto[]; open: number }> => {
    const { status } = parse(
      z.object({ status: z.enum(['open', 'resolved', 'rejected', 'all']).default('open') }),
      req.query ?? {},
    );
    const rows = await app.db
      .select({
        r: foodReports,
        user: users.username,
        food: {
          id: foods.id,
          name: foods.name,
          brand: foods.brand,
          source: foods.source,
          verified: foods.verified,
        },
      })
      .from(foodReports)
      .leftJoin(users, eq(users.id, foodReports.userId))
      .leftJoin(foods, eq(foods.id, foodReports.foodId))
      .where(status === 'all' ? undefined : eq(foodReports.status, status))
      .orderBy(desc(foodReports.createdAt))
      .limit(200);
    const open = (
      await app.db.select({ n: count() }).from(foodReports).where(eq(foodReports.status, 'open'))
    )[0]!.n;
    return {
      open,
      reports: rows.map(({ r, user, food }) => ({
        id: r.id,
        food: food?.id ? food : null,
        user,
        message: r.message,
        status: r.status,
        createdAt: r.createdAt.getTime(),
        resolvedAt: r.resolvedAt?.getTime() ?? null,
      })),
    };
  });

  app.patch('/api/admin/reports/:id', pre, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { status } = parse(z.object({ status: z.enum(['open', 'resolved', 'rejected']) }), req.body);
    const done = status !== 'open';
    const r = await app.db
      .update(foodReports)
      .set({ status, resolvedAt: done ? new Date() : null, resolvedBy: done ? req.user!.id : null })
      .where(eq(foodReports.id, id))
      .returning({ id: foodReports.id });
    if (!r.length) throw notFound('Nincs ilyen jelzés.');
    return { ok: true };
  });

  // ------------------------------------------------------------ tömeges műveletek
  app.post('/api/admin/foods/delete', pre, async (req) => {
    const { ids } = parse(z.object({ ids: Ids }), req.body);
    const r = await app.foods.bulkDelete(ids);
    req.log.warn({ deleted: r.deleted, skipped: r.skipped.length }, 'élelmiszerek törölve (admin)');
    return r;
  });

  app.post('/api/admin/foods/update', pre, async (req) => {
    const { ids, set } = parse(
      z.object({
        ids: Ids,
        set: z.object({ verified: z.boolean() }),
      }),
      req.body,
    );
    const n = (
      await app.db
        .update(foods)
        .set({ ...set, updatedAt: new Date() })
        .where(inArray(foods.id, ids))
        .returning({ id: foods.id })
    ).length;
    return { updated: n };
  });

  /** Export: a kijelöltek, vagy (ids nélkül) a szűrőnek megfelelő összes tétel. */
  app.post('/api/admin/foods/export', pre, async (req): Promise<FoodsExport> => {
    const b = parse(Filter.extend({ ids: Ids.optional() }), req.body ?? {});
    const ids =
      b.ids ??
      (await app.db.select({ id: foods.id }).from(foods).where(whereOf(b)).orderBy(asc(foods.nameNorm))).map(
        (r) => r.id,
      );
    return {
      format: FOODS_EXPORT_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      items: await app.foods.exportItems(ids),
    };
  });

  /** Import: tételenként; a hibás tétel nem akasztja meg a többit. */
  app.post(
    '/api/admin/foods/import',
    { ...pre, bodyLimit: 25 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const body = req.body as { format?: unknown; items?: unknown } | unknown[] | null;
      const raw = Array.isArray(body) ? body : body?.items;
      if (!Array.isArray(raw)) throw badRequest('A fájl nem élelmiszer-export (hiányzik az "items" lista).');
      if (raw.length > 10_000) throw badRequest('Egyszerre legfeljebb 10 000 tétel importálható.');
      let created = 0;
      let updated = 0;
      const failed: { index: number; name: string | null; error: string }[] = [];
      for (const [index, it] of raw.entries()) {
        const p = FoodImportItemSchema.safeParse(it);
        const name = (it as { name?: unknown })?.name;
        if (!p.success) {
          failed.push({
            index,
            name: typeof name === 'string' ? name : null,
            error: p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
          });
          continue;
        }
        try {
          if ((await app.foods.importItem(p.data, req.user!.id)) === 'created') created++;
          else updated++;
        } catch (e) {
          failed.push({ index, name: p.data.name, error: (e as Error).message });
        }
      }
      req.log.warn({ created, updated, failed: failed.length }, 'élelmiszer-import (admin)');
      return { created, updated, failed: failed.slice(0, 100), failedCount: failed.length };
    },
  );
}
