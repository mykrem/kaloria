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

  it('tömeges export → import (módosítás + új), módosítás és törlés; receptben használt kimarad', async () => {
    const a = (await bela.send('POST', '/api/foods', food('Alma'))).json().food;
    const b = (await bela.send('POST', '/api/foods', food('Banán'))).json().food;
    const ex = (await admin.send('POST', '/api/admin/foods/export', { scope: 'user' })).json();
    expect(ex.format).toBe('kaloria-foods');
    expect(ex.items.map((i: { name: string }) => i.name)).toEqual(['Alma', 'Banán']);
    expect(ex.items[0].units).toEqual([{ unit: 'db', label: null, grams: 50 }]);

    const items = [
      { ...ex.items[0], kcal: 52 },
      { name: 'Körte', kcal: 57, protein: 0.4, carbs: 15, fat: 0.1, source: 'off' },
      { name: '', kcal: -1 },
      // duplikáció: „alma” = „Alma” (kis-/nagybetű) → nem jön létre
      { name: 'alma', kcal: 50, protein: 0.3, carbs: 14, fat: 0.2, source: 'own' },
    ];
    const imp = (
      await admin.send('POST', '/api/admin/foods/import', { format: 'kaloria-foods', items })
    ).json();
    expect(imp).toMatchObject({ created: 1, updated: 1, failedCount: 2 });
    expect(imp.failed.map((f: { index: number }) => f.index)).toEqual([2, 3]);
    expect(imp.failed[1].error).toMatch(/Már van ilyen étel: Alma/);
    const alma = (await admin.get(`/api/foods/${a.id}`)).json().food;
    expect(alma).toMatchObject({ kcal: 52, verified: true, mine: false });
    const list = (await admin.get('/api/admin/foods?scope=all&q=korte')).json();
    expect(list.items.map((i: { name: string }) => i.name)).toEqual(['Körte']);
    const korte = list.items[0];
    expect(korte).toMatchObject({ source: 'off', verified: false, owner: 'anna' });

    // tömeges módosítás: ellenőrzöttnek jelölés
    expect(
      (
        await admin.send('POST', '/api/admin/foods/update', { ids: [korte.id], set: { verified: true } })
      ).json(),
    ).toEqual({ updated: 1 });
    expect((await admin.get('/api/admin/foods?scope=user&q=korte')).json().total).toBe(1);
    expect((await admin.get('/api/admin/foods?scope=user&pending=1&q=korte')).json().total).toBe(0);

    // a receptben használt tétel nem törlődik
    const r = await bela.send('POST', '/api/recipes', {
      name: 'Gyümölcssaláta',
      servings: 2,
      items: [{ foodId: b.id, amount: 100, unit: 'g' }],
    });
    expect(r.statusCode, r.body).toBe(200);
    const del = (await admin.send('POST', '/api/admin/foods/delete', { ids: [a.id, b.id, korte.id] })).json();
    expect(del.deleted).toBe(2);
    expect(del.skipped.map((x: { name: string }) => x.name)).toEqual(['Banán']);
    expect((await bela.send('POST', '/api/admin/foods/delete', { ids: [b.id] })).statusCode).toBe(403);
  });
});

describe('admin: duplikátumok és hibajelzések', () => {
  it('a duplikált (régi) tételek csoportosítva listázódnak és egy kattintással összevonhatók', async () => {
    const a = (await admin.send('POST', '/api/foods', food('Alma'))).json().food;
    // a duplikáció-ellenőrzés előtti állapot: mégis létrehozva
    const b = (await bela.send('POST', '/api/foods?duplikat=1', food('ALMA'))).json().food;
    const c1 = (await admin.send('POST', '/api/foods', food('Keksz', '5998817211017'))).json().food;
    const c2 = (await bela.send('POST', '/api/foods?duplikat=1', food('Kekszek', '5998817211017'))).json()
      .food;
    await log(bela, b.id, 2);
    await bela.send('PUT', `/api/foods/${b.id}/favorite`, {});

    expect((await bela.get('/api/admin/foods/duplicates')).statusCode).toBe(403);
    const g = (await admin.get('/api/admin/foods/duplicates')).json().groups;
    expect(g).toHaveLength(2);
    const byName = g.find((x: { reason: string }) => x.reason === 'name');
    expect(byName.foods.map((f: { id: string }) => f.id).sort()).toEqual([a.id, b.id].sort());
    expect(byName.foods.find((f: { id: string }) => f.id === b.id).uses).toEqual({
      entries: 2,
      recipes: 0,
      favorites: 1,
    });
    const byCode = g.find((x: { reason: string }) => x.reason === 'barcode');
    expect(byCode.foods.map((f: { id: string }) => f.id).sort()).toEqual([c1.id, c2.id].sort());

    // a hibajelzés is átkerül az összevonáskor
    await bela.send('POST', `/api/foods/${b.id}/report`, { message: 'Duplikált tétel' });
    const m = await admin.send('POST', '/api/admin/foods/merge', { targetId: a.id, sourceIds: [b.id] });
    expect(m.json()).toEqual({ merged: 1, entries: 2 });
    const rep = (await admin.get('/api/admin/reports')).json();
    expect(rep.reports[0].food.id).toBe(a.id);
    expect((await admin.get('/api/admin/foods/duplicates')).json().groups).toHaveLength(1);

    // eltérő név, azonos tápérték (pl. a sült változat a nyers értékeivel) → külön csoport
    const raw = (await bela.send('POST', '/api/foods', { ...food('Pulykamell'), kcal: 104 })).json().food;
    const fried = (await bela.send('POST', '/api/foods', { ...food('Sült pulykamell'), kcal: 104 })).json()
      .food;
    await bela.send('POST', '/api/foods', { ...food('Főtt pulykamell'), kcal: 140 });
    const groups = (await admin.get('/api/admin/foods/duplicates')).json().groups;
    const nut = groups.find((x: { reason: string }) => x.reason === 'nutrients');
    expect(nut.foods.map((f: { id: string }) => f.id)).toEqual([raw.id, fried.id]);
  });

  it('hibajelzés: a felhasználó jelez, az admin lezárja', async () => {
    const a = (await admin.send('POST', '/api/foods', food('Körte'))).json().food;
    expect((await bela.send('POST', `/api/foods/${a.id}/report`, { message: 'x' })).statusCode).toBe(400);
    const r = await bela.send('POST', `/api/foods/${a.id}/report`, {
      message: 'A címkén 52 kcal szerepel',
    });
    expect(r.statusCode, r.body).toBe(200);
    expect((await bela.get('/api/admin/reports')).statusCode).toBe(403);
    const list = (await admin.get('/api/admin/reports')).json();
    expect(list.open).toBe(1);
    expect(list.reports[0]).toMatchObject({
      user: 'bela',
      message: 'A címkén 52 kcal szerepel',
      status: 'open',
      food: { id: a.id, name: 'Körte' },
    });
    await admin.send('PATCH', `/api/admin/reports/${list.reports[0].id}`, { status: 'resolved' });
    const after = (await admin.get('/api/admin/reports')).json();
    expect(after).toMatchObject({ open: 0, reports: [] });
    const all = (await admin.get('/api/admin/reports?status=all')).json();
    expect(all.reports[0]).toMatchObject({ status: 'resolved' });
    expect(all.reports[0].resolvedAt).toBeGreaterThan(0);
  });

  it('egyedi egység: a közös tétel meglévő egységét más nem írhatja felül', async () => {
    const a = (await admin.send('POST', '/api/foods', food('Kifli'))).json().food;
    const ok = await bela.send('POST', `/api/foods/${a.id}/units`, { unit: 'Szelet', grams: 20 });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(
      ok
        .json()
        .food.units.map((u: { unit: string }) => u.unit)
        .sort(),
    ).toEqual(['db', 'szelet']);
    const no = await bela.send('POST', `/api/foods/${a.id}/units`, { unit: 'db', grams: 10 });
    expect(no.statusCode).toBe(409);
    expect((await admin.send('POST', `/api/foods/${a.id}/units`, { unit: 'db', grams: 60 })).statusCode).toBe(
      200,
    );
  });
});
