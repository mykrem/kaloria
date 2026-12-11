import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp } from './helpers.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';
import type { ExternalFood } from '../src/foods/types.js';
import { mapOffProduct } from '../src/foods/off.js';

const ext = (id: string, name: string, hu: boolean, source: 'off' | 'usda' = 'off'): ExternalFood => ({
  source,
  externalId: id,
  name,
  brand: null,
  barcode: null,
  basis: 'g',
  kcal: 100,
  protein: 1,
  carbs: 20,
  sugar: null,
  fat: 1,
  satFat: null,
  fiber: null,
  salt: null,
  confidence: 0.7,
  servingSize: null,
  servingLabel: null,
  ingredients: null,
  allergens: null,
  imageUrl: null,
  lang: hu ? 'hu' : 'de',
  hu,
});

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function setup(off: object) {
  app = await makeApp({}, { off: off as never, offImportDelayMs: 0 });
  const c = new Client(app);
  await register(c, new VirtualAuthenticator(ORIGIN), 'anna');
  return c;
}

describe('magyar szűrő', () => {
  it('OFF-termék magyar besorolása', () => {
    const base = { code: '4000000000000', nutriments: { 'energy-kcal_100g': 50 } };
    expect(mapOffProduct({ ...base, product_name: 'Milch' })!.hu).toBe(false);
    expect(mapOffProduct({ ...base, product_name: 'Milch', countries_tags: ['en:hungary'] })!.hu).toBe(true);
    expect(mapOffProduct({ ...base, product_name_hu: 'Tej' })!.hu).toBe(true);
    expect(mapOffProduct({ ...base, code: '5998817311110', product_name: 'X' })!.hu).toBe(true);
  });

  it('hu=1: csak magyar tételek, saját ételek mindig magyarnak számítanak, USDA kimarad', async () => {
    let huArg: boolean | undefined;
    const c = await setup({
      search: async (_q: string, _n: number, hu?: boolean) => {
        huArg = hu;
        const all = [ext('1', 'Trappista sajt', true), ext('2', 'Emmentaler Käse sajt', false)];
        return hu ? all.filter((f) => f.hu) : all;
      },
      byBarcode: async () => null,
    });
    const own = await c.send('POST', '/api/foods', {
      name: 'Nagyi túrós sajt',
      kcal: 200,
      protein: 10,
      carbs: 5,
      sugar: 1,
      fat: 15,
      satFat: 8,
      fiber: 0,
      salt: 1,
      units: [],
    });
    expect(own.statusCode, own.body).toBe(200);
    const all = (await c.get('/api/foods/search?q=sajt')).json();
    expect(huArg).toBe(false);
    expect(all.items.map((i: { name: string }) => i.name)).toContain('Emmentaler Käse sajt');

    const hu = (await c.get('/api/foods/search?q=sajt&hu=1')).json();
    expect(huArg).toBe(true);
    const names = hu.items.map((i: { name: string }) => i.name);
    expect(names).toContain('Trappista sajt');
    expect(names).toContain('Nagyi túrós sajt');
    // a korábban gyorsítótárazott nem magyar OFF-tétel sem jön a helyi találatokból
    expect(names).not.toContain('Emmentaler Käse sajt');
    expect(hu.sources.map((s: { source: string }) => s.source)).not.toContain('usda');
  });
});

describe('Open Food Facts magyar import', () => {
  it('lapoz, betölti a termékeket, összesít, és megjegyzi az eredményt', async () => {
    const pages: number[] = [];
    const c = await setup({
      search: async () => [],
      byBarcode: async () => null,
      listHungarian: async (page: number, size: number) => {
        pages.push(page);
        const n = page < 3 ? size : 40;
        const products = Array.from({ length: n - 2 }, (_, i) =>
          ext(`${page}-${i}`, `Termék ${page}-${i}`, true),
        );
        return { count: 2 * size + 40, received: n, products };
      },
    });
    const start = (await c.send('POST', '/api/admin/off-import', { max: 1000 })).json();
    expect(start.running).toBe(true);
    expect((await c.send('POST', '/api/admin/off-import', { max: 1000 })).statusCode).toBe(409);
    await expect.poll(async () => (await c.get('/api/admin/off-import')).json().running).toBe(false);
    const st = (await c.get('/api/admin/off-import')).json();
    expect(pages).toEqual([1, 2, 3]);
    expect(st).toMatchObject({ total: 240, pages: 3, imported: 98 + 98 + 38, skipped: 6, error: null });
    expect(st.last.imported).toBe(234);
    const sys = (await c.get('/api/admin/system')).json();
    expect(sys.counts.offHuFoods).toBe(234);
    const found = (await c.get('/api/foods/search?q=termek%202-5&external=0&hu=1')).json();
    expect(found.items[0].name).toBe('Termék 2-5');
  });

  it('a maximum és a hiba is megállítja; nem admin nem indíthat', async () => {
    let calls = 0;
    const c = await setup({
      search: async () => [],
      byBarcode: async () => null,
      listHungarian: async (page: number, size: number) => {
        calls++;
        if (page === 3) throw new Error('OFF nem elérhető');
        return {
          count: 10_000,
          received: size,
          products: Array.from({ length: size }, (_, i) => ext(`${page}-${i}`, `T ${page}-${i}`, true)),
        };
      },
    });
    await c.send('POST', '/api/admin/off-import', { max: 150 });
    await expect.poll(async () => (await c.get('/api/admin/off-import')).json().running).toBe(false);
    expect(calls).toBe(2);
    await c.send('POST', '/api/admin/off-import', { max: 1000 });
    await expect.poll(async () => (await c.get('/api/admin/off-import')).json().running).toBe(false);
    expect((await c.get('/api/admin/off-import')).json().error).toMatch(/nem elérhető/);

    await c.send('PUT', '/api/admin/registration', { mode: 'open' });
    const b = new Client(app);
    await register(b, new VirtualAuthenticator(ORIGIN), 'bela');
    expect((await b.send('POST', '/api/admin/off-import', {})).statusCode).toBe(403);
  });
});
