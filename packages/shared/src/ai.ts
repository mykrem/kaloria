import { z } from 'zod';

const n = () => z.number().min(0).max(100_000);
const nn = () => n().nullable();

/** Egy felismert ételtétel (fotó / szöveg). A tápérték a TELJES tételre vonatkozik, nem 100 g-ra. */
export const AiItemSchema = z.object({
  name: z.string().min(1).max(120),
  amount: z.number().positive().max(100_000),
  unit: z.string().min(1).max(20),
  grams: z.number().min(0).max(20_000),
  kcal: n(),
  protein: n(),
  carbs: n(),
  sugar: nn(),
  fat: n(),
  satFat: nn(),
  fiber: nn(),
  salt: nn(),
  confidence: z.number().min(0).max(1),
  note: z.string().max(300).nullable(),
});
export type AiItem = z.infer<typeof AiItemSchema>;

export const MealAnalysisSchema = z.object({
  isFood: z.boolean(),
  items: z.array(AiItemSchema).max(20),
  confidence: z.number().min(0).max(1),
  warnings: z.array(z.string().max(300)).max(10),
});
export type MealAnalysis = z.infer<typeof MealAnalysisSchema>;

/** Tápérték-címke (100 g-ra / 100 ml-re vonatkozó értékek). */
export const LabelAnalysisSchema = z.object({
  isLabel: z.boolean(),
  name: z.string().max(200),
  brand: z.string().max(120).nullable(),
  barcode: z.string().max(14).nullable(),
  basis: z.enum(['g', 'ml']),
  kcal: n(),
  protein: n(),
  carbs: n(),
  sugar: nn(),
  fat: n(),
  satFat: nn(),
  fiber: nn(),
  salt: nn(),
  servingSize: z.number().min(0).max(10_000).nullable(),
  servingLabel: z.string().max(60).nullable(),
  ingredients: z.string().max(4000).nullable(),
  allergens: z.string().max(500).nullable(),
  confidence: z.number().min(0).max(1),
  warnings: z.array(z.string().max(300)).max(10),
});
export type LabelAnalysis = z.infer<typeof LabelAnalysisSchema>;

export const WeeklySummarySchema = z.object({
  headline: z.string().max(200),
  highlights: z.array(z.string().max(400)).max(6),
  suggestions: z.array(z.string().max(400)).max(5),
});
export type WeeklySummary = z.infer<typeof WeeklySummarySchema>;

export const TranslationSchema = z.object({ english: z.string().max(200) });

export interface AiStatus {
  configured: boolean;
  /** a felhasználó saját kulcsot használ (nincs napi limit) */
  ownKey: boolean;
  allowUserKeys: boolean;
  limit: number;
  usedToday: number;
  storeImages: boolean;
}

export const AI_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const AI_TEXT_MAX = 1000;
