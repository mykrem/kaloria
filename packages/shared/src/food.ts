import { z } from 'zod';
import { toBaseQty } from './units.js';
import { NutrientsSchema, type Nutrients } from './nutrition.js';

export const FOOD_SOURCES = ['own', 'label', 'off', 'usda', 'ai', 'recipe'] as const;
export type FoodSource = (typeof FOOD_SOURCES)[number];

export const SOURCE_LABELS: Record<FoodSource, { label: string; title: string }> = {
  own: { label: 'Saját', title: 'Felhasználó által rögzített adat' },
  label: { label: 'Címke', title: 'Csomagolás tápértékcímkéjéről beolvasva' },
  off: { label: 'OFF', title: 'Open Food Facts közösségi adatbázis' },
  usda: { label: 'USDA', title: 'USDA FoodData Central' },
  ai: { label: 'AI-becslés', title: 'Mesterséges intelligencia becslése – ellenőrizd!' },
  recipe: { label: 'Recept', title: 'Saját receptből számolva' },
};

export interface FoodDto extends Nutrients {
  id: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  source: FoodSource;
  confidence: number;
  basis: 'g' | 'ml';
  servingSize: number | null;
  servingLabel: string | null;
  density: number | null;
  ingredients: string | null;
  allergens: string | null;
  /** elkészítés módja (pl. nyers, roston sült) */
  preparation: string | null;
  imageUrl: string | null;
  units: { unit: string; label: string | null; grams: number }[];
  /** a jelenlegi felhasználóé – szerkesztheti */
  mine: boolean;
  /** a közös adatbázisban (mindenki látja) */
  shared: boolean;
  /** ellenőrzött tápérték (felhasználó vitte fel vagy ellenőrizte) */
  verified: boolean;
  favorite?: boolean;
  /** a felhasználó leggyakoribb adagja ebből az ételből (a korábbi naplóbejegyzések alapján) */
  usual?: { amount: number; unit: string } | null;
}

/** Alapértelmezett adag: a megszokott, különben a jellemző adag / darab, végül 100 g/ml. */
export function defaultPortion(
  f: Pick<FoodDto, 'servingSize' | 'units' | 'basis' | 'density'> & { usual?: FoodDto['usual'] },
): { amount: number; unit: string } {
  if (f.usual && toBaseQty(f.usual.amount, f.usual.unit, f) !== null) return f.usual;
  if (f.servingSize && f.servingSize >= 5) return { amount: 1, unit: 'adag' };
  // darabos ételnél a közepes darab (db) az alap, ha van kis / nagy is
  const unit = f.units.find((u) => u.unit === 'db') ?? f.units[0];
  if (unit) return { amount: 1, unit: unit.unit };
  return { amount: 100, unit: f.basis };
}

export const BarcodeSchema = z
  .string()
  .trim()
  .regex(/^\d{8}$|^\d{12,14}$/, 'Érvénytelen vonalkód (EAN-8, UPC-A vagy EAN-13)');

/** GTIN ellenőrzőjegy (EAN-8/12/13/14) */
export function validGtin(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export const FoodInputSchema = NutrientsSchema.extend({
  name: z.string().trim().min(1, 'Add meg a nevét').max(160),
  brand: z.string().trim().max(120).nullish(),
  barcode: BarcodeSchema.nullish().or(z.literal('').transform(() => null)),
  basis: z.enum(['g', 'ml']).default('g'),
  servingSize: z.number().positive().max(10_000).nullish(),
  servingLabel: z.string().trim().max(60).nullish(),
  density: z.number().positive().max(5).nullish(),
  ingredients: z.string().trim().max(4000).nullish(),
  allergens: z.string().trim().max(500).nullish(),
  /** elkészítés módja, pl. nyers, roston sült, panírozott és olajban sült */
  preparation: z.string().trim().max(120).nullish(),
  shared: z.boolean().default(true),
  source: z.enum(['own', 'label', 'ai']).default('own'),
  /** alapból: minden, ami nem AI-becslés */
  verified: z.boolean().optional(),
  confidence: z.number().min(0).max(1).optional(),
  units: z
    .array(
      z.object({
        unit: z.string().trim().min(1).max(20),
        label: z.string().max(40).nullish(),
        grams: z.number().positive().max(10_000),
      }),
    )
    .max(10)
    .default([]),
});
export type FoodInput = z.infer<typeof FoodInputSchema>;

/** 409-es válasz részletei, ha már van ilyen étel (azonos név+márka kis-/nagybetűtől és ékezettől függetlenül, vagy azonos vonalkód) */
export interface DuplicateDetails {
  food: FoodDto;
  reason: 'name' | 'barcode';
}

/** Admin: élelmiszer-adatbázis tömeges exportja/importja (JSON). */
export const FOODS_EXPORT_FORMAT = 'kaloria-foods';
export const FoodImportItemSchema = FoodInputSchema.extend({
  /** meglévő azonosító → módosítás; nélküle (vagy ismeretlennél) új tétel */
  id: z.string().uuid().optional(),
  source: z.enum(['own', 'label', 'off', 'usda', 'ai']).default('own'),
  verified: z.boolean().optional(),
  // a részletes tápértékek hiányozhatnak a fájlból
  sugar: NutrientsSchema.shape.sugar.default(null),
  satFat: NutrientsSchema.shape.satFat.default(null),
  fiber: NutrientsSchema.shape.fiber.default(null),
  salt: NutrientsSchema.shape.salt.default(null),
});
export type FoodImportItem = z.infer<typeof FoodImportItemSchema>;
export interface FoodsExport {
  format: typeof FOODS_EXPORT_FORMAT;
  version: 1;
  exportedAt: string;
  items: (FoodImportItem & { id: string })[];
}

/** külső forrásból jött, még nem ellenőrzött tétel → ellenőrzésre kínáljuk */
export const needsVerification = (f: Pick<FoodDto, 'source' | 'verified'>) =>
  !f.verified && (f.source === 'off' || f.source === 'usda');

export interface SearchResult {
  items: FoodDto[];
  /** mely források futottak le, és volt-e hiba */
  sources: { source: FoodSource; count: number; error?: string }[];
}

export const FoodReportInputSchema = z.object({
  message: z.string().trim().min(3, 'Írd le röviden, mi a hiba').max(1000),
});

export interface FoodReportDto {
  id: string;
  food: { id: string; name: string; brand: string | null; source: FoodSource; verified: boolean } | null;
  user: string | null;
  message: string;
  status: 'open' | 'resolved' | 'rejected';
  createdAt: number;
  resolvedAt: number | null;
}

/** Admin: lehetséges duplikátumok egy csoportja (azonos normalizált név+márka vagy vonalkód). */
export type DuplicateFood = FoodDto & { uses: { entries: number; recipes: number; favorites: number } };
export interface DuplicateGroup {
  key: string;
  /** name/barcode: azonos név / vonalkód; nutrients: eltérő név, azonos tápérték; ai: az AI-vizsgálat szerint */
  reason: 'name' | 'barcode' | 'nutrients' | 'ai';
  /** az AI indoklása */
  note?: string;
  foods: DuplicateFood[];
}
/** AI-duplikációvizsgálat eredménye: összevonható csoportok + gyanús tápértékű tételek. */
export interface AiDuplicateReport {
  groups: DuplicateGroup[];
  issues: { food: DuplicateFood; note: string }[];
  checked: number;
}
