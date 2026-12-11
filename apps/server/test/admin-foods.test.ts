import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID as uuid } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { makeApp } from './helpers.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';

const food = (name: string, barcode: string | null = null) => ({
  name,
  barcode,
  basis: 'g',
  kcal: 100,
  protein: 5,
  carbs: 10,
  sugar: 1,
  fat: 2,
  satFat: 1,
  fiber: 1,
  salt: 0.1,
  units: [{ unit: 'db', grams: 50 }],
});

let app: FastifyInstance;
let admin: Client;
let bela: Client;
beforeEach(async () => {
  app = await makeApp({ EXTERNAL_LOOKUPS: 'false' });
  admin = new Client(app);
  await register(admin, new VirtualAuthenticator(ORIGIN), 'anna');
  await admin.send('PUT', '/api/admin/registration', { mode: 'open' });
  bela = new Client(app);
  await register(bela, new VirtualAuthenticator(ORIGIN), 'bela');
});
afterEach(async () => {
  await app.close();
});

async function log(c: Client, foodId: string, n = 1) {
  const meals = (await c.get('/api/meals')).json().meals;
  for (let i = 0; i < n; i++)
    await c.send('POST', '/api/log', {
      id: uuid(),
      date: '2026-12-10',
      mealTypeId: meals[0].id,
      foodId,
      amount: 100,
      unit: 'g',
    });
}

describe('top ételek', () => {
  it('a leggyakrabban választottak elöl', async () => {
    const a = (await bela.send('POST', '/api/foods', food('Alma'))).json().food;
    const b = (await bela.send('POST', '/api/foods', food('Banán'))).json().food;
    await log(bela, a.id, 3);
    await log(bela, b.id, 1);
    const top = (await bela.get('/api/log/recent?sort=top')).json().items;
    expect(top.map((x: { food: { name: string }; uses: number }) => [x.food.name, x.uses])).toEqual([
      ['Alma', 3],
      ['Banán', 1],
    ]);
    expect(top[0].food.shared).toBe(true);
    const recent = (await bela.get('/api/log/recent')).json().items;
    expect(recent[0].food.name).toBe('Banán');
  });
});

describe('admin: ételek szerkesztése és összevonása', () => {
  it('lista, szerkesztés más tételén, összevonás áthelyezéssel', async () => {
    const t = (await bela.send('POST', '/api/foods', food('Trappista sajt'))).json().food;
    const d = (
      await bela.send('POST', '/api/foods', {
        ...food('Trapista sajt', '5998817311110'),
        units: [{ unit: 'szelet', grams: 20 }],
      })
    ).json().food;
    await log(bela, t.id, 2);
    await log(bela, d.id, 3);
    await bela.send('PUT', `/api/foods/${d.id}/favorite`, {});

    const l = (await admin.get('/api/admin/foods?q=trap')).json();
    expect(l.total).toBe(2);
    expect(l.items.find((x: { id: string }) => x.id === d.id)).toMatchObject({ owner: 'bela', uses: 3 });

    // admin szerkeszthet más tételét; a felhasználó nem
    const e = await admin.send('PUT', `/api/foods/${t.id}`, {
      ...food('Trappista sajt (zsíros)'),
      kcal: 350,
    });
    expect(e.statusCode, e.body).toBe(200);
    expect(e.json().food.kcal).toBe(350);
    const a2 = (await admin.send('POST', '/api/foods', food('Admin tétel'))).json().food;
    expect((await bela.send('PUT', `/api/foods/${a2.id}`, food('x'))).statusCode).toBe(404);

    const m = await admin.send('POST', '/api/admin/foods/merge', { targetId: t.id, sourceIds: [d.id] });
    expect(m.statusCode, m.body).toBe(200);
    expect(m.json()).toEqual({ merged: 1, entries: 3 });

    const merged = (await bela.get(`/api/foods/${t.id}`)).json().food;
    expect(merged.barcode).toBe('5998817311110');
    expect(merged.units.map((u: { unit: string }) => u.unit).sort()).toEqual(['db', 'szelet']);
    expect(merged.favorite).toBe(true);
    expect((await bela.get(`/api/foods/${d.id}`)).statusCode).toBe(404);
    const top = (await bela.get('/api/log/recent?sort=top')).json().items;
    expect(top).toHaveLength(1);
    expect(top[0].uses).toBe(5);
  });

  it('hibás összevonás és jogosultság', async () => {
    const t = (await bela.send('POST', '/api/foods', food('A'))).json().food;
    expect(
      (await admin.send('POST', '/api/admin/foods/merge', { targetId: t.id, sourceIds: [uuid()] }))
        .statusCode,
    ).toBe(400);
    expect((await bela.get('/api/admin/foods')).statusCode).toBe(403);
    expect(
      (await bela.send('POST', '/api/admin/foods/merge', { targetId: t.id, sourceIds: [t.id] })).statusCode,
    ).toBe(403);
  });
});
