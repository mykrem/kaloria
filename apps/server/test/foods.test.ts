import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import offProduct from './fixtures/off-product.json' with { type: 'json' };
import usdaSearch from './fixtures/usda-search.json' with { type: 'json' };
import { makeApp } from './helpers.js';
import { mapOffProduct, OpenFoodFacts } from '../src/foods/off.js';
import { mapFdcFood, Usda } from '../src/foods/usda.js';
import { normalizeName } from '../src/foods/service.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('külső források leképezése', () => {
  it('OFF termék → normalizált élelmiszer', () => {
    const f = mapOffProduct(offProduct.product)!;
    expect(f).toMatchObject({
      source: 'off',
      name: 'Trappista sajt',
      brand: 'Tesztmárka',
      barcode: '5998817311110',
      basis: 'g',
      kcal: 356,
      salt: 1.5,
      servingSize: 30,
      allergens: 'tej',
    });
    expect(f.confidence).toBeGreaterThan(0.7);
  });

  it('OFF: kJ-ból kcal, hiányzó név → null', () => {
    expect(
      mapOffProduct({ code: '1', product_name: 'x', nutriments: { 'energy-kj_100g': 418.4 } })!.kcal,
    ).toBe(100);
    expect(mapOffProduct({ code: '1', nutriments: { 'energy-kcal_100g': 1 } })).toBeNull();
  });

  it('OFF: ml-alapú ital', () => {
    const f = mapOffProduct({
      code: '2',
      product_name: 'Tej',
      quantity: '1 l',
      nutriments: { 'energy-kcal_100g': 46 },
    })!;
    expect(f.basis).toBe('ml');
  });

  it('USDA → normalizált élelmiszer, energia nélküli kihagyva', () => {
    const egg = mapFdcFood(usdaSearch.foods[0]!)!;
    expect(egg).toMatchObject({ source: 'usda', kcal: 143, protein: 12.6, salt: 0.355 });
    expect(mapFdcFood(usdaSearch.foods[1]!)).toBeNull();
  });

  it('ékezet- és kisbetű-független keresési kulcs', () => {
    expect(normalizeName('  TEJFÖL  20% ')).toBe('tejfol 20%');
  });
});

describe('élelmiszer API', () => {
  let app: FastifyInstance;
  let c: Client;
  const offFetch = vi.fn();
  const usdaFetch = vi.fn();

  beforeEach(async () => {
    offFetch.mockReset();
    usdaFetch.mockReset();
    app = await makeApp(
      {},
      {
        off: new OpenFoodFacts('Kaloria-test/1.0', offFetch),
        usda: new Usda(() => 'teszt-kulcs', usdaFetch),
      },
    );
    c = new Client(app);
    await register(c, new VirtualAuthenticator(ORIGIN), 'anna');
  });
  afterEach(async () => {
    await app.close();
  });

  const manual = {
    name: 'Nagyi túrós palacsintája',
    kcal: 210,
    protein: 9,
    carbs: 28,
    sugar: 12,
    fat: 7,
    satFat: 3,
    fiber: 1,
    salt: 0.3,
    servingSize: 120,
    units: [{ unit: 'db', grams: 80 }],
  };

  it('kézi felvitel, keresés ékezet nélkül, szerkesztés, törlés', async () => {
    const created = (await c.send('POST', '/api/foods', manual)).json().food;
    expect(created).toMatchObject({ source: 'own', mine: true, units: [{ unit: 'db', grams: 80 }] });

    const s = (await c.get('/api/foods/search?q=turos%20palacsinta&external=0')).json();
    expect(s.items[0].id).toBe(created.id);

    const upd = await c.send('PUT', `/api/foods/${created.id}`, { ...manual, kcal: 220 });
    expect(upd.json().food.kcal).toBe(220);
    expect((await c.send('DELETE', `/api/foods/${created.id}`)).statusCode).toBe(200);
    expect((await c.get(`/api/foods/${created.id}`)).statusCode).toBe(404);
  });

  it('érvénytelen bevitel 400 magyar üzenettel', async () => {
    const r = await c.send('POST', '/api/foods', { ...manual, name: '' });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toContain('Add meg a nevét');
  });

  it('minden felvitt étel közös (a „shared: false” is), de csak a tulajdonos szerkesztheti', async () => {
    const priv = (
      await c.send('POST', '/api/foods', { ...manual, name: 'Titkos recept', shared: false })
    ).json().food;
    expect(priv.shared).toBe(true);
    await c.send('PUT', '/api/admin/registration', { mode: 'open' });
    const b = new Client(app);
    await register(b, new VirtualAuthenticator(ORIGIN), 'bela');
    expect((await b.get(`/api/foods/${priv.id}`)).json().food.mine).toBe(false);
    expect((await b.send('PUT', `/api/foods/${priv.id}`, manual)).statusCode).toBe(404);
  });

  it('duplikáció: „alma” = „Alma” = „ÁLMA” (név+márka) vagy azonos vonalkód → 409; kérésre mégis létrehozható', async () => {
    const alma = (
      await c.send('POST', '/api/foods', { ...manual, name: 'Alma', barcode: '5998817311110' })
    ).json().food;
    for (const name of ['alma', 'ALMA', ' Álma ']) {
      const r = await c.send('POST', '/api/foods', { ...manual, name });
      expect(r.statusCode, name).toBe(409);
      expect(r.json()).toMatchObject({
        error: 'duplicate',
        details: { reason: 'name', food: { id: alma.id } },
      });
    }
    const byCode = await c.send('POST', '/api/foods', {
      ...manual,
      name: 'Más név',
      barcode: '5998817311110',
    });
    expect(byCode.json()).toMatchObject({ error: 'duplicate', details: { reason: 'barcode' } });
    // más márkával nem duplikáció
    expect(
      (await c.send('POST', '/api/foods', { ...manual, name: 'alma', brand: 'Kertész' })).statusCode,
    ).toBe(200);
    // figyelmeztetés után mégis
    expect((await c.send('POST', '/api/foods?duplikat=1', { ...manual, name: 'alma' })).statusCode).toBe(200);
  });

  it('vonalkód: OFF-ból lekérve, de nem mentjük; ellenőrzés után a helyi tétel jön, OFF-hívás nélkül', async () => {
    offFetch.mockResolvedValue(json(offProduct));
    const r1 = (await c.get('/api/foods/barcode/5998817311110')).json();
    expect(r1.food).toMatchObject({ name: 'Trappista sajt', source: 'off', verified: false });
    expect(r1.food.id).toBe('ext-off-5998817311110');
    expect(offFetch).toHaveBeenCalledTimes(1);
    const [url, init] = offFetch.mock.calls[0]!;
    expect(String(url)).toContain('/api/v3/product/5998817311110');
    expect((init as RequestInit).headers).toMatchObject({ 'User-Agent': 'Kaloria-test/1.0' });
    // a külső találat visszatölthető (ellenőrző nézet), de az adatbázisban nincs
    expect((await c.get(`/api/foods/${r1.food.id}`)).json().food.name).toBe('Trappista sajt');
    expect((await c.get('/api/foods/search?q=trappista&external=0')).json().items).toHaveLength(0);
    // második lekérés: még nincs helyben → újra az OFF-ot kérdezi
    await c.get('/api/foods/barcode/5998817311110');
    expect(offFetch).toHaveBeenCalledTimes(2);

    // ellenőrzés → saját tétel; onnantól a vonalkód és a keresés is ezt adja, OFF-hívás nélkül
    const mine = (
      await c.send('POST', '/api/foods', { ...manual, name: 'Trappista sajt', barcode: '5998817311110' })
    ).json().food;
    expect((await c.get('/api/foods/barcode/5998817311110')).json().food.id).toBe(mine.id);
    expect(offFetch).toHaveBeenCalledTimes(2);
    expect((await c.get('/api/foods/search?q=5998817311110')).json().items[0].id).toBe(mine.id);
    const s = (await c.get('/api/foods/search?q=trappista')).json();
    expect(s.items.map((i: { id: string }) => i.id)).toEqual([mine.id]);
  });

  it('vonalkód: hibás ellenőrzőjegy és ismeretlen termék', async () => {
    expect((await c.get('/api/foods/barcode/5998817311111')).statusCode).toBe(400);
    offFetch.mockResolvedValue(json({ status: 'failure', result: { id: 'product_not_found' } }, 404));
    expect((await c.get('/api/foods/barcode/4006381333931')).json().food).toBeNull();
  });

  it('vonalkód: OFF elérhetetlen → érthető üzenet, a többi működik', async () => {
    offFetch.mockRejectedValue(new Error('Időtúllépés'));
    const r = (await c.get('/api/foods/barcode/4006381333931')).json();
    expect(r.food).toBeNull();
    expect(r.message).toContain('nem elérhető');
  });

  it('rétegzett keresés: helyi + OFF + USDA (angol kifejezés), forrásállapottal', async () => {
    offFetch.mockResolvedValue(json({ hits: [offProduct.product] }));
    usdaFetch.mockResolvedValue(json(usdaSearch));
    const r = (await c.get('/api/foods/search?q=raw%20egg')).json();
    const sources = r.items.map((i: { source: string }) => i.source);
    expect(sources).toContain('off');
    expect(sources).toContain('usda');
    expect(r.sources.find((s: { source: string }) => s.source === 'usda').count).toBe(1);
    // az USDA-kulcs fejlécben megy, nem az URL-ben
    const [url, init] = usdaFetch.mock.calls[0]!;
    expect(String(url)).not.toContain('teszt-kulcs');
    expect((init as RequestInit).headers).toMatchObject({ 'X-Api-Key': 'teszt-kulcs' });
  });

  it('külső hiba nem akasztja meg a helyi keresést', async () => {
    await c.send('POST', '/api/foods', { ...manual, name: 'Rakott krumpli' });
    offFetch.mockRejectedValue(new Error('Időtúllépés'));
    const r = (await c.get('/api/foods/search?q=rakott')).json();
    expect(r.items).toHaveLength(1);
    expect(r.sources.find((s: { source: string }) => s.source === 'off').error).toBeTruthy();
  });

  it('kedvenc jelölés', async () => {
    const f = (await c.send('POST', '/api/foods', manual)).json().food;
    await c.send('PUT', `/api/foods/${f.id}/favorite`, { defaultAmount: 2, defaultUnit: 'db' });
    expect((await c.get(`/api/foods/${f.id}`)).json().food.favorite).toBe(true);
    await c.send('DELETE', `/api/foods/${f.id}/favorite`);
    expect((await c.get(`/api/foods/${f.id}`)).json().food.favorite).toBe(false);
  });
});
