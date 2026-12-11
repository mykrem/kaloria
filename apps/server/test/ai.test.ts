import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MealAnalysisSchema } from '@kaloria/shared';
import { makeApp } from './helpers.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';
import { strictJsonSchema } from '../src/ai/grok.js';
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

function mockXai(
  captured: Captured[],
  reply: (body: Record<string, unknown>) => unknown,
  status = 200,
): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    captured.push({ url: String(url), body, auth: new Headers(init?.headers).get('authorization') });
    if (String(url).endsWith('/models'))
      return Response.json({ data: [{ id: 'grok-4.7' }] }, { status: status === 200 ? 200 : status });
    if (status !== 200) return Response.json({ error: { message: 'bad' } }, { status });
    return Response.json({
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(reply(body!)) }] }],
      usage: { input_tokens: 1500, output_tokens: 300, input_tokens_details: { cached_tokens: 0 } },
    });
  }) as typeof fetch;
}

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function setup(
  env: Record<string, string> = { XAI_API_KEY: 'xai-env-kulcs-1234567890abcdef' },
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
  it('fotóelemzés: Responses API kérés, validálás, plauzibilitás, naplózott költség', async () => {
    const cap: Captured[] = [];
    const c = await setup(
      undefined,
      mockXai(cap, () => meal),
    );
    const r = await c.send('POST', '/api/ai/photo', {
      image: jpegWithExif().toString('base64'),
      note: 'fél adag',
    });
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j.analysis.items).toHaveLength(2);
    expect(j.analysis.items[1].confidence).toBeLessThanOrEqual(0.4);
    expect(j.analysis.warnings.join(' ')).toMatch(/Hasábburgonya/);
    expect(j.totals.kcal).toBe(1330);
    expect(j.imageId).toBeNull(); // alapértelmezés: nem tároljuk

    const req = cap[0]!;
    expect(req.url).toBe('https://api.x.ai/v1/responses');
    expect(req.auth).toBe('Bearer xai-env-kulcs-1234567890abcdef');
    expect(req.body!.model).toBe('grok-4.7');
    expect(req.body!.store).toBe(false);
    const input = req.body!.input as { content: { type: string; image_url?: string }[] }[];
    const img = input[1]!.content.find((x) => x.type === 'input_image')!;
    expect(img.image_url).toMatch(/^data:image\/jpeg;base64,/);
    expect(Buffer.from(img.image_url!.split(',')[1]!, 'base64').includes(Buffer.from('GPS'))).toBe(false);
    expect((req.body!.text as { format: { type: string } }).format.type).toBe('json_schema');

    const st = (await c.get('/api/ai/status')).json();
    expect(st).toMatchObject({ configured: true, usedToday: 1, ownKey: false });
    // a kulcs soha nem kerül a kliensre
    expect(JSON.stringify(st)).not.toContain('xai-env');
  });

  it('érvénytelen AI-válasz → érthető hiba', async () => {
    const c = await setup(
      undefined,
      mockXai([], () => ({ foo: 1 })),
    );
    const r = await c.send('POST', '/api/ai/text', { text: 'két szelet kenyér vajjal' });
    expect(r.statusCode).toBe(502);
    expect(r.json().message).toMatch(/nem volt értelmezhető/);
  });

  it('érvénytelen kulcs (401) → magyar hibaüzenet', async () => {
    const c = await setup(
      undefined,
      mockXai([], () => meal, 401),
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
      mockXai(cap, () => meal),
    );
    await c.send('PUT', '/api/admin/ai', { aiDailyLimit: 1 });
    expect((await c.send('POST', '/api/ai/text', { text: 'egy alma' })).statusCode).toBe(200);
    const r = await c.send('POST', '/api/ai/text', { text: 'egy körte' });
    expect(r.statusCode).toBe(429);
    expect(r.json().message).toMatch(/napi AI-limit/);

    const k = await c.send('PUT', '/api/account/ai-key', { key: 'xai-sajat-kulcs-abcdefghijklmnop' });
    expect(k.statusCode, k.body).toBe(200);
    expect(k.json().masked).toBe('xai-…mnop');
    expect((await c.send('POST', '/api/ai/text', { text: 'egy körte' })).statusCode).toBe(200);
    expect(cap.at(-1)!.auth).toBe('Bearer xai-sajat-kulcs-abcdefghijklmnop');
  });

  it('heti összefoglaló: csak összesített adatok mennek ki, gyorsítótárazva', async () => {
    const cap: Captured[] = [];
    const c = await setup(
      undefined,
      mockXai(cap, () => ({ headline: 'Jó hét', highlights: ['a'], suggestions: ['b'] })),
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
      mockXai(cap, () => meal),
    );
    const put = (await c.send('PUT', '/api/admin/ai', { key: 'xai-admin-kulcs-0123456789abcdef' })).json();
    expect(put).toMatchObject({ configured: true, source: 'settings', masked: 'xai-…cdef' });
    expect(JSON.stringify(put)).not.toContain('admin-kulcs');
    const t = (await c.send('POST', '/api/admin/ai/test', {})).json();
    expect(t.ok).toBe(true);
    await c.send('POST', '/api/ai/text', { text: 'egy alma' });
    const u = (await c.get('/api/admin/ai/usage')).json();
    expect(u.total.calls).toBe(2);
    expect(u.total.costUsd).toBeCloseTo((1500 * 2 + 300 * 6) / 1e6, 6);
    // az adatbázisban nincs nyers kulcs
    const raw = app.db.$client.prepare("select value from app_settings where key='xaiKeyEnc'").get() as {
      value: string;
    };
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
