import { z } from 'zod';
import { and, eq, sql } from 'drizzle-orm';
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { BarcodeSchema, FoodInputSchema, FoodReportInputSchema, validGtin } from '@kaloria/shared';
import { favorites, foodReports, foodUnits, foods } from '../db/schema.js';
import { ExternalIdRe, FoodService, isExternalId } from '../foods/service.js';
import { OpenFoodFacts } from '../foods/off.js';
import { Usda } from '../foods/usda.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { UpstreamError } from '../lib/http.js';
import { parse } from '../lib/validate.js';

declare module 'fastify' {
  interface FastifyInstance {
    foods: FoodService;
  }
}

const IdParam = z.object({ id: z.string().uuid() });

export const foodsPlugin = fp(async (app: FastifyInstance) => {
  const service = new FoodService({
    db: app.db,
    off:
      app.overrides.off ??
      new OpenFoodFacts(
        app.config.OFF_USER_AGENT,
        app.config.EXTERNAL_LOOKUPS === 'false'
          ? async () => {
              throw new UpstreamError('külső keresés kikapcsolva');
            }
          : undefined,
      ),
    usda: app.overrides.usda ?? new Usda(() => app.config.USDA_API_KEY),
    log: app.log,
  });
  app.decorate('foods', service);
});

const isAdmin = (req: FastifyRequest) => req.user!.role === 'admin' && !req.user!.recovery;

export async function foodRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireUser };

  app.get(
    '/api/foods/search',
    { ...pre, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req) => {
      const { q, external, verified } = parse(
        z.object({
          q: z.string().trim().min(1).max(100),
          external: z.enum(['0', '1']).optional(),
          verified: z.enum(['0', '1']).optional(),
        }),
        req.query,
      );
      return app.foods.search(q, req.user!.id, { external: external !== '0', verified: verified === '1' });
    },
  );

  app.get('/api/foods/barcode/:code', pre, async (req) => {
    const { code } = parse(z.object({ code: BarcodeSchema }), req.params);
    if (!validGtin(code)) throw badRequest('A vonalkód ellenőrzőjegye hibás – próbáld újra beolvasni.');
    const r = await app.foods.byBarcode(code, req.user!.id);
    if (!r.food) {
      return {
        food: null,
        message: r.error ? `Külső adatbázis nem elérhető: ${r.error}` : 'Nincs találat erre a vonalkódra.',
      };
    }
    return { food: r.food };
  });

  app.get('/api/foods/:id', pre, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid().or(z.string().regex(ExternalIdRe)) }), req.params);
    // külső (OFF/USDA) találat: nincs az adatbázisban, a keresés gyorsítótárából jön
    if (isExternalId(id)) {
      const ext = await app.foods.getExternal(id);
      if (!ext) throw notFound('A külső találat lejárt – keresd meg újra.');
      return { food: ext };
    }
    const f = await app.foods.get(id, req.user!.id, isAdmin(req));
    if (!f) throw notFound('Nincs ilyen élelmiszer.');
    return { food: f };
  });

  app.post('/api/foods', pre, async (req) => {
    const input = parse(FoodInputSchema, req.body);
    // duplikáció: azonos név+márka (kis-/nagybetű, ékezet nélkül) vagy vonalkód → 409, kivéve ha a felhasználó
    // a figyelmeztetés után mégis kéri (?duplikat=1)
    const q = req.query as { duplikat?: string };
    if (q.duplikat !== '1') await app.foods.assertNoDuplicate(input, req.user!.id);
    return { food: await app.foods.create(input, req.user!.id) };
  });

  app.put('/api/foods/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const input = parse(FoodInputSchema, req.body);
    const f = await app.foods.update(id, input, req.user!.id, isAdmin(req));
    if (!f) throw notFound('Nincs ilyen saját élelmiszer.');
    return { food: f };
  });

  app.delete('/api/foods/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    if (!(await app.foods.delete(id, req.user!.id, isAdmin(req))))
      throw notFound('Nincs ilyen saját élelmiszer.');
    return { ok: true };
  });

  // ------------------------------------------------------------ kedvencek
  app.put('/api/foods/:id/favorite', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const body = parse(
      z.object({ defaultAmount: z.number().positive().nullish(), defaultUnit: z.string().max(20).nullish() }),
      req.body ?? {},
    );
    if (!(await app.foods.get(id, req.user!.id))) throw notFound('Nincs ilyen élelmiszer.');
    await app.db
      .insert(favorites)
      .values({
        userId: req.user!.id,
        foodId: id,
        defaultAmount: body.defaultAmount ?? null,
        defaultUnit: body.defaultUnit,
      })
      .onConflictDoUpdate({
        target: [favorites.userId, favorites.foodId],
        set: { defaultAmount: body.defaultAmount ?? null, defaultUnit: body.defaultUnit ?? null },
      });
    return { favorite: true };
  });

  app.delete('/api/foods/:id/favorite', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    await app.db.delete(favorites).where(and(eq(favorites.userId, req.user!.id), eq(favorites.foodId, id)));
    return { favorite: false };
  });

  // ------------------------------------------------------------ adag mint egyedi egység (pl. 1 szelet = 32 g)
  app.post('/api/foods/:id/units', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const body = parse(
      z.object({
        unit: z.string().trim().min(1).max(20),
        label: z.string().trim().max(40).nullish(),
        grams: z.number().positive().max(10_000),
      }),
      req.body,
    );
    const row = (await app.db.select().from(foods).where(eq(foods.id, id)))[0];
    const visible = row && (row.shared || row.ownerId === req.user!.id);
    if (!row || !visible) throw notFound('Nincs ilyen élelmiszer.');
    if (row.source === 'recipe') throw badRequest('Receptnél nem adható meg egyedi egység.');
    const unit = unitId(body.unit);
    const existing = (
      await app.db
        .select()
        .from(foodUnits)
        .where(and(eq(foodUnits.foodId, id), eq(foodUnits.unit, unit)))
    )[0];
    // a közös tételnél meglévő egységet csak a tulajdonos / admin írhat felül
    if (existing && row.ownerId !== req.user!.id && !isAdmin(req))
      throw conflict(`Ennél az ételnél már van „${unit}” egység (${existing.grams} ${row.basis}).`);
    await app.db
      .insert(foodUnits)
      .values({ foodId: id, unit, label: body.label ?? null, grams: body.grams })
      .onConflictDoUpdate({
        target: [foodUnits.foodId, foodUnits.unit],
        set: { grams: body.grams, label: body.label ?? null },
      });
    await app.db
      .update(foods)
      .set({ updatedAt: sql`now()` })
      .where(eq(foods.id, id));
    return { food: await app.foods.get(id, req.user!.id, isAdmin(req)) };
  });

  // ------------------------------------------------------------ hibás adat jelzése
  app.post(
    '/api/foods/:id/report',
    { ...pre, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const { id } = parse(IdParam, req.params);
      const { message } = parse(FoodReportInputSchema, req.body);
      if (!(await app.foods.get(id, req.user!.id))) throw notFound('Nincs ilyen élelmiszer.');
      await app.db.insert(foodReports).values({ foodId: id, userId: req.user!.id, message });
      req.log.info({ foodId: id }, 'étel hibajelzés');
      return { ok: true };
    },
  );
}

/** Az AI / felhasználó által megadott egységnév → a beépített azonosító, ha van ilyen. */
const UNIT_ALIASES: Record<string, string> = {
  darab: 'db',
  'db.': 'db',
  marék: 'marek',
  marek: 'marek',
  szelet: 'szelet',
  csomag: 'csomag',
  adag: 'adag',
};
export function unitId(name: string): string {
  const n = name.trim().toLowerCase();
  return UNIT_ALIASES[n] ?? n;
}
