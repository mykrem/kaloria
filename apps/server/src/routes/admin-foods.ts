import { z } from 'zod';
import { and, asc, count, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { foods, logEntries, users } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { MergeError, normalizeName } from '../foods/service.js';

const USER_SOURCES = ['own', 'label', 'ai'] as const;

/** Admin: a helyi élelmiszer-adatbázis böngészése, szerkesztése (a /api/foods/:id útvonalon) és összevonása. */
export async function adminFoodRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireAdmin };

  app.get('/api/admin/foods', pre, async (req) => {
    const { q, scope, page } = parse(
      z.object({
        q: z.string().trim().max(100).default(''),
        scope: z.enum(['user', 'all']).default('user'),
        page: z.coerce.number().int().min(0).max(10_000).default(0),
      }),
      req.query ?? {},
    );
    const size = 50;
    const conds = [];
    if (scope === 'user') conds.push(inArray(foods.source, USER_SOURCES));
    if (q) {
      const n = `%${normalizeName(q).replace(/[%_]/g, '')}%`;
      conds.push(or(like(foods.nameNorm, n), like(foods.barcode, `${q.replace(/\D/g, '')}%`))!);
    }
    const where = conds.length ? and(...conds) : undefined;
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
}
