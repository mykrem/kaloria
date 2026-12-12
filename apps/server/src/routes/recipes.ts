import { z } from 'zod';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  RecipeInputSchema,
  per100,
  scaleNutrients,
  sumNutrients,
  toBaseQty,
  type FoodDto,
  type Nutrients,
  type RecipeInput,
} from '@kaloria/shared';
import { foods, recipeItems, recipes } from '../db/schema.js';
import { badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { normalizeName } from '../foods/service.js';

const IdParam = z.object({ id: z.string().uuid() });

export interface RecipeComputed {
  items: { food: FoodDto; amount: number; unit: string; qty: number; grams: number; n: Nutrients }[];
  total: Nutrients;
  rawWeight: number;
  totalWeight: number;
  perServing: Nutrients;
  per100g: Nutrients;
  servingGrams: number;
}

export async function recipeRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireUser };
  const db = app.db;

  /** Tápérték-számítás az összetevőkből. Az ml-alapú összetevők tömegét a sűrűséggel számoljuk. */
  async function compute(input: RecipeInput, userId: string): Promise<RecipeComputed> {
    const items = [];
    for (const it of input.items) {
      const food = await app.foods.get(it.foodId, userId);
      if (!food) throw badRequest('Ismeretlen összetevő.');
      const qty = toBaseQty(it.amount, it.unit, food);
      if (qty === null) throw badRequest(`„${food.name}”: a(z) „${it.unit}” egység nem használható.`);
      const grams = food.basis === 'ml' ? qty * (food.density ?? 1) : qty;
      items.push({ food, amount: it.amount, unit: it.unit, qty, grams, n: scaleNutrients(food, qty) });
    }
    const total = sumNutrients(items.map((i) => i.n));
    const rawWeight = Math.round(items.reduce((s, i) => s + i.grams, 0) * 10) / 10;
    const totalWeight = input.cookedWeight ?? rawWeight;
    return {
      items,
      total,
      rawWeight,
      totalWeight,
      perServing: scaleNutrients(total, 100 / input.servings),
      per100g: per100(total, totalWeight),
      servingGrams: Math.round((totalWeight / input.servings) * 10) / 10,
    };
  }

  async function save(input: RecipeInput, userId: string, id?: string) {
    const c = await compute(input, userId);
    return await db.transaction(async (tx) => {
      let recipe = id
        ? (
            await tx
              .select()
              .from(recipes)
              .where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
          )[0]
        : undefined;
      if (id && !recipe) throw notFound('Nincs ilyen recept.');
      const foodValues = {
        name: input.name,
        nameNorm: normalizeName(input.name),
        source: 'recipe' as const,
        confidence: 0.85,
        basis: 'g' as const,
        ...c.per100g,
        servingSize: c.servingGrams,
        servingLabel: '1 adag',
        ingredients: c.items.map((i) => i.food.name).join(', '),
        shared: false,
        updatedAt: new Date(),
      };
      let foodId = recipe?.foodId ?? null;
      if (foodId) await tx.update(foods).set(foodValues).where(eq(foods.id, foodId));
      else
        foodId = (
          await tx
            .insert(foods)
            .values({ ownerId: userId, verified: true, ...foodValues })
            .returning({ id: foods.id })
        )[0]!.id;

      const rv = {
        name: input.name,
        servings: input.servings,
        cookedWeight: input.cookedWeight ?? null,
        notes: input.notes ?? null,
        foodId,
        updatedAt: new Date(),
      };
      if (recipe) await tx.update(recipes).set(rv).where(eq(recipes.id, recipe.id));
      else
        recipe = (
          await tx
            .insert(recipes)
            .values({ userId, ...rv })
            .returning()
        )[0];
      await tx.delete(recipeItems).where(eq(recipeItems.recipeId, recipe!.id));
      await tx.insert(recipeItems).values(
        c.items.map((i, sort) => ({
          recipeId: recipe!.id,
          foodId: i.food.id,
          amount: i.amount,
          unit: i.unit,
          grams: i.qty,
          sort,
        })),
      );
      return recipe!.id;
    });
  }

  async function detail(id: string, userId: string) {
    const r = (
      await db
        .select()
        .from(recipes)
        .where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
    )[0];
    if (!r) throw notFound('Nincs ilyen recept.');
    const items = await db
      .select()
      .from(recipeItems)
      .where(eq(recipeItems.recipeId, id))
      .orderBy(asc(recipeItems.sort));
    const input: RecipeInput = {
      name: r.name,
      servings: r.servings,
      cookedWeight: r.cookedWeight,
      notes: r.notes,
      items: items.map((i) => ({ foodId: i.foodId, amount: i.amount, unit: i.unit })),
    };
    let computed: RecipeComputed | null;
    try {
      computed = await compute(input, userId);
    } catch {
      computed = null; // egy összetevő azóta elérhetetlenné vált
    }
    return {
      id: r.id,
      foodId: r.foodId,
      name: r.name,
      servings: r.servings,
      cookedWeight: r.cookedWeight,
      notes: r.notes,
      items:
        computed?.items.map((i) => ({ food: i.food, amount: i.amount, unit: i.unit, qty: i.qty, n: i.n })) ??
        [],
      total: computed?.total ?? null,
      perServing: computed?.perServing ?? null,
      per100g: computed?.per100g ?? null,
      totalWeight: computed?.totalWeight ?? null,
      rawWeight: computed?.rawWeight ?? null,
      servingGrams: computed?.servingGrams ?? null,
    };
  }

  app.get('/api/recipes', pre, async (req) => {
    const uid = req.user!.id;
    const rows = await db
      .select()
      .from(recipes)
      .where(eq(recipes.userId, uid))
      .orderBy(desc(recipes.updatedAt));
    const foodIds = rows.map((r) => r.foodId).filter((x): x is string => Boolean(x));
    const fmap = new Map(
      foodIds.length
        ? (await app.foods.toDto(await db.select().from(foods).where(inArray(foods.id, foodIds)), uid)).map(
            (f) => [f.id, f],
          )
        : [],
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        servings: r.servings,
        food: r.foodId ? (fmap.get(r.foodId) ?? null) : null,
        updatedAt: r.updatedAt.getTime(),
      })),
    };
  });

  app.get('/api/recipes/:id', pre, async (req) => detail(parse(IdParam, req.params).id, req.user!.id));

  /** Előnézet mentés nélkül (az űrlap élő számításához). */
  app.post('/api/recipes/preview', pre, async (req) => {
    const c = await compute(parse(RecipeInputSchema, req.body), req.user!.id);
    return {
      total: c.total,
      perServing: c.perServing,
      per100g: c.per100g,
      totalWeight: c.totalWeight,
      rawWeight: c.rawWeight,
    };
  });

  app.post('/api/recipes', pre, async (req) => {
    const id = await save(parse(RecipeInputSchema, req.body), req.user!.id);
    return detail(id, req.user!.id);
  });

  app.put('/api/recipes/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    await save(parse(RecipeInputSchema, req.body), req.user!.id, id);
    return detail(id, req.user!.id);
  });

  app.delete('/api/recipes/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const uid = req.user!.id;
    const r = (
      await db
        .select()
        .from(recipes)
        .where(and(eq(recipes.id, id), eq(recipes.userId, uid)))
    )[0];
    if (!r) throw notFound('Nincs ilyen recept.');
    await db.transaction(async (tx) => {
      await tx.delete(recipes).where(eq(recipes.id, id));
      // a naplóbejegyzések pillanatképe megmarad (food_id → NULL)
      if (r.foodId) await tx.delete(foods).where(eq(foods.id, r.foodId));
    });
    return { ok: true };
  });
}
