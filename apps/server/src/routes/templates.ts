import { z } from 'zod';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  isValidISODate,
  scaleNutrients,
  sumNutrients,
  TemplateInputSchema,
  toBaseQty,
  type TemplateDto,
} from '@kaloria/shared';
import { logEntries, mealTemplateItems, mealTemplates, mealTypes } from '../db/schema.js';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { dayDto } from './diary.js';

const IdParam = z.object({ id: z.string().uuid() });
const MAX_TEMPLATES = 100;

type ItemRow = typeof mealTemplateItems.$inferSelect;

const itemDto = (r: ItemRow) => ({
  id: r.id,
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
});

/** Mentett étkezések („menük”): több tétel egy kattintással a naplóba. */
export async function templateRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireUser };
  const db = app.db;

  async function list(uid: string): Promise<TemplateDto[]> {
    const tpls = await db
      .select()
      .from(mealTemplates)
      .where(eq(mealTemplates.userId, uid))
      .orderBy(desc(mealTemplates.updatedAt));
    if (tpls.length === 0) return [];
    const items = await db
      .select()
      .from(mealTemplateItems)
      .where(
        inArray(
          mealTemplateItems.templateId,
          tpls.map((t) => t.id),
        ),
      )
      .orderBy(asc(mealTemplateItems.sort));
    return tpls.map((t) => {
      const its = items.filter((i) => i.templateId === t.id).map(itemDto);
      return {
        id: t.id,
        name: t.name,
        items: its,
        totals: sumNutrients(its),
        updatedAt: t.updatedAt.getTime(),
      };
    });
  }

  async function own(id: string, uid: string) {
    const t = (
      await db
        .select()
        .from(mealTemplates)
        .where(and(eq(mealTemplates.id, id), eq(mealTemplates.userId, uid)))
    )[0];
    if (!t) throw notFound('Nincs ilyen menü.');
    return t;
  }

  app.get('/api/templates', pre, async (req) => ({ templates: await list(req.user!.id) }));

  /** Menü mentése a napló kijelölt bejegyzéseiből (pillanatkép, az élelmiszer-hivatkozással együtt). */
  app.post('/api/templates', pre, async (req) => {
    const input = parse(TemplateInputSchema, req.body);
    const uid = req.user!.id;
    const count = (
      await db.select({ id: mealTemplates.id }).from(mealTemplates).where(eq(mealTemplates.userId, uid))
    ).length;
    if (count >= MAX_TEMPLATES) throw badRequest(`Legfeljebb ${MAX_TEMPLATES} menüt menthetsz.`);
    const entries = await db
      .select()
      .from(logEntries)
      .where(
        and(eq(logEntries.userId, uid), inArray(logEntries.id, input.entryIds), isNull(logEntries.deletedAt)),
      )
      .orderBy(asc(logEntries.createdAt));
    if (entries.length === 0) throw badRequest('A kijelölt bejegyzések nem találhatók.');
    const id = await db.transaction(async (tx) => {
      const t = (await tx.insert(mealTemplates).values({ userId: uid, name: input.name }).returning())[0]!;
      await tx.insert(mealTemplateItems).values(
        entries.map((e, i) => ({
          templateId: t.id,
          foodId: e.foodId,
          name: e.name,
          brand: e.brand,
          source: e.source,
          amount: e.amount,
          unit: e.unit,
          grams: e.grams,
          kcal: e.kcal,
          protein: e.protein,
          carbs: e.carbs,
          sugar: e.sugar,
          fat: e.fat,
          satFat: e.satFat,
          fiber: e.fiber,
          salt: e.salt,
          sort: i,
        })),
      );
      return t.id;
    });
    const templates = await list(uid);
    return { template: templates.find((t) => t.id === id)!, templates };
  });

  app.patch('/api/templates/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        /** egyes tételek eltávolítása */
        removeItemIds: z.array(z.string().uuid()).max(40).optional(),
      }),
      req.body,
    );
    const uid = req.user!.id;
    await own(id, uid);
    if (body.removeItemIds?.length) {
      const left = (
        await db
          .select({ id: mealTemplateItems.id })
          .from(mealTemplateItems)
          .where(eq(mealTemplateItems.templateId, id))
      ).filter((r) => !body.removeItemIds!.includes(r.id));
      if (left.length === 0) throw badRequest('A menüben legalább egy tételnek maradnia kell.');
      await db
        .delete(mealTemplateItems)
        .where(and(eq(mealTemplateItems.templateId, id), inArray(mealTemplateItems.id, body.removeItemIds)));
    }
    await db
      .update(mealTemplates)
      .set({ ...(body.name ? { name: body.name } : {}), updatedAt: new Date() })
      .where(eq(mealTemplates.id, id));
    return { templates: await list(uid) };
  });

  app.delete('/api/templates/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    await db
      .delete(mealTemplates)
      .where(and(eq(mealTemplates.id, id), eq(mealTemplates.userId, req.user!.id)));
    return { ok: true };
  });

  /**
   * Menü rögzítése a naplóba. Az élelmiszerhez kötött tételek az étel mostani tápértékével számolódnak
   * (ha az egység már nem értelmezhető, vagy az étel törlődött, a mentett pillanatkép kerül be).
   */
  app.post('/api/templates/:id/log', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const body = parse(
      z.object({
        date: z.string().refine(isValidISODate, 'Érvénytelen dátum'),
        mealTypeId: z.string().uuid().nullable(),
      }),
      req.body,
    );
    const uid = req.user!.id;
    await own(id, uid);
    if (body.mealTypeId) {
      const m = (
        await db
          .select({ id: mealTypes.id })
          .from(mealTypes)
          .where(and(eq(mealTypes.id, body.mealTypeId), eq(mealTypes.userId, uid)))
      )[0];
      if (!m) throw badRequest('Ismeretlen étkezés.');
    }
    const items = await db
      .select()
      .from(mealTemplateItems)
      .where(eq(mealTemplateItems.templateId, id))
      .orderBy(asc(mealTemplateItems.sort));
    const rows: (typeof logEntries.$inferInsert)[] = [];
    for (const it of items) {
      const snapshot = itemDto(it);
      const food = it.foodId ? await app.foods.get(it.foodId, uid) : null;
      const qty = food ? toBaseQty(it.amount, it.unit, food) : null;
      const n =
        food && qty !== null
          ? { ...scaleNutrients(food, qty), grams: qty }
          : {
              kcal: snapshot.kcal,
              protein: snapshot.protein,
              carbs: snapshot.carbs,
              sugar: snapshot.sugar,
              fat: snapshot.fat,
              satFat: snapshot.satFat,
              fiber: snapshot.fiber,
              salt: snapshot.salt,
              grams: snapshot.grams,
            };
      rows.push({
        id: crypto.randomUUID(),
        userId: uid,
        date: body.date,
        mealTypeId: body.mealTypeId,
        foodId: food ? food.id : null,
        name: it.name,
        brand: it.brand,
        source: it.source,
        amount: it.amount,
        unit: it.unit,
        note: null,
        ...n,
      });
    }
    if (rows.length) await db.insert(logEntries).values(rows);
    await db.update(mealTemplates).set({ updatedAt: new Date() }).where(eq(mealTemplates.id, id));
    return { logged: rows.length, day: await dayDto(db, uid, body.date) };
  });
}
