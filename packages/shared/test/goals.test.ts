import { describe, expect, it } from 'vitest';
import { bmrMifflin, estimateTdee, movingAverage, suggestGoals, type Profile } from '../src/goals.js';
import { defaultPortion } from '../src/food.js';
import { addDays, dateRange, isValidISODate, weekStart } from '../src/date.js';
import { mealIndexForHour } from '../src/diary.js';

const now = new Date(2026, 11, 11);
const ferfi: Profile = {
  sex: 'male',
  birthYear: 1996,
  heightCm: 180,
  weightKg: 80,
  activity: 'moderate',
  goal: 'maintain',
  goalRate: 0.5,
};

describe('Mifflin–St Jeor', () => {
  it('BMR férfi és nő', () => {
    // 10*80 + 6,25*180 - 5*30 + 5 = 1780
    expect(bmrMifflin({ sex: 'male', weightKg: 80, heightCm: 180, age: 30 })).toBe(1780);
    // 10*60 + 6,25*165 - 5*30 - 161 = 1320,25
    expect(bmrMifflin({ sex: 'female', weightKg: 60, heightCm: 165, age: 30 })).toBe(1320);
  });

  it('súlytartás: TDEE = BMR × 1,55', () => {
    const g = suggestGoals(ferfi, now);
    expect(g.bmr).toBe(1780);
    expect(g.tdee).toBe(2759);
    expect(g.kcal).toBe(2760);
    expect(g.delta).toBe(0);
    expect(g.protein).toBe(128);
    // a makrók energiája közel a célhoz
    expect(Math.abs(g.protein * 4 + g.carbs * 4 + g.fat * 9 - g.kcal)).toBeLessThan(15);
  });

  it('fogyás 0,5 kg/hét ≈ 550 kcal deficit', () => {
    const g = suggestGoals({ ...ferfi, goal: 'lose' }, now);
    expect(g.delta).toBe(-550);
    expect(g.kcal).toBe(2210);
    expect(g.clamped).toBe(false);
  });

  it('túl nagy deficit korlátozva (max ~25%, min. BMR)', () => {
    const g = suggestGoals(
      {
        sex: 'female',
        birthYear: 1996,
        heightCm: 160,
        weightKg: 55,
        activity: 'sedentary',
        goal: 'lose',
        goalRate: 1,
      },
      now,
    );
    expect(g.clamped).toBe(true);
    expect(g.kcal).toBeGreaterThanOrEqual(1200);
    expect(g.kcal).toBeGreaterThanOrEqual(g.bmr - 10);
  });

  it('tömegnövelés többlettel', () => {
    const g = suggestGoals({ ...ferfi, goal: 'gain', goalRate: 0.25 }, now);
    expect(g.delta).toBe(275);
    expect(g.waterMl).toBe(2800);
  });
});

describe('dátumok és trend', () => {
  it('hét hétfőn kezdődik', () => {
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // vasárnap
    expect(weekStart('2026-12-07')).toBe('2026-12-07'); // hétfő
  });
  it('napok összeadása hónap- és évváltáson át, nyári időszámításnál is', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(dateRange('2026-02-27', '2026-03-02')).toHaveLength(4);
  });
  it('dátum érvényesség', () => {
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2028-02-29')).toBe(true);
  });
  it('mozgóátlag', () => {
    const r = movingAverage(
      [
        { date: '2026-01-03', value: 80 },
        { date: '2026-01-01', value: 82 },
        { date: '2026-01-02', value: 81 },
      ],
      2,
    );
    expect(r.map((x) => x.trend)).toEqual([82, 81.5, 80.5]);
  });
  it('étkezés napszak szerint', () => {
    expect(mealIndexForHour(7)).toBe(0);
    expect(mealIndexForHour(13)).toBe(2);
    expect(mealIndexForHour(23)).toBe(5);
  });
});

describe('estimateTdee', () => {
  const days = (n: number, kcal: number) =>
    Array.from({ length: n }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, kcal }));
  it('stabil súlynál a bevitel a TDEE', () => {
    const r = estimateTdee(
      days(28, 2200),
      [
        { date: '2026-01-01', weightKg: 70 },
        { date: '2026-01-14', weightKg: 70 },
        { date: '2026-01-28', weightKg: 70 },
      ],
      28,
    );
    expect(r).toMatchObject({ tdee: 2200, weeklyChange: 0 });
  });
  it('kevés adatnál null', () => {
    expect(estimateTdee(days(5, 2000), [{ date: '2026-01-01', weightKg: 70 }], 28)).toBeNull();
    expect(
      estimateTdee(
        days(20, 2000),
        [
          { date: '2026-01-01', weightKg: 70 },
          { date: '2026-01-02', weightKg: 70 },
          { date: '2026-01-03', weightKg: 70 },
        ],
        28,
      ),
    ).toBeNull();
  });
});

describe('defaultPortion', () => {
  const base = { servingSize: null, units: [], basis: 'g' as const, density: null };
  it('megszokott → adag → darab → 100 g', () => {
    expect(defaultPortion({ ...base, usual: { amount: 2, unit: 'g' } })).toEqual({ amount: 2, unit: 'g' });
    expect(defaultPortion({ ...base, servingSize: 30 })).toEqual({ amount: 1, unit: 'adag' });
    expect(defaultPortion({ ...base, servingSize: 1 })).toEqual({ amount: 100, unit: 'g' });
    expect(defaultPortion({ ...base, units: [{ unit: 'db', label: null, grams: 120 }] })).toEqual({
      amount: 1,
      unit: 'db',
    });
    // a megszokott egység már nem értelmezhető → alapadag
    expect(defaultPortion({ ...base, usual: { amount: 1, unit: 'szelet' } })).toEqual({
      amount: 100,
      unit: 'g',
    });
  });
});
