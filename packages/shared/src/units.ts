/**
 * Mértékegységek és átváltás az élelmiszer alapegységére (g vagy ml).
 * A "qty" mindig az élelmiszer bázisa szerinti mennyiség: g-alapú ételnél gramm, ml-alapúnál milliliter.
 */

export type Basis = 'g' | 'ml';

export interface UnitDef {
  id: string;
  label: string;
  /** rövid felirat a mennyiség mellé */
  short: string;
  kind: 'mass' | 'volume' | 'food';
  /** mass: gramm / egység, volume: ml / egység */
  factor?: number;
}

export const UNITS: UnitDef[] = [
  { id: 'g', label: 'gramm', short: 'g', kind: 'mass', factor: 1 },
  { id: 'dkg', label: 'dekagramm', short: 'dkg', kind: 'mass', factor: 10 },
  { id: 'kg', label: 'kilogramm', short: 'kg', kind: 'mass', factor: 1000 },
  { id: 'ml', label: 'milliliter', short: 'ml', kind: 'volume', factor: 1 },
  { id: 'cl', label: 'centiliter', short: 'cl', kind: 'volume', factor: 10 },
  { id: 'dl', label: 'deciliter', short: 'dl', kind: 'volume', factor: 100 },
  { id: 'l', label: 'liter', short: 'l', kind: 'volume', factor: 1000 },
  { id: 'ek', label: 'evőkanál', short: 'ek', kind: 'volume', factor: 15 },
  { id: 'kk', label: 'kávéskanál', short: 'kk', kind: 'volume', factor: 5 },
  { id: 'bogre', label: 'bögre', short: 'bögre', kind: 'volume', factor: 250 },
  { id: 'pohar', label: 'pohár', short: 'pohár', kind: 'volume', factor: 200 },
  // élelmiszer-specifikus egységek (az élelmiszer food_units táblájából vagy az adagméretből)
  { id: 'adag', label: 'adag', short: 'adag', kind: 'food' },
  { id: 'db', label: 'darab', short: 'db', kind: 'food' },
  { id: 'szelet', label: 'szelet', short: 'szelet', kind: 'food' },
  { id: 'marek', label: 'marék', short: 'marék', kind: 'food' },
  { id: 'csomag', label: 'csomag', short: 'csomag', kind: 'food' },
];

export const unitById = (id: string) => UNITS.find((u) => u.id === id);

export interface FoodForUnits {
  basis: Basis;
  /** g/ml; ha nincs megadva, 1 (víz-szerű) */
  density?: number | null;
  /** egy adag mérete a bázis egységében */
  servingSize?: number | null;
  /** egyedi egységek: egység azonosító → mennyiség a bázis egységében */
  units?: { unit: string; grams: number }[];
}

/** Átváltás a bázis egységére. null, ha az adott ételnél az egység nem értelmezhető. */
export function toBaseQty(amount: number, unit: string, food: FoodForUnits): number | null {
  if (!Number.isFinite(amount) || amount < 0) return null;
  const density = food.density && food.density > 0 ? food.density : 1;
  const custom = food.units?.find((u) => u.unit === unit);
  if (custom) return round(amount * custom.grams);
  const def = unitById(unit);
  if (!def) return null;
  if (def.kind === 'food') {
    if (unit === 'adag' && food.servingSize) return round(amount * food.servingSize);
    return null;
  }
  const f = def.factor!;
  if (def.kind === 'mass') {
    const g = amount * f;
    return round(food.basis === 'g' ? g : g / density);
  }
  const ml = amount * f;
  return round(food.basis === 'ml' ? ml : ml * density);
}

/** Az adott ételnél választható egységek (a bázissal kezdve). */
export function availableUnits(food: FoodForUnits): UnitDef[] {
  const out: UnitDef[] = [];
  const add = (u: UnitDef | undefined) => u && !out.some((x) => x.id === u.id) && out.push(u);
  add(unitById(food.basis));
  if (food.servingSize) add(unitById('adag'));
  for (const u of food.units ?? [])
    add(unitById(u.unit) ?? { id: u.unit, label: u.unit, short: u.unit, kind: 'food' });
  for (const u of UNITS) if (u.kind !== 'food') add(u);
  return out;
}

const round = (v: number) => Math.round(v * 100) / 100;
