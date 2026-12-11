import { z } from 'zod';

export const ACTIVITY_LEVELS = {
  sedentary: { factor: 1.2, label: 'Ülő életmód', desc: 'Kevés vagy semmi mozgás' },
  light: { factor: 1.375, label: 'Enyhén aktív', desc: 'Heti 1–3 könnyű edzés' },
  moderate: { factor: 1.55, label: 'Mérsékelten aktív', desc: 'Heti 3–5 edzés' },
  active: { factor: 1.725, label: 'Aktív', desc: 'Heti 6–7 edzés' },
  very_active: { factor: 1.9, label: 'Nagyon aktív', desc: 'Fizikai munka vagy napi kétszeri edzés' },
} as const;
export type ActivityLevel = keyof typeof ACTIVITY_LEVELS;

export const GOAL_TYPES = {
  lose: 'Fogyás',
  maintain: 'Súlytartás',
  gain: 'Tömegnövelés',
} as const;
export type GoalType = keyof typeof GOAL_TYPES;

export const ProfileSchema = z.object({
  sex: z.enum(['male', 'female']),
  birthYear: z.number().int().min(1900).max(2100),
  heightCm: z.number().min(100).max(250),
  weightKg: z.number().min(25).max(400),
  activity: z.enum(['sedentary', 'light', 'moderate', 'active', 'very_active']),
  goal: z.enum(['lose', 'maintain', 'gain']),
  /** kg/hét (0,25–1) */
  goalRate: z.number().min(0).max(1).default(0.5),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const GoalSchema = z.object({
  kcal: z.number().min(800).max(10_000),
  protein: z.number().min(0).max(600),
  carbs: z.number().min(0).max(1500),
  fat: z.number().min(0).max(500),
  fiber: z.number().min(0).max(200).nullable(),
  sugar: z.number().min(0).max(500).nullable(),
  salt: z.number().min(0).max(50).nullable(),
  waterMl: z.number().min(0).max(10_000).nullable(),
});
export type Goal = z.infer<typeof GoalSchema>;

/** 1 kg testzsír ≈ 7700 kcal */
const KCAL_PER_KG = 7700;

/** Alapanyagcsere (BMR) Mifflin–St Jeor szerint, kcal/nap. */
export function bmrMifflin(p: Pick<Profile, 'sex' | 'weightKg' | 'heightCm'> & { age: number }): number {
  const base = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age;
  return Math.round(base + (p.sex === 'male' ? 5 : -161));
}

export interface GoalSuggestion extends Goal {
  bmr: number;
  tdee: number;
  /** napi energiamérleg a célhoz (negatív = deficit) */
  delta: number;
  /** a biztonsági minimum miatt korlátozva lett-e */
  clamped: boolean;
}

/**
 * Kezdő célértékek: TDEE = BMR × aktivitás, a cél szerinti napi deficittel/többlettel.
 * Makrók: fehérje 1,6–2,0 g/ttkg, zsír az energia 28%-a, a maradék szénhidrát.
 * Ez tájékoztató becslés, nem orvosi tanács.
 */
export function suggestGoals(p: Profile, now = new Date()): GoalSuggestion {
  const age = now.getFullYear() - p.birthYear;
  const bmr = bmrMifflin({ ...p, age });
  const tdee = Math.round(bmr * ACTIVITY_LEVELS[p.activity].factor);
  const rate = p.goal === 'maintain' ? 0 : p.goalRate;
  let delta = Math.round((rate * KCAL_PER_KG) / 7) * (p.goal === 'lose' ? -1 : 1);
  // legfeljebb ~25% deficit, és ne menjen a biztonsági minimum alá
  const min = Math.max(p.sex === 'male' ? 1500 : 1200, bmr);
  let kcal = tdee + delta;
  let clamped = false;
  if (p.goal === 'lose') {
    const floor = Math.max(min, Math.round(tdee * 0.75));
    if (kcal < floor) {
      kcal = floor;
      delta = kcal - tdee;
      clamped = true;
    }
  }
  kcal = Math.round(kcal / 10) * 10;
  const proteinPerKg = p.goal === 'lose' ? 2.0 : p.goal === 'gain' ? 1.8 : 1.6;
  const protein = Math.round(p.weightKg * proteinPerKg);
  const fat = Math.round((kcal * 0.28) / 9);
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return {
    bmr,
    tdee,
    delta,
    clamped,
    kcal,
    protein,
    carbs,
    fat,
    fiber: Math.round((kcal / 1000) * 14),
    sugar: Math.round((kcal * 0.1) / 4),
    salt: 5,
    waterMl: Math.round((p.weightKg * 35) / 50) * 50,
  };
}

/** Mozgóátlag a testsúly trendvonalához (az utolsó `window` mérés átlaga, napi pontokra). */
export function movingAverage(points: { date: string; value: number }[], window = 7) {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map((p, i) => {
    const slice = sorted.slice(Math.max(0, i - window + 1), i + 1);
    const avg = slice.reduce((s, x) => s + x.value, 0) / slice.length;
    return { date: p.date, value: p.value, trend: Math.round(avg * 10) / 10 };
  });
}
