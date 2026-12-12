import { z } from 'zod';
import { and, asc, count, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { foods, logEntries, users } from '../db/schema.js';
import { FOODS_EXPORT_FORMAT, FoodImportItemSchema, type FoodsExport } from '@kaloria/shared';
import { badRequest } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { MergeError, normalizeName } from '../foods/service.js';

/**
 * Admin: a helyi élelmiszer-adatbázis böngészése, szerkesztése (a /api/foods/:id útvonalon), összevonása,
 * tömeges törlése/módosítása és JSON exportja/importja.
 */
export async function adminFoodRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireAdmin };

  const Filter = z.object({
    q: z.string().trim().max(100).default(''),
    scope: z.enum(['verified', 'external', 'all']).default('verified'),
  });
  type Filter = z.infer<typeof Filter>;
  const whereOf = ({ q, scope }: Filter) => {
    const conds = [];
    if (scope === 'verified') conds.push(eq(foods.verified, true));
    if (scope === 'external') conds.push(eq(foods.verified, false));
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
        set: z
          .object({ shared: z.boolean().optional(), verified: z.boolean().optional() })
          .refine((v) => v.shared !== undefined || v.verified !== undefined, 'Nincs mit módosítani.'),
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
