import { describe, expect, it } from 'vitest';
import { availableUnits, toBaseQty } from '../src/units.js';
import { validGtin, FoodInputSchema } from '../src/food.js';

const liszt = { basis: 'g' as const, density: 0.55 };
const tej = { basis: 'ml' as const, density: 1.03, servingSize: 250 };
const tojas = { basis: 'g' as const, units: [{ unit: 'db', grams: 55 }] };

describe('mértékegység-átváltás', () => {
  it('tömeg → g', () => {
    expect(toBaseQty(2, 'dkg', liszt)).toBe(20);
    expect(toBaseQty(0.5, 'kg', liszt)).toBe(500);
  });
  it('térfogat → g sűrűséggel', () => {
    expect(toBaseQty(1, 'bogre', liszt)).toBe(137.5);
    expect(toBaseQty(2, 'ek', liszt)).toBe(16.5);
  });
  it('térfogat ml-alapú ételnél', () => {
    expect(toBaseQty(2, 'dl', tej)).toBe(200);
    expect(toBaseQty(1, 'l', tej)).toBe(1000);
  });
  it('tömeg ml-alapú ételnél sűrűséggel', () => {
    expect(toBaseQty(103, 'g', tej)).toBe(100);
  });
  it('alapértelmezett sűrűség 1', () => {
    expect(toBaseQty(1, 'ek', { basis: 'g' })).toBe(15);
  });
  it('adag és egyedi egység', () => {
    expect(toBaseQty(1.5, 'adag', tej)).toBe(375);
    expect(toBaseQty(2, 'db', tojas)).toBe(110);
    expect(toBaseQty(1, 'db', liszt)).toBeNull();
    expect(toBaseQty(1, 'adag', liszt)).toBeNull();
  });
  it('érvénytelen bemenet', () => {
    expect(toBaseQty(-1, 'g', liszt)).toBeNull();
    expect(toBaseQty(Number.NaN, 'g', liszt)).toBeNull();
    expect(toBaseQty(1, 'ismeretlen', liszt)).toBeNull();
  });
  it('választható egységek: bázis, adag, egyedi, majd a többi', () => {
    const ids = availableUnits(tej).map((u) => u.id);
    expect(ids.slice(0, 2)).toEqual(['ml', 'adag']);
    expect(availableUnits(tojas).map((u) => u.id)).toContain('db');
    expect(ids).not.toContain('db');
  });
});

describe('vonalkód', () => {
  it('GTIN ellenőrzőjegy', () => {
    expect(validGtin('4006381333931')).toBe(true);
    expect(validGtin('4006381333932')).toBe(false);
    expect(validGtin('96385074')).toBe(true);
    expect(validGtin('036000291452')).toBe(true);
    expect(validGtin('12345')).toBe(false);
  });
  it('kézi felvitel séma: üres vonalkód → null', () => {
    const r = FoodInputSchema.parse({
      name: 'Teszt',
      barcode: '',
      kcal: 1,
      protein: 0,
      carbs: 0,
      fat: 0,
      sugar: null,
      satFat: null,
      fiber: null,
      salt: null,
    });
    expect(r.barcode).toBeNull();
    expect(r.basis).toBe('g');
  });
});
