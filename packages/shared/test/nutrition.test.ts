import { describe, expect, it } from 'vitest';
import {
  kcalFromMacros,
  macroMismatch,
  macroSplit,
  per100,
  saltFromSodiumMg,
  scaleNutrients,
  sumNutrients,
  type Nutrients,
} from '../src/nutrition.js';

const kenyer: Nutrients = {
  kcal: 250,
  protein: 9,
  carbs: 45,
  sugar: 3,
  fat: 3,
  satFat: 0.5,
  fiber: 6,
  salt: 1.2,
};

describe('tápérték-számítás', () => {
  it('100 g-os értékből adott mennyiségre skáláz', () => {
    expect(scaleNutrients(kenyer, 40)).toEqual({
      kcal: 100,
      protein: 3.6,
      carbs: 18,
      sugar: 1.2,
      fat: 1.2,
      satFat: 0.2,
      fiber: 2.4,
      salt: 0.48,
    });
  });

  it('0 g → minden 0', () => {
    expect(scaleNutrients(kenyer, 0).kcal).toBe(0);
  });

  it('hiányzó opcionális érték null marad', () => {
    expect(scaleNutrients({ ...kenyer, sugar: null }, 50).sugar).toBeNull();
  });

  it('összegzés; csak hiányzó értékekből null', () => {
    const s = sumNutrients([kenyer, { ...kenyer, fiber: null }]);
    expect(s.kcal).toBe(500);
    expect(s.fiber).toBe(6);
    expect(sumNutrients([{ ...kenyer, salt: null }]).salt).toBeNull();
  });

  it('nincs lebegőpontos szemét', () => {
    const s = sumNutrients([
      { ...kenyer, protein: 0.1 },
      { ...kenyer, protein: 0.2 },
    ]);
    expect(s.protein).toBe(0.3);
  });

  it('per100: recept összértékéből 100 g-ra', () => {
    const total = scaleNutrients(kenyer, 250);
    expect(per100(total, 250).kcal).toBe(250);
    expect(per100(total, 0).kcal).toBe(0);
  });

  it('Atwater és plauzibilitás', () => {
    expect(kcalFromMacros({ protein: 10, carbs: 20, fat: 10, fiber: 0 })).toBe(210);
    expect(macroMismatch({ ...kenyer, kcal: 250 })).toBeLessThan(0.1);
    expect(macroMismatch({ ...kenyer, kcal: 900 })).toBeGreaterThan(0.5);
  });

  it('makróarány', () => {
    expect(macroSplit({ protein: 25, carbs: 50, fat: 0 })).toEqual({ protein: 33, carbs: 67, fat: 0 });
    expect(macroSplit({ protein: 0, carbs: 0, fat: 0 })).toEqual({ protein: 0, carbs: 0, fat: 0 });
  });

  it('nátrium → só', () => {
    expect(saltFromSodiumMg(400)).toBe(1);
  });
});
