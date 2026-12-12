import { z } from 'zod';
import { NutrientsSchema, type Nutrients } from './nutrition.js';
import type { FoodSource } from './food.js';
import type { Goal } from './goals.js';

const ISODate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dátum: ÉÉÉÉ-HH-NN');

export const DEFAULT_MEALS = ['Reggeli', 'Tízórai', 'Ebéd', 'Uzsonna', 'Vacsora', 'Nasi'] as const;

/** Az aktuális időhöz illő alapértelmezett étkezés indexe a DEFAULT_MEALS-ben. */
export function mealIndexForHour(h: number): number {
  if (h < 10) return 0;
  if (h < 12) return 1;
  if (h < 15) return 2;
  if (h < 18) return 3;
  if (h < 22) return 4;
  return 5;
}

export interface MealType {
  id: string;
  name: string;
  sort: number;
  archived: boolean;
}

/**
 * Naplóbejegyzés létrehozása/frissítése. Az `id`-t a kliens generálja (offline szinkronhoz idempotens).
 * Vagy `foodId` (a szerver számol), vagy `nutrients` (gyors/AI rögzítés, teljes mennyiségre).
 */
export const LogEntryInputSchema = z
  .object({
    id: z.string().uuid(),
    date: ISODate,
    mealTypeId: z.string().uuid().nullable(),
    foodId: z.string().uuid().nullish(),
    amount: z.number().positive().max(100_000),
    unit: z.string().min(1).max(20),
    name: z.string().trim().min(1).max(160).optional(),
    brand: z.string().trim().max(120).nullish(),
    nutrients: NutrientsSchema.optional(),
    /** a nutrients mellett: a teljes mennyiség g/ml-ben */
    grams: z.number().min(0).max(100_000).optional(),
    source: z.enum(['own', 'label', 'off', 'usda', 'ai', 'recipe']).optional(),
    note: z.string().max(300).nullish(),
    /** kliens oldali módosítási idő (ms) – ütközésnél a frissebb nyer */
    clientUpdatedAt: z.number().int().optional(),
  })
  .refine((v) => v.foodId || (v.nutrients && v.name), {
    message: 'Élelmiszer vagy név + tápérték szükséges',
  });
export type LogEntryInput = z.infer<typeof LogEntryInputSchema>;

export interface LogEntryDto extends Nutrients {
  id: string;
  date: string;
  mealTypeId: string | null;
  foodId: string | null;
  name: string;
  brand: string | null;
  source: FoodSource;
  amount: number;
  unit: string;
  grams: number;
  note: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface WaterDto {
  id: string;
  date: string;
  ml: number;
  createdAt: number;
}

export interface DayDto {
  date: string;
  meals: MealType[];
  entries: LogEntryDto[];
  totals: Nutrients;
  goal: Goal | null;
  water: WaterDto[];
  waterTotal: number;
}

export const WaterInputSchema = z.object({
  id: z.string().uuid(),
  date: ISODate,
  ml: z.number().positive().max(5000),
});

export const BodyInputSchema = z
  .object({
    id: z.string().uuid(),
    date: ISODate,
    weightKg: z.number().min(20).max(400).nullish(),
    waistCm: z.number().min(30).max(300).nullish(),
    hipCm: z.number().min(30).max(300).nullish(),
    chestCm: z.number().min(30).max(300).nullish(),
    armCm: z.number().min(10).max(100).nullish(),
    thighCm: z.number().min(20).max(150).nullish(),
    bodyFatPct: z.number().min(2).max(70).nullish(),
    note: z.string().max(300).nullish(),
  })
  .refine(
    (v) =>
      [v.weightKg, v.waistCm, v.hipCm, v.chestCm, v.armCm, v.thighCm, v.bodyFatPct].some((x) => x != null),
    {
      message: 'Adj meg legalább egy mérést',
    },
  );
export type BodyInput = z.infer<typeof BodyInputSchema>;
export type BodyDto = BodyInput & { createdAt: number };

export const RecipeInputSchema = z.object({
  name: z.string().trim().min(1, 'Add meg a recept nevét').max(160),
  servings: z.number().positive().max(100),
  notes: z.string().max(4000).nullish(),
  /** a kész étel tömege (főzés utáni); ha nincs, az összetevők összege */
  cookedWeight: z.number().positive().max(100_000).nullish(),
  items: z
    .array(
      z.object({
        foodId: z.string().uuid(),
        amount: z.number().positive().max(100_000),
        unit: z.string().min(1).max(20),
      }),
    )
    .min(1, 'Legalább egy összetevő kell')
    .max(100),
});
export type RecipeInput = z.infer<typeof RecipeInputSchema>;

/** Mentett étkezés („menü”) létrehozása naplóbejegyzésekből. */
export const TemplateInputSchema = z.object({
  name: z.string().trim().min(1, 'Add meg a menü nevét').max(80),
  entryIds: z.array(z.string().uuid()).min(1, 'Legalább egy tétel kell').max(40),
});

export interface TemplateItemDto extends Nutrients {
  id: string;
  foodId: string | null;
  name: string;
  brand: string | null;
  source: FoodSource;
  amount: number;
  unit: string;
  grams: number;
}

export interface TemplateDto {
  id: string;
  name: string;
  items: TemplateItemDto[];
  totals: Nutrients;
  updatedAt: number;
}
