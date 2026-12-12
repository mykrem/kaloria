import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp } from './helpers.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';
import { createBackup, pruneBackups, restoreBackup } from '../src/lib/backup.js';

let app: FastifyInstance;
let c: Client;
let dir: string;
const uuid = () => crypto.randomUUID();
const food = {
  name: 'Lecsó',
  kcal: 60,
  protein: 1.5,
  carbs: 6,
  sugar: 4,
  fat: 3.5,
  satFat: 0.5,
  fiber: 1.8,
  salt: 0.6,
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kaloria-test-'));
  app = await makeApp({ DATA_DIR: dir, BACKUP_DIR: join(dir, 'backups'), EXTERNAL_LOOKUPS: 'false' });
  c = new Client(app);
  await register(c, new VirtualAuthenticator(ORIGIN), 'anna');
});
afterEach(async () => {
  await app.close();
});

async function seed(cl = c) {
  const f = (await cl.send('POST', '/api/foods', { ...food, shared: false })).json().food;
  const meals = (await cl.get('/api/meals')).json().meals;
  await cl.send('POST', '/api/log', {
    id: uuid(),
    date: '2026-12-09',
    mealTypeId: meals[2].id,
    foodId: f.id,
    amount: 300,
    unit: 'g',
    note: 'ebéd; "házi"',
  });
  await cl.send('POST', '/api/log', {
    id: uuid(),
    date: '2026-12-10',
    mealTypeId: meals[0].id,
    foodId: f.id,
    amount: 150,
    unit: 'g',
  });
  await cl.send('POST', '/api/water', { id: uuid(), date: '2026-12-10', ml: 500 });
  await cl.send('POST', '/api/body', { id: uuid(), date: '2026-12-10', weightKg: 70.5 });
  return f;
}

describe('export / import', () => {
  it('CSV: BOM, pontosvessző, tizedesvessző, escaping', async () => {
    await seed();
    const r = await c.get('/api/account/export?format=csv');
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toMatch(/attachment; filename="kaloria-naplo-/);
    const t = r.body;
    expect(t.charCodeAt(0)).toBe(0xfeff);
    const lines = t.slice(1).trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Dátum;Étkezés;Étel/);
    expect(lines[1]).toContain('2026-12-09;Ebéd;Lecsó;;300;g;300;180;4,5;');
    expect(lines[1]).toContain('"ebéd; ""házi"""');
  });

  it('JSON export → import egy másik fiókba (másik szerveren)', async () => {
    await seed();
    const exp = (await c.get('/api/account/export')).json();
    expect(exp).toMatchObject({ app: 'kaloria', version: 1 });
    expect(exp.entries).toHaveLength(2);
    expect(exp.foods).toHaveLength(1);
    expect(typeof exp.entries[0].createdAt).toBe('number');

    const app2 = await makeApp({ EXTERNAL_LOOKUPS: 'false' });
    try {
      const d = new Client(app2);
      await register(d, new VirtualAuthenticator(ORIGIN), 'bela');
      const r = await d.send('POST', '/api/account/import', exp);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().imported).toMatchObject({ entries: 2, foods: 1, water: 1, body: 1 });
      const day = (await d.get('/api/log?date=2026-12-09')).json();
      expect(day.entries[0]).toMatchObject({ name: 'Lecsó', kcal: 180 });
      expect(day.meals.find((m: { id: string }) => m.id === day.entries[0].mealTypeId)?.name).toBe('Ebéd');
      // ismételt import nem duplikál
      expect((await d.send('POST', '/api/account/import', exp)).json().imported.entries).toBe(0);
    } finally {
      await app2.close();
    }
  });

  it('import: más felhasználó azonosítóját nem írja felül', async () => {
    await seed();
    const exp = (await c.get('/api/account/export')).json();
    await c.send('PUT', '/api/admin/registration', { mode: 'open' });
    const b = new Client(app);
    await register(b, new VirtualAuthenticator(ORIGIN), 'bela');
    const r = (await b.send('POST', '/api/account/import', exp)).json();
    expect(r.imported.entries).toBe(0);
    expect((await c.get('/api/log?date=2026-12-09')).json().entries).toHaveLength(1);
  });

  it('érvénytelen import → 400', async () => {
    expect((await c.send('POST', '/api/account/import', { app: 'mas' })).statusCode).toBe(400);
  });
});

describe('fiók törlése', () => {
  it('megerősítés kell; a receptek nem maradnak árván láthatók, a felvitt ételek közösek maradnak', async () => {
    await c.send('PUT', '/api/admin/registration', { mode: 'open' });
    const b = new Client(app);
    await register(b, new VirtualAuthenticator(ORIGIN), 'bela');
    const priv = await seed(b);
    const pub = (await b.send('POST', '/api/foods', { ...food, name: 'Közös lecsó', shared: true })).json()
      .food;
    await b.send('POST', '/api/recipes', {
      name: 'Titkos recept',
      servings: 1,
      items: [{ foodId: priv.id, amount: 100, unit: 'g' }],
    });

    expect((await b.send('DELETE', '/api/account', { confirm: 'rossz' })).statusCode).toBe(400);
    const r = await b.send('DELETE', '/api/account', { confirm: 'Bela' });
    expect(r.statusCode, r.body).toBe(200);
    expect((await b.get('/api/auth/me')).json().user).toBeNull();

    // béla receptje törlődik; a felvitt ételei (minden étel közös) névtelenül megmaradnak
    expect((await c.get(`/api/foods/${priv.id}`)).statusCode).toBe(200);
    expect((await c.get(`/api/foods/${pub.id}`)).statusCode).toBe(200);
    const s = (await c.get('/api/foods/search?q=titkos')).json();
    expect(JSON.stringify(s)).not.toContain('Titkos recept');
  });

  it('az egyetlen admin nem törölheti magát, ha vannak más felhasználók', async () => {
    await c.send('PUT', '/api/admin/registration', { mode: 'open' });
    await register(new Client(app), new VirtualAuthenticator(ORIGIN), 'bela');
    expect((await c.send('DELETE', '/api/account', { confirm: 'anna' })).statusCode).toBe(409);
  });
});

describe('statisztika', () => {
  it('napi összesítők, víz, súly, top ételek, étkezésenként', async () => {
    await seed();
    await c.send('PUT', '/api/goals', {
      kcal: 1800,
      protein: 100,
      carbs: 200,
      fat: 60,
      fiber: 25,
      sugar: 45,
      salt: 5,
      waterMl: 2000,
      effectiveFrom: '2026-12-01',
    });
    const s = (await c.get('/api/stats?from=2026-12-05&to=2026-12-11')).json();
    expect(s.days.map((d: { date: string; kcal: number }) => [d.date, d.kcal])).toEqual([
      ['2026-12-09', 180],
      ['2026-12-10', 90],
    ]);
    expect(s.water).toEqual([{ date: '2026-12-10', ml: 500 }]);
    expect(s.weights).toEqual([{ date: '2026-12-10', weightKg: 70.5 }]);
    expect(s.goals[0]).toMatchObject({ effectiveFrom: '2026-12-01', kcal: 1800 });
    expect(s.topFoods[0]).toMatchObject({ name: 'Lecsó', kcal: 270, count: 2 });
    expect(s.byMeal.map((m: { name: string }) => m.name)).toEqual(['Reggeli', 'Ebéd']);
  });
});

describe('mentések', () => {
  it('JSON-mentés gzip-pel, visszaállítás; megőrzés; admin letöltés', async () => {
    await seed();
    const b = await createBackup(app);
    expect(b.name).toMatch(/\.json\.gz$/);
    const raw = JSON.parse(gunzipSync(readFileSync(join(dir, 'backups', b.name))).toString());
    expect(raw).toMatchObject({ format: 'kaloria-backup', version: 2 });
    expect(raw.tables.log_entries).toHaveLength(2);

    // visszaállítás: a mentés utáni változás eltűnik, a munkamenet is visszaáll
    const meals = (await c.get('/api/meals')).json().meals;
    const day = (await c.get('/api/log?date=2026-12-10')).json();
    await c.send('DELETE', `/api/log/${day.entries[0].id}`);
    await c.send('POST', '/api/water', { id: uuid(), date: '2026-12-11', ml: 250 });
    expect(await restoreBackup(app, join(dir, 'backups', b.name))).toBeGreaterThan(5);
    const after = (await c.get('/api/log?date=2026-12-10')).json();
    expect(after.entries).toHaveLength(1);
    expect((await c.get('/api/meals')).json().meals.length).toBe(meals.length);
    expect((await c.get('/api/log?date=2026-12-11')).json().waterTotal).toBe(0);

    // régi mentés törlődik, a friss megmarad
    const old = join(dir, 'backups', 'kaloria-2020-01-01-0300.db.gz');
    writeFileSync(old, 'x');
    utimesSync(old, new Date('2020-01-01'), new Date('2020-01-01'));
    await pruneBackups(app);
    expect(readdirSync(join(dir, 'backups')).filter((n) => n.endsWith('.gz'))).toEqual([b.name]);

    const list = (await c.get('/api/admin/backups')).json().backups;
    expect(list[0].name).toBe(b.name);
    const dl = await c.get(`/api/admin/backups/${b.name}`);
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toBe('application/gzip');
    expect((await c.get('/api/admin/backups/..%2F..%2Fetc%2Fpasswd')).statusCode).toBe(400);
    const sys = (await c.get('/api/admin/system')).json();
    expect(sys.counts.entries).toBe(2);
    expect(sys.backup.retentionDays).toBe(14);
  });
});

describe('átállás 1.x SQLite-ról', () => {
  it('az első induláskor átveszi a régi adatbázist, a fájl megmarad', async () => {
    const Database = (await import('better-sqlite3')).default;
    const d2 = mkdtempSync(join(tmpdir(), 'kaloria-legacy-'));
    const file = join(d2, 'kaloria.db');
    const sq = new Database(file);
    sq.exec(readFileSync(join(import.meta.dirname, 'fixtures', 'legacy-sqlite-1x.sql'), 'utf8'));
    const t = Date.parse('2026-12-01T10:00:00Z');
    sq.prepare(
      `insert into users (id, username, username_norm, role, webauthn_user_id, store_images, disabled, created_at, updated_at)
       values ('11111111-1111-4111-8111-111111111111', 'regi', 'regi', 'admin', 'wa', 0, 0, ?, ?)`,
    ).run(t, t);
    sq.prepare(
      `insert into meal_types (id, user_id, name, sort, archived) values ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Ebéd', 2, 0)`,
    ).run();
    sq.prepare(
      `insert into foods (id, owner_id, name, name_norm, source, confidence, basis, kcal, protein, carbs, fat, hu, shared, created_at, updated_at)
       values ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'Lecsó', 'lecso', 'own', 1, 'g', 80.5, 2, 6, 5, 1, 1, ?, ?)`,
    ).run(t, t);
    sq.prepare(
      `insert into log_entries (id, user_id, date, meal_type_id, food_id, name, source, amount, unit, grams, kcal, protein, carbs, fat, created_at, updated_at)
       values ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', '2026-12-01', '22222222-2222-4222-8222-222222222222',
               '33333333-3333-4333-8333-333333333333', 'Lecsó', 'own', 300, 'g', 300, 241.5, 6, 18, 15, ?, ?)`,
    ).run(t, t);
    sq.prepare(
      `insert into app_settings (key, value, updated_at) values ('registrationMode', '"open"', ?)`,
    ).run(t);
    sq.close();

    const a2 = await makeApp({ DATA_DIR: d2, EXTERNAL_LOOKUPS: 'false' });
    try {
      const { foods: foodsT, logEntries: le, users: us } = await import('../src/db/schema.js');
      const u = (await a2.db.select().from(us))[0]!;
      expect(u).toMatchObject({ username: 'regi', role: 'admin', disabled: false });
      expect(u.createdAt.getTime()).toBe(t);
      const f = (await a2.db.select().from(foodsT))[0]!;
      expect(f).toMatchObject({ name: 'Lecsó', kcal: 80.5, verified: true, shared: true });
      expect((await a2.db.select().from(le))[0]).toMatchObject({ kcal: 241.5, foodId: f.id });
      expect(a2.settings.get('registrationMode')).toBe('open');
      expect(existsSync(file)).toBe(true);
    } finally {
      await a2.close();
    }
  });
});
