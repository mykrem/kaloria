import { z } from 'zod';

const n = () => z.number().min(0).max(100_000);
const nn = () => n().nullable();

/** Egy felismert ételtétel (szöveges leírásból). A tápérték a TELJES tételre vonatkozik, nem 100 g-ra. */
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

/**
 * A szöveges elemzés egy tétele a válaszban: ha a helyi adatbázisban van ilyen étel, onnan számolunk
 * (`origin: 'local'`); ha nincs, AI-becslés marad (`'estimate'`), ami csak a naplóba kerül, az adatbázisba nem.
 */
export interface TextItem extends AiItem {
  food: { id: string; name: string; basis: 'g' | 'ml'; source: string; verified: boolean } | null;
  origin: 'local' | 'estimate';
}
export interface TextAnalysis extends Omit<MealAnalysis, 'items'> {
  items: TextItem[];
}

/** Név alapú AI-étel (vonalkód nélküli, általános étel – pl. banán, natúr csirkemell), 100 g / 100 ml-re. */
export const GenericFoodSchema = z.object({
  isFood: z.boolean(),
  name: z.string().max(120),
  basis: z.enum(['g', 'ml']),
  kcal: n(),
  protein: n(),
  carbs: n(),
  sugar: nn(),
  fat: n(),
  satFat: nn(),
  fiber: nn(),
  salt: nn(),
  /** egy jellemző adag tömege g-ban / ml-ben (NEM darabszám); darabos ételnél null */
  servingSize: z.number().min(0).max(10_000).nullable(),
  servingLabel: z.string().max(60).nullable(),
  /** elkészítés módja röviden (nyers, főtt, roston sült, panírozott, olajban sült…) – erre vonatkozik a tápérték */
  preparation: z.string().max(120),
  /** 1 közepes darab tömege g-ban, ha darabonként szokás enni (pl. banán, tojás, alma); különben null */
  pieceGrams: z.number().min(0).max(5000).nullable(),
  /** kis és nagy darab tömege g-ban (darabos ételnél), különben null – egy étel, három adagmérettel */
  pieceSmallGrams: z.number().min(0).max(5000).nullable(),
  pieceLargeGrams: z.number().min(0).max(5000).nullable(),
  confidence: z.number().min(0).max(1),
});
export type GenericFood = z.infer<typeof GenericFoodSchema>;

/** AI-étel pontosító kérdései (elkészítés módja, darabméret, melyik rész, zsírtartalom…). */
export const FoodQuestionsSchema = z.object({
  isFood: z.boolean(),
  questions: z
    .array(
      z.object({
        question: z.string().min(1).max(160),
        /** 2–6 rövid válaszlehetőség */
        options: z.array(z.string().min(1).max(60)).max(6),
      }),
    )
    .max(4),
});
export type FoodQuestions = z.infer<typeof FoodQuestionsSchema>;

export const FoodAnswersSchema = z
  .array(z.object({ question: z.string().trim().min(1).max(160), answer: z.string().trim().min(1).max(120) }))
  .max(6);
export type FoodAnswers = z.infer<typeof FoodAnswersSchema>;

/** AI-adagbecslés: egy szöveges adagleírás (pl. „1 szelet”, „egy marék”) tömege az étel bázisegységében. */
export const PortionEstimateSchema = z.object({
  /** a leírt adag teljes mennyisége g-ban (italnál ml-ben) */
  quantity: z.number().min(0).max(20_000),
  /** egy egység (pl. 1 szelet) mennyisége g-ban / ml-ben */
  perUnit: z.number().min(0).max(10_000),
  /** a leírásban szereplő darabszám (pl. „2 szelet” → 2) */
  count: z.number().min(0).max(1000),
  /** egység rövid neve kisbetűvel (pl. szelet, db, marék, evőkanál, adag) */
  unit: z.string().max(20),
  confidence: z.number().min(0).max(1),
  note: z.string().max(300).nullable(),
});
export type PortionEstimate = z.infer<typeof PortionEstimateSchema>;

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

/** AI-duplikációvizsgálat: a ref a kérésben szereplő sorszám. */
export const DedupeAiSchema = z.object({
  duplicates: z
    .array(z.object({ refs: z.array(z.number().int()).max(20), note: z.string().max(300) }))
    .max(50),
  issues: z.array(z.object({ ref: z.number().int(), note: z.string().max(300) })).max(80),
});
export type DedupeAi = z.infer<typeof DedupeAiSchema>;

export const TranslationSchema = z.object({ english: z.string().max(200) });

export interface AiStatus {
  configured: boolean;
  /** a felhasználó saját kulcsot használ (nincs napi limit) */
  ownKey: boolean;
  allowUserKeys: boolean;
  /** 0 = korlátlan */
  limit: number;
  usedToday: number;
}

export const AI_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const AI_TEXT_MAX = 1000;
