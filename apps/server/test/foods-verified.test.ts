import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp } from './helpers.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';
import type { ExternalFood } from '../src/foods/types.js';

const ext = (id: string, name: string, barcode: string | null = null): ExternalFood => ({
  source: 'off',
  externalId: id,
  name,
  brand: null,
  barcode,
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
  lang: 'hu',
});

const manual = {
  kcal: 200,
  protein: 10,
  carbs: 5,
  sugar: 1,
  fat: 15,
  satFat: 8,
  fiber: 0,
  salt: 1,
  units: [],
};

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function setup(off: object) {
  app = await makeApp({}, { off: off as never });
  const c = new Client(app);
  await register(c, new VirtualAuthenticator(ORIGIN), 'anna');
  return c;
}

type Item = { id: string; name: string; verified: boolean; source: string };
const names = (r: { items: Item[] }) => r.items.map((i) => i.name);

describe('ellenőrzött tápértékek', () => {
  it('a saját tétel ellenőrzött, a külső és az AI-becslés nem; a szűrő csak az ellenőrzötteket adja', async () => {
    let offCalls = 0;
    const c = await setup({
      search: async () => {
        offCalls++;
        return [ext('1', 'Trappista sajt'), ext('2', 'Emmentaler sajt')];
      },
      byBarcode: async () => null,
    });
    const own = (await c.send('POST', '/api/foods', { ...manual, name: 'Nagyi túrós sajt' })).json().food;
    expect(own.verified).toBe(true);
    const ai = (await c.send('POST', '/api/foods', { ...manual, name: 'AI sajtos tál', source: 'ai' })).json()
      .food;
    expect(ai.verified).toBe(false);

    const all = (await c.get('/api/foods/search?q=sajt')).json();
    expect(names(all)).toEqual(expect.arrayContaining(['Trappista sajt', 'Nagyi túrós sajt']));
    expect(all.items.find((i: Item) => i.source === 'off').verified).toBe(false);

    const before = offCalls;
    const ver = (await c.get('/api/foods/search?q=sajt&verified=1')).json();
    expect(names(ver)).toEqual(['Nagyi túrós sajt']);
    expect(offCalls).toBe(before); // külső forrás nem fut
  });

  it('külső tétel ellenőrzése: a másolat a saját adatbázisba kerül, és kiváltja a külsőt', async () => {
    const c = await setup({
      search: async () => [ext('5998817311110', 'Trappista sajt', '5998817311110')],
      byBarcode: async (code: string) => ext(code, 'Trappista sajt', code),
    });
    const off = (await c.get('/api/foods/barcode/5998817311110')).json().food;
    expect(off).toMatchObject({ source: 'off', verified: false });

    // a felhasználó ellenőrzi (javítja) a tápértéket → új, ellenőrzött tétel
    const copy = (
      await c.send('POST', '/api/foods', {
        ...manual,
        name: 'Trappista sajt',
        barcode: '5998817311110',
        kcal: 356,
        source: 'label',
      })
    ).json().food;
    expect(copy).toMatchObject({ verified: true, mine: true, kcal: 356 });

    // a vonalkód már az ellenőrzöttet adja, a keresésben a külső nem jelenik meg mellette
    expect((await c.get('/api/foods/barcode/5998817311110')).json().food.id).toBe(copy.id);
    const s = (await c.get('/api/foods/search?q=trappista')).json();
    expect(s.items.map((i: Item) => i.id)).toEqual([copy.id]);
  });
});
