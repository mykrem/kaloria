import { z } from 'zod';

/** Tápértékek. Élelmiszernél 100 g-ra / 100 ml-re, naplótételnél a teljes mennyiségre vonatkoznak. */
export interface Nutrients {
  kcal: number;
  protein: number;
  carbs: number;
  sugar: number | null;
  fat: number;
  satFat: number | null;
  fiber: number | null;
  salt: number | null;
}

export const NUTRIENT_KEYS = ['kcal', 'protein', 'carbs', 'sugar', 'fat', 'satFat', 'fiber', 'salt'] as const;
export type NutrientKey = (typeof NUTRIENT_KEYS)[number];

export const NUTRIENT_LABELS: Record<NutrientKey, { label: string; unit: string }> = {
  kcal: { label: 'Energia', unit: 'kcal' },
  protein: { label: 'Fehérje', unit: 'g' },
  carbs: { label: 'Szénhidrát', unit: 'g' },
  sugar: { label: 'ebből cukor', unit: 'g' },
  fat: { label: 'Zsír', unit: 'g' },
  satFat: { label: 'ebből telített', unit: 'g' },
  fiber: { label: 'Rost', unit: 'g' },
  salt: { label: 'Só', unit: 'g' },
};

export const ZERO: Nutrients = {
  kcal: 0,
  protein: 0,
  carbs: 0,
  sugar: 0,
  fat: 0,
  satFat: 0,
  fiber: 0,
  salt: 0,
};

const nn = z.number().min(0).max(100_000);
export const NutrientsSchema = z.object({
  kcal: nn,
  protein: nn,
  carbs: nn,
  sugar: nn.nullable(),
  fat: nn,
  satFat: nn.nullable(),
  fiber: nn.nullable(),
  salt: nn.nullable(),
});

const round = (v: number, d = 2) => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

/** 100 egységre vetített értékekből adott mennyiségre (g vagy ml) számol. */
export function scaleNutrients(per100: Nutrients, qty: number): Nutrients {
  const k = qty / 100;
  const s = (v: number | null) => (v == null ? null : round(v * k));
  return {
    kcal: round(per100.kcal * k, 1),
    protein: round(per100.protein * k),
    carbs: round(per100.carbs * k),
    sugar: s(per100.sugar),
    fat: round(per100.fat * k),
    satFat: s(per100.satFat),
    fiber: s(per100.fiber),
    salt: s(per100.salt),
  };
}

/** Összegzés. Ha egy opcionális érték mindenhol hiányzik, az eredmény is null. */
export function sumNutrients(list: Nutrients[]): Nutrients {
  const out: Nutrients = { ...ZERO, sugar: null, satFat: null, fiber: null, salt: null };
  for (const n of list) {
    for (const k of NUTRIENT_KEYS) {
      const v = n[k];
      if (v == null) continue;
      out[k] = round((out[k] ?? 0) + v, k === 'kcal' ? 1 : 2);
    }
  }
  return out;
}

/** Összegzett tápérték visszaosztása 100 egységre (pl. recept → 100 g). */
export function per100(total: Nutrients, qty: number): Nutrients {
  if (qty <= 0) return { ...ZERO };
  return scaleNutrients(total, (100 / qty) * 100);
}

/** Energia makrókból (Atwater): ellenőrzéshez és hiányzó kcal pótlásához. */
export function kcalFromMacros(n: Pick<Nutrients, 'protein' | 'carbs' | 'fat' | 'fiber'>): number {
  return round(n.protein * 4 + Math.max(0, n.carbs) * 4 + n.fat * 9 + (n.fiber ?? 0) * 2, 0);
}

/**
 * Plauzibilitás: a megadott kcal és a makrókból számolt érték eltérése.
 * 0 = tökéletes egyezés, 1 = 100% eltérés. AI- és OCR-eredmények ellenőrzésére.
 */
export function macroMismatch(n: Nutrients): number {
  const calc = kcalFromMacros(n);
  if (n.kcal === 0 && calc === 0) return 0;
  return Math.abs(n.kcal - calc) / Math.max(n.kcal, calc, 1);
}

/** Makrók energiaaránya (%), a diagramokhoz. */
export function macroSplit(n: Pick<Nutrients, 'protein' | 'carbs' | 'fat'>) {
  const p = n.protein * 4;
  const c = n.carbs * 4;
  const f = n.fat * 9;
  const t = p + c + f;
  if (t === 0) return { protein: 0, carbs: 0, fat: 0 };
  return { protein: round((p / t) * 100, 0), carbs: round((c / t) * 100, 0), fat: round((f / t) * 100, 0) };
}

/** Só ↔ nátrium (EU: só = nátrium × 2,5) */
export const saltFromSodiumMg = (mg: number) => round((mg * 2.5) / 1000, 3);
