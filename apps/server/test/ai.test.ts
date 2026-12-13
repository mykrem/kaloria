import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MealAnalysisSchema } from '@kaloria/shared';
import { makeApp } from './helpers.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';
import { parseJsonLoose, strictJsonSchema } from '../src/ai/groq.js';
import {
  pieceUnits,
  samePreparation,
  withoutSize,
  withPreparationName,
  withPreparationQuestion,
} from '../src/routes/ai.js';
import { cleanImage, sniffImage } from '../src/lib/image.js';

// minimális JPEG: SOI, APP0 (JFIF), APP1 (Exif + GPS-szerű szöveg), COM, SOS, EOI
function jpegWithExif() {
  const seg = (marker: number, payload: Buffer) => {
    const h = Buffer.alloc(4);
    h[0] = 0xff;
    h[1] = marker;
    h.writeUInt16BE(payload.length + 2, 2);
    return Buffer.concat([h, payload]);
  };
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'binary')),
    seg(0xe1, Buffer.from('Exif\0\0GPS 47.4979N 19.0402E titkos', 'binary')),
    seg(0xfe, Buffer.from('megjegyzes', 'binary')),
    Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0x33, 0xff, 0xd9]),
    Buffer.alloc(200, 0x44),
  ]);
}

const meal = {
  isFood: true,
  confidence: 0.7,
  warnings: [],
  items: [
    {
      name: 'Rántott csirkemell',
      amount: 1,
      unit: 'adag',
      grams: 180,
      kcal: 430,
      protein: 42,
      carbs: 18,
      sugar: 1,
      fat: 21,
      satFat: 4,
      fiber: 1,
      salt: 1.4,
      confidence: 0.7,
      note: null,
    },
    {
      name: 'Hasábburgonya',
      amount: 150,
      unit: 'g',
      grams: 150,
      kcal: 900, // szándékosan hibás → figyelmeztetés
      protein: 5,
      carbs: 50,
      sugar: 0.5,
      fat: 22,
      satFat: 2,
      fiber: 4,
      salt: 0.8,
      confidence: 0.8,
      note: null,
    },
  ],
};

interface Captured {
  url: string;
  body: Record<string, unknown> | null;
  auth: string | null;
}

function mockGroq(
  captured: Captured[],
  reply: (body: Record<string, unknown>) => unknown,
  status = 200,
): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    captured.push({ url: String(url), body, auth: new Headers(init?.headers).get('authorization') });
    if (String(url).endsWith('/models'))
      return Response.json(
        { data: [{ id: 'qwen/qwen3.8-27b' }, { id: 'openai/gpt-oss-120b' }] },
        { status: status === 200 ? 200 : status },
      );
    if (status !== 200) return Response.json({ error: { message: 'bad' } }, { status });
    return Response.json({
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: JSON.stringify(reply(body!)) },
        },
      ],
      usage: { prompt_tokens: 1500, completion_tokens: 300, total_tokens: 1800 },
    });
  }) as typeof fetch;
}

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function setup(
  env: Record<string, string> = { GROQ_API_KEY: 'gsk_env_kulcs_1234567890abcdef' },
  f?: typeof fetch,
) {
  app = await makeApp({ ...env, EXTERNAL_LOOKUPS: 'false' }, { fetch: f });
  const c = new Client(app);
  await register(c, new VirtualAuthenticator(ORIGIN), 'anna');
  return c;
}

describe('képkezelés', () => {
  it('felismeri a formátumot és eltávolítja az EXIF-et/megjegyzést', () => {
    const j = jpegWithExif();
    expect(sniffImage(j)).toBe('image/jpeg');
    const clean = cleanImage(`data:image/jpeg;base64,${j.toString('base64')}`, 1e6);
    expect(clean.data.includes(Buffer.from('GPS'))).toBe(false);
    expect(clean.data.includes(Buffer.from('megjegyzes'))).toBe(false);
    expect(clean.data.includes(Buffer.from('JFIF'))).toBe(true);
    expect(
      clean.data
        .subarray(-209, -200)
        .equals(Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0x33, 0xff, 0xd9])),
    ).toBe(true);
  });
  it('elutasítja a nem képet és a túl nagyot', () => {
    expect(() => cleanImage(Buffer.from('<svg></svg>').toString('base64'), 1e6)).toThrow(/Nem támogatott/);
    expect(() => cleanImage(jpegWithExif().toString('base64'), 100)).toThrow(/túl nagy/);
  });
});

describe('AI-étel segédfüggvények', () => {
  it('főzhető ételnél mindig rákérdez az elkészítés módjára', () => {
    expect(withPreparationQuestion('csirkemell', [])[0]!.question).toBe('Hogyan készült?');
    expect(withPreparationQuestion('Rántott csirkemell', [])).toEqual([]);
    expect(withPreparationQuestion('banán', [])).toEqual([]);
    const own = [{ question: 'Hogyan készült a hal?', options: ['sütve', 'főzve'] }];
    expect(withPreparationQuestion('lazac', own)).toEqual(own);
  });
  it('a nem nyers elkészítés a névbe kerül, hogy a nyers és a sült külön étel legyen', () => {
    expect(withPreparationName('Csirkemell', 'roston sült')).toBe('Roston sült csirkemell');
    expect(withPreparationName('Csirkemell', 'nyers')).toBe('Csirkemell');
    expect(withPreparationName('Rántott csirkemell', 'panírozott, olajban sült')).toBe('Rántott csirkemell');
    expect(withPreparationName('Rizs', 'főtt')).toBe('Főtt rizs');
    expect(samePreparation('nyers', 'roston sült')).toBe(false);
    expect(samePreparation(null, 'roston sült')).toBe(true);
    expect(samePreparation('nyers', '')).toBe(true);
  });
  it('a méret nem kerül a névbe; darabos adagok kis / közepes / nagy', () => {
    expect(withoutSize('Nagy banán')).toBe('Banán');
    expect(withoutSize('kis alma')).toBe('Alma');
    expect(withoutSize('Banán')).toBe('Banán');
    expect(pieceUnits(120, 90, 150).map((u) => u.unit)).toEqual(['kis db', 'db', 'nagy db']);
    expect(pieceUnits(120, 130, 100).map((u) => u.unit)).toEqual(['db']);
  });
});

describe('strict JSON séma', () => {
  it('minden objektum zárt és minden mező kötelező', () => {
    const js = strictJsonSchema(MealAnalysisSchema) as {
      additionalProperties: boolean;
      required: string[];
      properties: { items: { items: { required: string[]; additionalProperties: boolean } } };
    };
    expect(js.additionalProperties).toBe(false);
    expect(js.required).toEqual(['isFood', 'items', 'confidence', 'warnings']);
    expect(js.properties.items.items.additionalProperties).toBe(false);
    expect(js.properties.items.items.required).toContain('sugar');
    expect(JSON.stringify(js)).not.toMatch(/maximum|maxItems|\$schema/);
  });
});

describe('AI végpontok', () => {
  it('címke képről: Groq vision kérés EXIF nélkül, validálás, naplózott költség; fotóelemzés nincs', async () => {
    const cap: Captured[] = [];
    const label = {
      isLabel: true,
      name: 'Zabfalat',
      brand: null,
      barcode: '5998817311110',
      basis: 'g',
      kcal: 412,
      protein: 9.5,
      carbs: 66,
      sugar: 21,
      fat: 11,
      satFat: 3.2,
      fiber: 6.5,
      salt: 0.4,
      servingSize: 30,
      servingLabel: null,
      ingredients: null,
      allergens: null,
      confidence: 0.9,
      warnings: [],
    };
    const c = await setup(
      undefined,
      mockGroq(cap, () => label),
    );
    const r = await c.send('POST', '/api/ai/label', { image: jpegWithExif().toString('base64') });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().label).toMatchObject({ name: 'Zabfalat', kcal: 412, barcode: '5998817311110' });

    const req = cap[0]!;
    expect(req.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(req.auth).toBe('Bearer gsk_env_kulcs_1234567890abcdef');
    const messages = req.body!.messages as {
      content: string | { type: string; image_url?: { url: string } }[];
    }[];
    const parts = messages[1]!.content as { type: string; image_url?: { url: string } }[];
    const url = parts.find((x) => x.type === 'image_url')!.image_url!.url;
    expect(url).toMatch(/^data:image\/jpeg;base64,/);
    expect(Buffer.from(url.split(',')[1]!, 'base64').includes(Buffer.from('GPS'))).toBe(false);
    const rf = req.body!.response_format as { type: string; json_schema: { strict: boolean; name: string } };
    expect(rf).toMatchObject({ type: 'json_schema', json_schema: { strict: true, name: 'label_analysis' } });

    const st = (await c.get('/api/ai/status')).json();
    expect(st).toMatchObject({ configured: true, usedToday: 1, ownKey: false });
    // a kulcs soha nem kerül a kliensre
    expect(JSON.stringify(st)).not.toContain('gsk_env');
    // az ételfotó-elemzés megszűnt
    expect((await c.send('POST', '/api/ai/photo', { image: 'x'.repeat(200) })).statusCode).toBe(404);
  });

  it('szöveges rögzítés: a helyi étel adatai, az ismeretlen tétel AI-becslés marad, nem mentjük', async () => {
    const cap: Captured[] = [];
    const c = await setup(
      undefined,
      mockGroq(cap, () => meal),
    );
    // „Rántott csirkemell” már megvan helyben (ellenőrzött, 100 g = 250 kcal)
    const local = (
      await c.send('POST', '/api/foods', {
        name: 'rántott csirkemell',
        kcal: 250,
        protein: 20,
        carbs: 10,
        sugar: 1,
        fat: 14,
        satFat: 3,
        fiber: 0.5,
        salt: 1,
        units: [],
      })
    ).json().food;
    const r = await c.send('POST', '/api/ai/text', { text: 'rántott csirkemell hasábburgonyával' });
    expect(r.statusCode, r.body).toBe(200);
    const [a, b] = r.json().analysis.items;
    expect(a).toMatchObject({
      origin: 'local',
      grams: 180,
      kcal: 450,
      food: { id: local.id, verified: true },
    });
    expect(b).toMatchObject({ origin: 'estimate', food: null, name: 'Hasábburgonya' });
    // az adatbázisba nem került be
    expect((await c.get('/api/foods/search?q=hasabburgonya&external=0')).json().items).toHaveLength(0);
    const req = cap[0]!;
    expect((req.body!.response_format as { json_schema: { name: string } }).json_schema.name).toBe(
      'meal_analysis',
    );
  });

  it('interaktív AI-étel: pontosító kérdések, a válaszok a generáláshoz mennek', async () => {
    const cap: Captured[] = [];
    const chicken = {
      isFood: true,
      name: 'Panírozott, olajban sült csirkemell',
      basis: 'g',
      kcal: 230,
      protein: 20,
      carbs: 10,
      sugar: 0.5,
      fat: 12,
      satFat: 2,
      fiber: 0.5,
      salt: 0.9,
      servingSize: null,
      servingLabel: null,
      preparation: 'panírozott, olajban sült',
      pieceGrams: null,
      pieceSmallGrams: null,
      pieceLargeGrams: null,
      confidence: 0.8,
    };
    const c = await setup(
      undefined,
      mockGroq(cap, (body) =>
        (body.response_format as { json_schema: { name: string } }).json_schema.name === 'food_questions'
          ? {
              isFood: true,
              questions: [
                {
                  question: 'Hogyan készült?',
                  options: ['nyers', 'roston sült', 'panírozott, olajban sült'],
                },
                { question: 'Bőrrel?', options: ['bőr nélkül', 'bőrrel', 'bőr nélkül'] },
                { question: 'Rossz kérdés', options: ['csak egy'] },
              ],
            }
          : chicken,
      ),
    );
    const q = await c.send('POST', '/api/foods/generate/questions', { name: 'csirkemell' });
    expect(q.statusCode, q.body).toBe(200);
    expect(q.json()).toEqual({
      existing: null,
      variants: [],
      questions: [
        { question: 'Hogyan készült?', options: ['nyers', 'roston sült', 'panírozott, olajban sült'] },
        { question: 'Bőrrel?', options: ['bőr nélkül', 'bőrrel'] },
      ],
    });
    const g = await c.send('POST', '/api/foods/generate', {
      name: 'csirkemell',
      answers: [{ question: 'Hogyan készült?', answer: 'panírozott, olajban sült' }],
    });
    expect(g.json()).toMatchObject({ existing: false, food: { preparation: 'panírozott, olajban sült' } });
    expect(JSON.stringify(cap.at(-1)!.body!.messages)).toContain('Hogyan készült? →');

    // ugyanez a név → a meglévőt ajánlja AI-hívás nélkül; force-szal mégis kérdez
    const n = cap.length;
    const again = (
      await c.send('POST', '/api/foods/generate/questions', { name: 'PANÍROZOTT, olajban sült csirkemell' })
    ).json();
    expect(again.existing).toMatchObject({ id: g.json().food.id });
    expect(cap).toHaveLength(n);
    const forced = (
      await c.send('POST', '/api/foods/generate/questions', {
        name: 'panírozott, olajban sült csirkemell',
        force: true,
      })
    ).json();
    expect(forced.existing).toBeNull();
    expect(cap).toHaveLength(n + 1);
    // a generálás az AI által adott azonos nevű ételnél a meglévőt adja (nincs duplikátum)
    const dup = (
      await c.send('POST', '/api/foods/generate', {
        name: 'csirkemell',
        answers: [{ question: 'Hogyan készült?', answer: 'panírozott' }],
      })
    ).json();
    expect(dup).toMatchObject({ existing: true, food: { id: g.json().food.id } });
  });

  it('nyers után a sült csirkemell külön étel, saját tápértékkel (akkor is, ha az AI „Csirkemell”-nek nevezi)', async () => {
    const cap: Captured[] = [];
    const base = {
      isFood: true,
      name: 'Csirkemell',
      basis: 'g',
      sugar: 0,
      satFat: 0.5,
      fiber: 0,
      salt: 0.2,
      carbs: 0,
      servingSize: null,
      servingLabel: null,
      pieceGrams: null,
      pieceSmallGrams: null,
      pieceLargeGrams: null,
      confidence: 0.8,
    };
    let reply: Record<string, unknown> = { ...base, kcal: 110, protein: 23, fat: 1.5, preparation: 'nyers' };
    const c = await setup(
      undefined,
      mockGroq(cap, () => reply),
    );
    const raw = (await c.send('POST', '/api/foods/generate', { name: 'csirkemell', answers: [] })).json();
    expect(raw).toMatchObject({
      existing: false,
      food: { name: 'Csirkemell', kcal: 110, preparation: 'nyers' },
    });
    reply = { ...base, kcal: 165, protein: 31, fat: 3.6, preparation: 'roston sült' };
    const grilled = (
      await c.send('POST', '/api/foods/generate', {
        name: 'csirkemell',
        answers: [{ question: 'Hogyan készült?', answer: 'roston sült' }],
      })
    ).json();
    expect(grilled).toMatchObject({
      existing: false,
      food: { name: 'Roston sült csirkemell', kcal: 165, preparation: 'roston sült' },
    });
    expect(grilled.food.id).not.toBe(raw.food.id);
    expect(JSON.stringify(cap.at(-1)!.body!.messages)).toContain('roston / sütőben sült ≈ 165 kcal');
    // újabb „csirkemell”: a meglévő változatokat sorolja fel, AI-hívás nélkül
    const n = cap.length;
    const v = (await c.send('POST', '/api/foods/generate/questions', { name: 'Csirkemell' })).json();
    expect(v.variants.map((f: { name: string }) => f.name).sort()).toEqual([
      'Csirkemell',
      'Roston sült csirkemell',
    ]);
    expect(v.questions).toEqual([]);
    expect(cap).toHaveLength(n);
    // új változat kérésekor az AI megkapja a meglévőket
    reply = { isFood: true, questions: [] };
    await c.send('POST', '/api/foods/generate/questions', { name: 'csirkemell', force: true });
    expect(JSON.stringify(cap.at(-1)!.body!.messages)).toContain('Roston sült csirkemell (roston sült)');
    // soha nincs duplikátum: más néven, de azonos elkészítéssel és tápértékkel a meglévőt adja
    reply = {
      ...base,
      name: 'Grillezett csirkemell',
      kcal: 166,
      protein: 31,
      fat: 3.6,
      preparation: 'roston sült',
    };
    const twin = (
      await c.send('POST', '/api/foods/generate', {
        name: 'csirkemell',
        answers: [{ question: 'Hogyan készült?', answer: 'grillen' }],
      })
    ).json();
    expect(twin).toMatchObject({ existing: true, food: { id: grilled.food.id } });
  });

  it('AI-duplikációvizsgálat: hasonló nevű csoportok, összevonható párok és gyanús értékek', async () => {
    const cap: Captured[] = [];
    let reply: unknown = { duplicates: [], issues: [] };
    const c = await setup(
      undefined,
      mockGroq(cap, () => reply),
    );
    const mk = async (name: string, kcal: number, preparation: string) =>
      (
        await c.send('POST', '/api/foods', {
          name,
          basis: 'g',
          kcal,
          protein: 23,
          carbs: 0,
          sugar: 0,
          fat: 1.5,
          satFat: 0.4,
          fiber: 0,
          salt: 0.2,
          preparation,
          verified: false,
          units: [],
        })
      ).json().food;
    const a = await mk('Csirkemell', 110, 'nyers');
    const b = await mk('Csirkemell filé', 112, 'nyers');
    const s = await mk('Roston sült csirkemell', 110, 'roston sült');
    await mk('Alma', 52, 'nyers');
    const text = () => JSON.stringify(cap.at(-1)!.body!.messages);
    // az AI a sorszámokra hivatkozik; kitaláljuk, melyik melyik
    const ref = (name: string) => Number(new RegExp(`\\[(\\d+)\\] ${name} ·`).exec(text())![1]);
    await c.send('POST', '/api/admin/foods/duplicates/ai', {});
    expect(text()).toContain('Roston sült csirkemell');
    expect(text()).not.toContain('Alma');
    reply = {
      duplicates: [
        { refs: [ref('Csirkemell'), ref('Csirkemell filé'), 999], note: 'Ugyanaz a nyers csirkemell.' },
      ],
      issues: [{ ref: ref('Roston sült csirkemell'), note: 'Roston sült csirkemell ≈ 165 kcal / 100 g.' }],
    };
    const r = (await c.send('POST', '/api/admin/foods/duplicates/ai', {})).json();
    expect(r.checked).toBe(3);
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ reason: 'ai', note: 'Ugyanaz a nyers csirkemell.' });
    expect(r.groups[0].foods.map((f: { id: string }) => f.id).sort()).toEqual([a.id, b.id].sort());
    expect(r.issues).toEqual([
      expect.objectContaining({
        note: expect.stringContaining('165'),
        food: expect.objectContaining({ id: s.id }),
      }),
    ]);
  });

  it('név alapú AI-étel: helyi találatnál nincs AI-hívás, újnál mentjük', async () => {
    const cap: Captured[] = [];
    const banana = {
      isFood: true,
      name: 'Banán',
      basis: 'g',
      kcal: 89,
      protein: 1.1,
      carbs: 22.8,
      sugar: 12.2,
      fat: 0.3,
      satFat: 0.1,
      fiber: 2.6,
      salt: 0,
      servingSize: 120,
      servingLabel: '1 közepes banán',
      preparation: 'Nyers',
      pieceGrams: 120,
      pieceSmallGrams: 90,
      pieceLargeGrams: 150,
      confidence: 0.9,
    };
    const c = await setup(
      undefined,
      mockGroq(cap, () => banana),
    );
    const r1 = (await c.send('POST', '/api/foods/generate', { name: 'banán' })).json();
    expect(r1).toMatchObject({ existing: false, food: { name: 'Banán', source: 'ai', kcal: 89 } });
    // darabos étel: az alapadag 1 db (nem „1 adag = 1 g”)
    // egy étel, három adagmérettel (nem külön „kis/nagy banán”)
    expect(r1.food.units).toEqual(
      expect.arrayContaining([
        { unit: 'kis db', label: 'kicsi', grams: 90 },
        { unit: 'db', label: 'közepes', grams: 120 },
        { unit: 'nagy db', label: 'nagy', grams: 150 },
      ]),
    );
    expect(r1.food.units).toHaveLength(3);
    expect(r1.food.servingSize).toBeNull();
    expect(r1.food.preparation).toBe('nyers');
    expect(JSON.stringify(cap[0]!.body!.messages)).toMatch(/panírozott, olajban sült/);
    expect((cap[0]!.body!.response_format as { json_schema: { name: string } }).json_schema.name).toBe(
      'generic_food',
    );
    const r2 = (await c.send('POST', '/api/foods/generate', { name: 'BANÁN' })).json();
    expect(r2).toMatchObject({ existing: true, food: { id: r1.food.id } });
    expect(cap).toHaveLength(1);
    const list = (await c.get('/api/admin/foods?scope=ai')).json();
    expect(list.items.map((i: { name: string }) => i.name)).toEqual(['Banán']);
    // ellenőrzésre vár; az AI-étel a felhasználói ételek közé nem kerül, ellenőrzés után sem
    expect((await c.get('/api/admin/foods?scope=ai&pending=1')).json().total).toBe(1);
    expect((await c.get('/api/admin/foods?scope=user')).json().total).toBe(0);
    const f = r1.food;
    const upd = await c.send('PUT', `/api/foods/${f.id}`, {
      ...f,
      verified: undefined,
      kcal: 90,
      source: 'own',
    });
    expect(upd.json().food).toMatchObject({ source: 'ai', verified: true, kcal: 90 });
    expect((await c.get('/api/admin/foods?scope=ai&pending=1')).json().total).toBe(0);
    expect((await c.get('/api/admin/foods?scope=ai')).json().total).toBe(1);
    expect((await c.get('/api/admin/foods?scope=user')).json().total).toBe(0);
  });

  it('AI-étel: nem darabos ételnél 100 g az alapadag, a darabszámnak tűnő adagot eldobjuk', async () => {
    const chicken = {
      isFood: true,
      name: 'Roston sült csirkemell',
      basis: 'g',
      kcal: 110,
      protein: 23,
      carbs: 0,
      sugar: 0,
      fat: 1.5,
      satFat: 0.4,
      fiber: 0,
      salt: 0.2,
      servingSize: 1,
      servingLabel: '1 db',
      preparation: 'roston sült',
      pieceGrams: null,
      pieceSmallGrams: null,
      pieceLargeGrams: null,
      confidence: 0.9,
    };
    const c = await setup(
      undefined,
      mockGroq([], () => chicken),
    );
    const r = (await c.send('POST', '/api/foods/generate', { name: 'csirkemell' })).json();
    expect(r.food).toMatchObject({
      name: 'Roston sült csirkemell',
      preparation: 'roston sült',
      servingSize: null,
      servingLabel: null,
      units: [],
    });
  });

  it('AI-adagbecslés: „2 szelet kenyér” → gramm; menthető egyedi egységként', async () => {
    const cap: Captured[] = [];
    const c = await setup(
      undefined,
      mockGroq(cap, () => ({
        quantity: 64,
        perUnit: 32,
        count: 2,
        unit: 'Szelet',
        confidence: 0.7,
        note: 'Átlagos fehér kenyér',
      })),
    );
    const r = await c.send('POST', '/api/ai/portion', {
      name: 'Fehér kenyér',
      basis: 'g',
      description: '2 szelet',
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().estimate).toMatchObject({ quantity: 64, perUnit: 32, count: 2, unit: 'szelet' });
    expect((cap[0]!.body!.response_format as { json_schema: { name: string } }).json_schema.name).toBe(
      'portion_estimate',
    );
    expect(JSON.stringify(cap[0]!.body)).toContain('2 szelet');

    const food = (
      await c.send('POST', '/api/foods', {
        name: 'Fehér kenyér',
        kcal: 260,
        protein: 8,
        carbs: 50,
        sugar: 3,
        fat: 3,
        satFat: 0.6,
        fiber: 2.7,
        salt: 1.2,
      })
    ).json().food;
    const u = await c.send('POST', `/api/foods/${food.id}/units`, { unit: 'szelet', grams: 32 });
    expect(u.statusCode, u.body).toBe(200);
    expect(u.json().food.units).toEqual([{ unit: 'szelet', label: null, grams: 32 }]);
    // naplózás az új egységgel
    const e = await c.send('POST', '/api/log', {
      id: crypto.randomUUID(),
      date: '2026-12-01',
      mealTypeId: null,
      foodId: food.id,
      amount: 2,
      unit: 'szelet',
    });
    expect(e.json().entry).toMatchObject({ grams: 64, kcal: 166.4 });
  });

  it('érvénytelen AI-válasz → érthető hiba', async () => {
    const c = await setup(
      undefined,
      mockGroq([], () => ({ foo: 1 })),
    );
    const r = await c.send('POST', '/api/ai/text', { text: 'két szelet kenyér vajjal' });
    expect(r.statusCode).toBe(502);
    expect(r.json().message).toMatch(/nem volt értelmezhető/);
  });

  it('érvénytelen kulcs (401) → magyar hibaüzenet', async () => {
    const c = await setup(
      undefined,
      mockGroq([], () => meal, 401),
    );
    const r = await c.send('POST', '/api/ai/text', { text: 'egy alma' });
    expect(r.statusCode).toBe(502);
    expect(r.json().message).toMatch(/API-kulcs érvénytelen/);
  });

  it('nincs kulcs → 503 (kézi rögzítés javasolt)', async () => {
    const c = await setup({});
    expect((await c.get('/api/health')).json().ai).toBe(false);
    const r = await c.send('POST', '/api/ai/text', { text: 'egy alma' });
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toBe('ai_unavailable');
  });

  it('napi limit; saját kulccsal nincs limit', async () => {
    const cap: Captured[] = [];
    const c = await setup(
      undefined,
      mockGroq(cap, () => meal),
    );
    await c.send('PUT', '/api/admin/ai', { aiDailyLimit: 1 });
    expect((await c.send('POST', '/api/ai/text', { text: 'egy alma' })).statusCode).toBe(200);
    const r = await c.send('POST', '/api/ai/text', { text: 'egy körte' });
    expect(r.statusCode).toBe(429);
    expect(r.json().message).toMatch(/napi AI-limit/);

    // 0 = korlátlan
    await c.send('PUT', '/api/admin/ai', { aiDailyLimit: 0 });
    expect((await c.send('POST', '/api/ai/text', { text: 'egy körte' })).statusCode).toBe(200);
    expect((await c.send('POST', '/api/ai/text', { text: 'egy szilva' })).statusCode).toBe(200);
    expect((await c.get('/api/ai/status')).json()).toMatchObject({ limit: 0, usedToday: 3 });
    await c.send('PUT', '/api/admin/ai', { aiDailyLimit: 1 });

    const k = await c.send('PUT', '/api/account/ai-key', { key: 'gsk_sajat_kulcs_abcdefghijklmnop' });
    expect(k.statusCode, k.body).toBe(200);
    expect(k.json().masked).toBe('gsk_…mnop');
    expect((await c.send('POST', '/api/ai/text', { text: 'egy körte' })).statusCode).toBe(200);
    expect(cap.at(-1)!.auth).toBe('Bearer gsk_sajat_kulcs_abcdefghijklmnop');
  });

  it('heti összefoglaló: csak összesített adatok mennek ki, gyorsítótárazva', async () => {
    const cap: Captured[] = [];
    const c = await setup(
      undefined,
      mockGroq(cap, () => ({ headline: 'Jó hét', highlights: ['a'], suggestions: ['b'] })),
    );
    const f = (
      await c.send('POST', '/api/foods', {
        name: 'Titkos ételnév',
        kcal: 100,
        protein: 5,
        carbs: 10,
        sugar: null,
        fat: 3,
        satFat: null,
        fiber: null,
        salt: null,
      })
    ).json().food;
    for (const d of ['2026-12-01', '2026-12-02'])
      await c.send('POST', '/api/log', {
        id: crypto.randomUUID(),
        date: d,
        mealTypeId: null,
        foodId: f.id,
        amount: 200,
        unit: 'g',
      });
    const r = await c.send('POST', '/api/ai/summary', { week: '2026-12-01' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().summary.headline).toBe('Jó hét');
    expect(JSON.stringify(cap[0]!.body)).not.toContain('Titkos');
    expect((await c.get('/api/ai/summary?week=2026-12-03')).json().summary.headline).toBe('Jó hét');
  });

  it('admin: kulcs beállítása titkosítva, maszkolva, teszt, felhasználás', async () => {
    const cap: Captured[] = [];
    const c = await setup(
      {},
      mockGroq(cap, () => meal),
    );
    const put = (await c.send('PUT', '/api/admin/ai', { key: 'gsk_admin_kulcs_0123456789abcdef' })).json();
    expect(put).toMatchObject({ configured: true, source: 'settings', masked: 'gsk_…cdef' });
    expect(JSON.stringify(put)).not.toContain('admin-kulcs');
    const t = (await c.send('POST', '/api/admin/ai/test', {})).json();
    expect(t.ok).toBe(true);
    await c.send('POST', '/api/ai/text', { text: 'egy alma' });
    const u = (await c.get('/api/admin/ai/usage')).json();
    expect(u.total.calls).toBe(2);
    expect(u.total.costUsd).toBeCloseTo((1500 * 0.33 + 300 * 0.71) / 1e6, 4);
    // az adatbázisban nincs nyers kulcs
    const raw = (
      (await app.db.execute(sql`select value from app_settings where key = 'aiKeyEnc'`)) as unknown as {
        rows: { value: string }[];
      }
    ).rows[0]!;
    expect(raw.value).toMatch(/^"v1\./);
  });

  it('nem admin nem érheti el az AI-beállításokat', async () => {
    const c = await setup();
    await c.send('PUT', '/api/admin/registration', { mode: 'open' });
    const b = new Client(app);
    await register(b, new VirtualAuthenticator(ORIGIN), 'bela');
    expect((await b.get('/api/admin/ai')).statusCode).toBe(403);
  });
});

describe('Groq-specifikumok', () => {
  it('a válaszból kiszedi a JSON-t (<think>, kódkerítés, körítő szöveg)', () => {
    expect(parseJsonLoose('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonLoose('<think>hmm {x}</think>\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(parseJsonLoose('Íme: {"a":3} kész')).toEqual({ a: 3 });
    expect(() => parseJsonLoose('semmi')).toThrow();
  });

  it('szöveges modell: gpt-oss reasoning_effort, a gondolkodás nem jön vissza', async () => {
    const cap: Captured[] = [];
    const c = await setup(
      undefined,
      mockGroq(cap, () => meal),
    );
    expect((await c.send('POST', '/api/ai/text', { text: 'egy alma' })).statusCode).toBe(200);
    const body = cap.at(-1)!.body!;
    expect(body.model).toBe('openai/gpt-oss-120b');
    expect(body).toMatchObject({ reasoning_effort: 'medium', include_reasoning: false });
    expect(typeof (body.messages as { content: unknown }[])[1]!.content).toBe('string');
  });

  it('ha a modell nem fogadja el a sémát, JSON-módban újrapróbálja', async () => {
    const cap: Captured[] = [];
    const f = (async (url: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
      cap.push({ url: String(url), body, auth: null });
      const rf = body.response_format as { type: string };
      if (rf.type === 'json_schema')
        return Response.json(
          { error: { message: 'response_format json_schema is not supported with this model' } },
          { status: 400 },
        );
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(meal) } }],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      });
    }) as typeof fetch;
    const c = await setup(undefined, f);
    const r = await c.send('POST', '/api/ai/text', { text: 'rántott csirke' });
    expect(r.statusCode, r.body).toBe(200);
    expect(cap).toHaveLength(2);
    expect((cap[1]!.body!.response_format as { type: string }).type).toBe('json_object');
    const sys = String((cap[1]!.body!.messages as { content: string }[])[0]!.content);
    expect(sys).toContain('JSON Schemának');
  });

  it('levágott válasz (finish_reason: length) → érthető hiba', async () => {
    const f = (async () =>
      Response.json({
        choices: [{ finish_reason: 'length', message: { content: '{"isFood": tr' } }],
        usage: { prompt_tokens: 10, completion_tokens: 8000 },
      })) as unknown as typeof fetch;
    const c = await setup(undefined, f);
    const r = await c.send('POST', '/api/ai/text', { text: 'egy alma' });
    expect(r.statusCode).toBe(502);
    expect(r.json().error).toBe('ai_invalid');
  });

  it('nem létező modell (404) → ai_model', async () => {
    const f = (async () =>
      Response.json(
        { error: { message: 'The model `x` does not exist', code: 'model_not_found' } },
        { status: 404 },
      )) as unknown as typeof fetch;
    const c = await setup(undefined, f);
    const r = await c.send('POST', '/api/ai/text', { text: 'egy alma' });
    expect(r.json().error).toBe('ai_model');
  });
});
