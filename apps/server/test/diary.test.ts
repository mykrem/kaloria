import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { todayISO } from '@kaloria/shared';
import { makeApp } from './helpers.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';

let app: FastifyInstance;
let c: Client;
const uuid = () => crypto.randomUUID();
const D = '2026-12-11';

const zab = {
  name: 'Zabpehely',
  kcal: 370,
  protein: 13,
  carbs: 60,
  sugar: 1,
  fat: 7,
  satFat: 1.2,
  fiber: 10,
  salt: 0.01,
  servingSize: 50,
};
const tej = {
  name: 'Tej 1,5%',
  basis: 'ml',
  density: 1.03,
  kcal: 46,
  protein: 3.4,
  carbs: 4.8,
  sugar: 4.8,
  fat: 1.5,
  satFat: 1,
  fiber: 0,
  salt: 0.1,
};

beforeEach(async () => {
  app = await makeApp({}, { off: { search: async () => [], byBarcode: async () => null } as never });
  c = new Client(app);
  await register(c, new VirtualAuthenticator(ORIGIN), 'anna');
});
afterEach(async () => {
  await app.close();
});

async function food(body: object) {
  return (await c.send('POST', '/api/foods', body)).json().food as { id: string };
}

describe('napló', () => {
  it('alap étkezések létrejönnek; bejegyzés étellel, szerver oldali számítással', async () => {
    const day0 = (await c.get(`/api/log?date=${D}`)).json();
    expect(day0.meals.map((m: { name: string }) => m.name)).toEqual([
      'Reggeli',
      'Tízórai',
      'Ebéd',
      'Uzsonna',
      'Vacsora',
      'Nasi',
    ]);
    const f = await food(zab);
    const id = uuid();
    const r = await c.send('POST', '/api/log', {
      id,
      date: D,
      mealTypeId: day0.meals[0].id,
      foodId: f.id,
      amount: 1.5,
      unit: 'adag',
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().entry).toMatchObject({ grams: 75, kcal: 277.5, protein: 9.75, name: 'Zabpehely' });

    const day = (await c.get(`/api/log?date=${D}`)).json();
    expect(day.entries).toHaveLength(1);
    expect(day.totals.kcal).toBe(277.5);
  });

  it('idempotens upsert (offline szinkron): ugyanaz az id kétszer → egy bejegyzés, frissítve', async () => {
    const f = await food(zab);
    const id = uuid();
    const base = { id, date: D, mealTypeId: null, foodId: f.id, amount: 50, unit: 'g' };
    await c.send('POST', '/api/log', base);
    await c.send('POST', '/api/log', { ...base, amount: 100 });
    const day = (await c.get(`/api/log?date=${D}`)).json();
    expect(day.entries).toHaveLength(1);
    expect(day.entries[0].kcal).toBe(370);
  });

  it('régebbi kliensváltozat nem írja felül a frissebbet', async () => {
    const f = await food(zab);
    const id = uuid();
    const t = Date.now();
    await c.send('POST', '/api/log', {
      id,
      date: D,
      mealTypeId: null,
      foodId: f.id,
      amount: 100,
      unit: 'g',
      clientUpdatedAt: t,
    });
    const r = await c.send('POST', '/api/log', {
      id,
      date: D,
      mealTypeId: null,
      foodId: f.id,
      amount: 10,
      unit: 'g',
      clientUpdatedAt: t - 60_000,
    });
    expect(r.json().stale).toBe(true);
    expect(r.json().entry.amount).toBe(100);
  });

  it('ml-alapú étel dl-ben és grammban', async () => {
    const f = await food(tej);
    const r = (
      await c.send('POST', '/api/log', {
        id: uuid(),
        date: D,
        mealTypeId: null,
        foodId: f.id,
        amount: 2,
        unit: 'dl',
      })
    ).json();
    expect(r.entry).toMatchObject({ grams: 200, kcal: 92 });
    const bad = await c.send('POST', '/api/log', {
      id: uuid(),
      date: D,
      mealTypeId: null,
      foodId: f.id,
      amount: 1,
      unit: 'db',
    });
    expect(bad.statusCode).toBe(400);
  });

  it('gyors rögzítés tápértékkel (étel nélkül)', async () => {
    const r = await c.send('POST', '/api/log', {
      id: uuid(),
      date: D,
      mealTypeId: null,
      amount: 1,
      unit: 'adag',
      name: 'Pizza (becslés)',
      source: 'ai',
      grams: 350,
      nutrients: { kcal: 850, protein: 35, carbs: 95, sugar: 8, fat: 35, satFat: 14, fiber: 5, salt: 4 },
    });
    expect(r.json().entry).toMatchObject({ source: 'ai', kcal: 850, foodId: null });
  });

  it('törlés (soft, idempotens) és másolás előző napról', async () => {
    const f = await food(zab);
    const meals = (await c.get(`/api/meals`)).json().meals;
    const a = uuid();
    await c.send('POST', '/api/log', {
      id: a,
      date: '2026-12-10',
      mealTypeId: meals[0].id,
      foodId: f.id,
      amount: 50,
      unit: 'g',
    });
    await c.send('POST', '/api/log', {
      id: uuid(),
      date: '2026-12-10',
      mealTypeId: meals[2].id,
      foodId: f.id,
      amount: 80,
      unit: 'g',
    });
    const copy = (
      await c.send('POST', '/api/log/copy', { from: '2026-12-10', to: D, mealTypeId: meals[0].id })
    ).json();
    expect(copy.copied).toBe(1);
    expect(copy.day.entries).toHaveLength(1);
    expect(copy.day.entries[0].id).not.toBe(a);

    expect((await c.send('DELETE', `/api/log/${a}`)).statusCode).toBe(200);
    expect((await c.send('DELETE', `/api/log/${a}`)).statusCode).toBe(200);
    expect((await c.get('/api/log?date=2026-12-10')).json().entries).toHaveLength(1);
  });

  it('legutóbbiak és kedvencek', async () => {
    const f = await food(zab);
    await c.send('POST', '/api/log', {
      id: uuid(),
      date: D,
      mealTypeId: null,
      foodId: f.id,
      amount: 60,
      unit: 'g',
    });
    const recent = (await c.get('/api/log/recent')).json().items;
    expect(recent[0]).toMatchObject({ food: { id: f.id }, last: { amount: 60, unit: 'g' } });
    const fav = await c.send('PUT', `/api/foods/${f.id}/favorite`, {});
    expect(fav.statusCode, fav.body).toBe(200);
    const favs = await c.get('/api/favorites');
    expect(favs.json().items[0]?.food.id, favs.body).toBe(f.id);
  });

  it('víz', async () => {
    await c.send('POST', '/api/water', { id: uuid(), date: D, ml: 250 });
    const day = (await c.send('POST', '/api/water', { id: uuid(), date: D, ml: 500 })).json();
    expect(day.waterTotal).toBe(750);
  });

  it('más felhasználó bejegyzését nem írhatja felül', async () => {
    const f = await food(zab);
    const id = uuid();
    await c.send('POST', '/api/log', { id, date: D, mealTypeId: null, foodId: f.id, amount: 50, unit: 'g' });
    await c.send('PUT', '/api/admin/registration', { mode: 'open' });
    const b = new Client(app);
    await register(b, new VirtualAuthenticator(ORIGIN), 'bela');
    const r = await b.send('POST', '/api/log', {
      id,
      date: D,
      mealTypeId: null,
      foodId: f.id,
      amount: 999,
      unit: 'g',
    });
    expect(r.statusCode).toBe(409);
    await b.send('DELETE', `/api/log/${id}`);
    expect((await c.get(`/api/log?date=${D}`)).json().entries).toHaveLength(1);
  });

  it('időszak-összesítő', async () => {
    const f = await food(zab);
    await c.send('POST', '/api/log', {
      id: uuid(),
      date: '2026-12-09',
      mealTypeId: null,
      foodId: f.id,
      amount: 100,
      unit: 'g',
    });
    await c.send('POST', '/api/log', {
      id: uuid(),
      date: D,
      mealTypeId: null,
      foodId: f.id,
      amount: 50,
      unit: 'g',
    });
    const r = (await c.get('/api/log/range?from=2026-12-01&to=2026-12-31')).json();
    expect(r.days.map((d: { date: string; kcal: number }) => [d.date, d.kcal])).toEqual([
      ['2026-12-09', 370],
      ['2026-12-11', 185],
    ]);
  });
});

describe('célok és testméretek', () => {
  it('profil → javaslat, cél mentése, súly a mérések közé kerül', async () => {
    const p = (
      await c.send('PUT', '/api/profile', {
        sex: 'female',
        birthYear: 1990,
        heightCm: 168,
        weightKg: 64,
        activity: 'light',
        goal: 'lose',
        goalRate: 0.5,
      })
    ).json();
    expect(p.suggestion.kcal).toBeGreaterThan(1200);
    const { bmr: _b, tdee: _t, delta: _d, clamped: _c, ...goal } = p.suggestion;
    await c.send('PUT', '/api/goals', goal);
    const g = (await c.get('/api/goals')).json();
    expect(g.goal.kcal).toBe(p.suggestion.kcal);
    expect(g.profile.weightKg).toBe(64);
    expect((await c.get('/api/body')).json().items[0].weightKg).toBe(64);
    // a napi nézet is mutatja a célt
    expect((await c.get(`/api/log?date=${todayISO()}`)).json().goal).not.toBeNull();
  });

  it('kézi cél felülírás, a régi napokra a korábbi cél érvényes', async () => {
    const base = { protein: 100, carbs: 200, fat: 60, fiber: 30, sugar: 50, salt: 5, waterMl: 2000 };
    await c.send('PUT', '/api/goals', { ...base, kcal: 2000, effectiveFrom: '2026-12-01', manual: true });
    await c.send('PUT', '/api/goals', { ...base, kcal: 1800, effectiveFrom: '2026-12-10', manual: true });
    expect((await c.get('/api/log?date=2026-12-05')).json().goal.kcal).toBe(2000);
    expect((await c.get('/api/log?date=2026-12-11')).json().goal.kcal).toBe(1800);
    expect((await c.get('/api/log?date=2026-11-30')).json().goal).toBeNull();
  });

  it('testméretek: legalább egy érték kell', async () => {
    expect((await c.send('POST', '/api/body', { id: uuid(), date: D })).statusCode).toBe(400);
    const r = await c.send('POST', '/api/body', { id: uuid(), date: D, waistCm: 80 });
    expect(r.json().item.waistCm).toBe(80);
  });
});

describe('receptek', () => {
  it('összetevőkből számol, adag egységként naplózható, törölhető', async () => {
    const z1 = await food(zab);
    const t1 = await food(tej);
    const rec = (
      await c.send('POST', '/api/recipes', {
        name: 'Zabkása',
        servings: 2,
        items: [
          { foodId: z1.id, amount: 100, unit: 'g' },
          { foodId: t1.id, amount: 3, unit: 'dl' },
        ],
      })
    ).json();
    // 370 + 138 = 508 kcal; 100 g + 300 ml × 1,03 = 409 g
    expect(rec.total.kcal).toBe(508);
    expect(rec.rawWeight).toBe(409);
    expect(rec.perServing.kcal).toBe(254);
    expect(rec.servingGrams).toBe(204.5);

    const entry = (
      await c.send('POST', '/api/log', {
        id: uuid(),
        date: D,
        mealTypeId: null,
        foodId: rec.foodId,
        amount: 1,
        unit: 'adag',
      })
    ).json().entry;
    expect(entry.source).toBe('recipe');
    expect(entry.kcal).toBeCloseTo(254, 0);

    // főzés utáni tömeggel: az adag kcal-ja ugyanaz marad
    const upd = (
      await c.send('PUT', `/api/recipes/${rec.id}`, {
        name: 'Zabkása',
        servings: 2,
        cookedWeight: 600,
        items: [
          { foodId: z1.id, amount: 100, unit: 'g' },
          { foodId: t1.id, amount: 3, unit: 'dl' },
        ],
      })
    ).json();
    expect(upd.servingGrams).toBe(300);
    expect(upd.per100g.kcal).toBeCloseTo(84.7, 1);

    // összetevőként használt étel nem törölhető
    expect((await c.send('DELETE', `/api/foods/${z1.id}`)).statusCode).toBe(409);

    expect((await c.send('DELETE', `/api/recipes/${rec.id}`)).statusCode).toBe(200);
    // a napló megmarad
    expect((await c.get(`/api/log?date=${D}`)).json().entries[0].name).toBe('Zabkása');
  });
});
