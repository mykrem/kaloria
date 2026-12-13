import { and, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import type { FoodDto, FoodImportItem, FoodInput, SearchResult, FoodSource } from '@kaloria/shared';
import type { Db } from '../db/index.js';
import {
  favorites,
  foodReports,
  foods,
  foodUnits,
  logEntries,
  mealTemplateItems,
  recipeItems,
} from '../db/schema.js';
import type { OpenFoodFacts } from './off.js';
import type { Usda } from './usda.js';
import type { ExternalFood } from './types.js';
import { LruCache } from '../lib/http.js';
import { HttpError } from '../lib/errors.js';

type FoodRow = typeof foods.$inferSelect;

export class MergeError extends Error {}

/** Keresési normalizálás: kisbetű, ékezetek nélkül ("Tejföl" → "tejfol"). */
export function normalizeName(s: string): string {
  return s
    .toLocaleLowerCase('hu')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SOURCE_CONFIDENCE: Record<FoodSource, number> = {
  own: 0.8,
  label: 0.85,
  off: 0.7,
  usda: 0.9,
  ai: 0.5,
  recipe: 0.85,
};

export interface FoodServiceDeps {
  db: Db;
  off: OpenFoodFacts;
  usda: Usda;
  /** magyar → angol fordítás az USDA kereséshez (AI); null, ha nem elérhető */
  translate?: (q: string) => Promise<string | null>;
  log?: { warn: (o: object, msg: string) => void };
}

/** Külső (OFF/USDA) találat azonosítója – ezek nem kerülnek az adatbázisba, csak memóriában élnek. */
export const EXT_PREFIX = 'ext-';
export const isExternalId = (id: string) => id.startsWith(EXT_PREFIX);
export const ExternalIdRe = /^ext-(off|usda)-[A-Za-z0-9._-]{1,40}$/;
const extId = (f: ExternalFood) => `${EXT_PREFIX}${f.source}-${f.externalId.replace(/[^A-Za-z0-9._-]/g, '')}`;

export class FoodService {
  /** a keresés/vonalkód külső találatai: ellenőrzés vagy naplózás előtt innen töltjük vissza */
  private ext = new LruCache<ExternalFood>(3000, 24 * 3600_000);

  constructor(private d: FoodServiceDeps) {}

  /** Külső találat FoodDto-ként (nem mentjük; ellenőrzés után kerül be saját tételként). */
  externalDto(f: ExternalFood): FoodDto {
    const id = extId(f);
    this.ext.set(id, f);
    return {
      id,
      name: f.name,
      brand: f.brand,
      barcode: f.barcode,
      source: f.source,
      confidence: f.confidence,
      basis: f.basis,
      kcal: f.kcal,
      protein: f.protein,
      carbs: f.carbs,
      sugar: f.sugar,
      fat: f.fat,
      satFat: f.satFat,
      fiber: f.fiber,
      salt: f.salt,
      servingSize: f.servingSize,
      servingLabel: f.servingLabel,
      density: null,
      ingredients: f.ingredients,
      allergens: f.allergens,
      preparation: null,
      imageUrl: f.imageUrl,
      units: [],
      mine: false,
      shared: true,
      verified: false,
      favorite: false,
    };
  }

  /** Külső találat visszatöltése azonosító alapján (gyorsítótár, OFF-nál szükség esetén újralekérés). */
  async getExternal(id: string): Promise<FoodDto | null> {
    const hit = this.ext.get(id);
    if (hit) return this.externalDto(hit);
    const m = /^ext-off-(\d{8,14})$/.exec(id);
    if (!m) return null;
    const f = await this.d.off.byBarcode(m[1]!).catch(() => null);
    return f ? this.externalDto(f) : null;
  }

  setTranslator(fn: FoodServiceDeps['translate']) {
    this.d.translate = fn;
  }

  private visible(userId: string) {
    return or(isNull(foods.ownerId), eq(foods.ownerId, userId), eq(foods.shared, true));
  }

  async toDto(rows: FoodRow[], userId: string): Promise<FoodDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const units = await this.d.db.select().from(foodUnits).where(inArray(foodUnits.foodId, ids));
    const favs = new Set(
      (
        await this.d.db
          .select({ id: favorites.foodId })
          .from(favorites)
          .where(and(eq(favorites.userId, userId), inArray(favorites.foodId, ids)))
      ).map((f) => f.id),
    );
    const usual = await this.usualPortions(ids, userId);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      brand: r.brand,
      barcode: r.barcode,
      source: r.source,
      confidence: r.confidence,
      basis: r.basis,
      kcal: r.kcal,
      protein: r.protein,
      carbs: r.carbs,
      sugar: r.sugar,
      fat: r.fat,
      satFat: r.satFat,
      fiber: r.fiber,
      salt: r.salt,
      servingSize: r.servingSize,
      servingLabel: r.servingLabel,
      density: r.density,
      ingredients: r.ingredients,
      allergens: r.allergens,
      preparation: r.preparation,
      imageUrl: r.imageUrl,
      units: units
        .filter((u) => u.foodId === r.id)
        .map((u) => ({ unit: u.unit, label: u.label, grams: u.grams })),
      mine: r.ownerId === userId,
      shared: r.shared,
      verified: r.verified,
      favorite: favs.has(r.id),
      usual: usual.get(r.id) ?? null,
    }));
  }

  /** A felhasználó megszokott adagja ételenként: a leggyakoribb mennyiség+egység (egyenlőségnél a legutóbbi). */
  async usualPortions(ids: string[], userId: string) {
    const out = new Map<string, { amount: number; unit: string }>();
    const local = ids.filter((id) => !isExternalId(id));
    if (local.length === 0) return out;
    const rows = await this.d.db
      .select({
        foodId: logEntries.foodId,
        amount: logEntries.amount,
        unit: logEntries.unit,
        uses: sql<number>`count(*)`.mapWith(Number),
        last: sql<number>`extract(epoch from max(${logEntries.createdAt}))`.mapWith(Number),
      })
      .from(logEntries)
      .where(
        and(eq(logEntries.userId, userId), inArray(logEntries.foodId, local), isNull(logEntries.deletedAt)),
      )
      .groupBy(logEntries.foodId, logEntries.amount, logEntries.unit);
    const best = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const b = best.get(r.foodId!);
      if (!b || r.uses > b.uses || (r.uses === b.uses && r.last > b.last)) best.set(r.foodId!, r);
    }
    for (const [id, r] of best) out.set(id, { amount: r.amount, unit: r.unit });
    return out;
  }

  async get(id: string, userId: string, admin = false): Promise<FoodDto | null> {
    const row = (
      await this.d.db
        .select()
        .from(foods)
        .where(admin ? eq(foods.id, id) : and(eq(foods.id, id), this.visible(userId)))
    )[0];
    return row ? (await this.toDto([row], userId))[0]! : null;
  }

  async getRow(id: string) {
    return (await this.d.db.select().from(foods).where(eq(foods.id, id)))[0];
  }

  /** Helyi keresés: saját és közösségi tételek + gyorsítótárazott külső találatok. */
  async searchLocal(q: string, userId: string, limit = 30, verifiedOnly = false): Promise<FoodRow[]> {
    // vonalkód beírva / beolvasva a keresőmezőbe
    if (/^\d{8,14}$/.test(q.trim()))
      return await this.d.db
        .select()
        .from(foods)
        .where(
          and(
            this.visible(userId),
            eq(foods.barcode, q.trim()),
            verifiedOnly ? eq(foods.verified, true) : undefined,
          ),
        )
        .orderBy(desc(foods.verified), desc(foods.updatedAt))
        .limit(limit);
    const norm = normalizeName(q);
    if (!norm) return [];
    // a nameNorm a nevet és a márkát is tartalmazza; % és _ nem lehet a mintában
    const words = norm
      .replace(/[%_\\]/g, '')
      .split(' ')
      .filter(Boolean)
      .slice(0, 5);
    if (words.length === 0) return [];
    const conds = words.map((w) => like(foods.nameNorm, `%${w}%`));
    const prefix = `${words.join(' ')}%`;
    return await this.d.db
      .select()
      .from(foods)
      .where(and(this.visible(userId), ...conds, verifiedOnly ? eq(foods.verified, true) : undefined))
      .orderBy(
        // előre: a saját, az ellenőrzött, a név elején egyező, a saját forrású, a megbízhatóbb, a rövidebb nevű
        desc(sql`${foods.ownerId} = ${userId}`),
        desc(foods.verified),
        desc(sql`${foods.nameNorm} like ${prefix}`),
        desc(sql`${foods.source} in ('own','label','recipe')`),
        desc(foods.confidence),
        sql`length(${foods.name})`,
      )
      .limit(limit);
  }

  /**
   * Rétegzett keresés: 1. helyi (felhasználói, ellenőrzött és AI-tételek), 2. Open Food Facts, 3. USDA
   * (angol fordítással). A külső találatok NEM kerülnek az adatbázisba; ami helyben már megvan (azonos
   * vonalkód vagy név), az kimarad. A külső források hibája nem akasztja meg a keresést.
   */
  async search(
    q: string,
    userId: string,
    opts: { external?: boolean; verified?: boolean } = {},
  ): Promise<SearchResult> {
    const sources: SearchResult['sources'] = [];
    const verifiedOnly = Boolean(opts.verified);
    const local = await this.searchLocal(q, userId, 30, verifiedOnly);
    const items = await this.toDto(local, userId);
    sources.push({ source: 'own', count: local.length });
    const codes = new Set(local.map((r) => r.barcode).filter(Boolean));
    const names = new Set(local.map((r) => normalizeName(r.name)));
    const add = (list: ExternalFood[], source: 'off' | 'usda') => {
      let added = 0;
      for (const f of list) {
        if ((f.barcode && codes.has(f.barcode)) || names.has(normalizeName(f.name))) continue;
        if (f.barcode) codes.add(f.barcode);
        names.add(normalizeName(f.name));
        items.push(this.externalDto(f));
        added++;
      }
      sources.push({ source, count: added });
    };

    // „Ellenőrzött tápértékek”: csak a felhasználói tételek, külső forrás nélkül
    const wantExternal = !verifiedOnly && opts.external !== false && normalizeName(q).length >= 3;
    if (wantExternal && local.length < 8) {
      try {
        add(await this.d.off.search(q, 20), 'off');
      } catch (e) {
        this.d.log?.warn({ err: e }, 'OFF keresés sikertelen');
        sources.push({ source: 'off', count: 0, error: (e as Error).message });
      }
    }
    if (wantExternal && this.d.usda.configured && items.length < 10) {
      try {
        const en = isLikelyEnglish(q) ? q : ((await this.d.translate?.(q)) ?? null);
        if (en) add(await this.d.usda.search(en), 'usda');
      } catch (e) {
        this.d.log?.warn({ err: e }, 'USDA keresés sikertelen');
        sources.push({ source: 'usda', count: 0, error: (e as Error).message });
      }
    }
    return { items: items.slice(0, 50), sources };
  }

  /** Vonalkód: először a helyi adatbázis (ellenőrzött előnyben); csak ha ott nincs, az Open Food Facts. */
  async byBarcode(code: string, userId: string): Promise<{ food: FoodDto | null; error?: string }> {
    const local = (
      await this.d.db
        .select()
        .from(foods)
        .where(and(eq(foods.barcode, code), this.visible(userId)))
        .orderBy(
          desc(foods.verified),
          desc(sql`${foods.ownerId} = ${userId}`),
          desc(sql`${foods.source} in ('label','own')`),
          desc(foods.updatedAt),
        )
        .limit(1)
    )[0];
    if (local) return { food: (await this.toDto([local], userId))[0]! };
    try {
      const ext = await this.d.off.byBarcode(code);
      return { food: ext ? this.externalDto(ext) : null };
    } catch (e) {
      this.d.log?.warn({ err: e }, 'OFF vonalkód-lekérés sikertelen');
      return { food: null, error: (e as Error).message };
    }
  }

  /**
   * Létező étel azonos névvel+márkával (kis-/nagybetű- és ékezetfüggetlenül: „alma” = „Alma” = „ALMA”)
   * vagy azonos vonalkóddal. A receptek saját sora nem számít.
   */
  async findDuplicate(
    input: Pick<FoodInput, 'name' | 'brand' | 'barcode'>,
    exceptId?: string,
  ): Promise<{ row: FoodRow; reason: 'name' | 'barcode' } | null> {
    const norm = normalizeName(`${input.name} ${input.brand ?? ''}`);
    const conds = [eq(foods.nameNorm, norm)];
    if (input.barcode) conds.push(eq(foods.barcode, input.barcode));
    const rows = await this.d.db
      .select()
      .from(foods)
      .where(
        and(
          or(...conds),
          sql`${foods.source} <> 'recipe'`,
          exceptId ? sql`${foods.id} <> ${exceptId}` : undefined,
        ),
      )
      .orderBy(desc(foods.verified), desc(foods.updatedAt))
      .limit(5);
    const byCode = input.barcode ? rows.find((r) => r.barcode === input.barcode) : undefined;
    if (byCode) return { row: byCode, reason: 'barcode' };
    const byName = rows.find((r) => r.nameNorm === norm);
    return byName ? { row: byName, reason: 'name' } : null;
  }

  /** 409 `duplicate`, ha már van ilyen étel (a kliens felajánlja a meglévőt, vagy kérésre mégis létrehozza). */
  async assertNoDuplicate(input: FoodInput, userId: string, exceptId?: string) {
    const dup = await this.findDuplicate(input, exceptId);
    if (!dup) return;
    const food = (await this.toDto([dup.row], userId))[0]!;
    throw new HttpError(
      409,
      'duplicate',
      dup.reason === 'barcode'
        ? `Ezzel a vonalkóddal már van étel: ${food.name}.`
        : `Már van ilyen étel: ${food.name}${food.brand ? ` (${food.brand})` : ''}.`,
      { food, reason: dup.reason },
    );
  }

  async create(input: FoodInput, userId: string): Promise<FoodDto> {
    const row = await this.d.db.transaction(async (tx) => {
      const r = (
        await tx
          .insert(foods)
          .values({
            ownerId: userId,
            name: input.name,
            nameNorm: normalizeName(`${input.name} ${input.brand ?? ''}`),
            brand: input.brand ?? null,
            barcode: input.barcode ?? null,
            source: input.source,
            confidence: input.confidence ?? SOURCE_CONFIDENCE[input.source],
            basis: input.basis,
            kcal: input.kcal,
            protein: input.protein,
            carbs: input.carbs,
            sugar: input.sugar,
            fat: input.fat,
            satFat: input.satFat,
            fiber: input.fiber,
            salt: input.salt,
            servingSize: input.servingSize ?? null,
            servingLabel: input.servingLabel ?? null,
            density: input.density ?? null,
            ingredients: input.ingredients ?? null,
            allergens: input.allergens ?? null,
            preparation: input.preparation ?? null,
            // minden tétel közös: a szerver minden felhasználója megtalálja
            shared: true,
            // amit a felhasználó maga visz fel vagy ellenőriz, az ellenőrzött; az AI-becslés nem
            verified: input.verified ?? input.source !== 'ai',
          })
          .returning()
      )[0]!;
      if (input.units.length)
        await tx
          .insert(foodUnits)
          .values(
            input.units.map((u) => ({ foodId: r.id, unit: u.unit, label: u.label ?? null, grams: u.grams })),
          );
      return r;
    });
    return (await this.toDto([row], userId))[0]!;
  }

  /** Módosítás: a saját tétel, adminnál bármely tétel (a tulajdonos és a forrás marad). */
  async update(id: string, input: FoodInput, userId: string, admin = false): Promise<FoodDto | null> {
    const row = await this.d.db.transaction(async (tx) => {
      const r = (
        await tx
          .update(foods)
          .set({
            name: input.name,
            nameNorm: normalizeName(`${input.name} ${input.brand ?? ''}`),
            brand: input.brand ?? null,
            barcode: input.barcode ?? null,
            basis: input.basis,
            kcal: input.kcal,
            protein: input.protein,
            carbs: input.carbs,
            sugar: input.sugar,
            fat: input.fat,
            satFat: input.satFat,
            fiber: input.fiber,
            salt: input.salt,
            servingSize: input.servingSize ?? null,
            servingLabel: input.servingLabel ?? null,
            density: input.density ?? null,
            ingredients: input.ingredients ?? null,
            allergens: input.allergens ?? null,
            preparation: input.preparation ?? null,
            shared: true,
            // szerkesztés = ellenőrzés (pl. admin egy külső tételt javít)
            verified: input.verified ?? input.source !== 'ai',
            updatedAt: new Date(),
          })
          .where(admin ? eq(foods.id, id) : and(eq(foods.id, id), eq(foods.ownerId, userId)))
          .returning()
      )[0];
      if (!r) return null;
      await tx.delete(foodUnits).where(eq(foodUnits.foodId, id));
      if (input.units.length)
        await tx
          .insert(foodUnits)
          .values(
            input.units.map((u) => ({ foodId: id, unit: u.unit, label: u.label ?? null, grams: u.grams })),
          );
      return r;
    });
    return row ? (await this.toDto([row], userId))[0]! : null;
  }

  /**
   * Összevonás (admin): a források naplóbejegyzései, receptösszetevői, kedvencei és egyedi
   * mértékegységei a célra kerülnek, a hiányzó vonalkódot átveszi, majd a források törlődnek.
   */
  async merge(targetId: string, sourceIds: string[]): Promise<{ merged: number; entries: number }> {
    const ids = [...new Set(sourceIds)].filter((x) => x !== targetId);
    return await this.d.db.transaction(async (tx) => {
      const all = await tx
        .select()
        .from(foods)
        .where(inArray(foods.id, [targetId, ...ids]));
      const target = all.find((f) => f.id === targetId);
      if (!target || all.length !== ids.length + 1) throw new MergeError('Nincs ilyen élelmiszer.');
      if (all.some((f) => f.source === 'recipe'))
        throw new MergeError('Recepthez tartozó tétel nem vonható össze.');
      const entries = (
        await tx
          .update(logEntries)
          .set({ foodId: targetId })
          .where(inArray(logEntries.foodId, ids))
          .returning({ id: logEntries.id })
      ).length;
      await tx.update(recipeItems).set({ foodId: targetId }).where(inArray(recipeItems.foodId, ids));
      await tx
        .update(mealTemplateItems)
        .set({ foodId: targetId })
        .where(inArray(mealTemplateItems.foodId, ids));
      await tx.update(foodReports).set({ foodId: targetId }).where(inArray(foodReports.foodId, ids));
      const favs = await tx.select().from(favorites).where(inArray(favorites.foodId, ids));
      for (const f of favs)
        await tx
          .insert(favorites)
          .values({ ...f, foodId: targetId })
          .onConflictDoNothing();
      const have = new Set(
        (await tx.select({ unit: foodUnits.unit }).from(foodUnits).where(eq(foodUnits.foodId, targetId))).map(
          (u) => u.unit,
        ),
      );
      for (const u of await tx.select().from(foodUnits).where(inArray(foodUnits.foodId, ids))) {
        if (have.has(u.unit)) continue;
        have.add(u.unit);
        await tx.insert(foodUnits).values({ foodId: targetId, unit: u.unit, label: u.label, grams: u.grams });
      }
      const barcode = target.barcode ?? all.find((f) => f.barcode)?.barcode ?? null;
      await tx.delete(foods).where(inArray(foods.id, ids));
      if (barcode !== target.barcode)
        await tx.update(foods).set({ barcode, updatedAt: new Date() }).where(eq(foods.id, targetId));
      return { merged: ids.length, entries };
    });
  }

  /**
   * Név szerinti pontos egyezés a helyi adatbázisban (ékezet- és kisbetű-független): az ellenőrzött tétel
   * előnyben, aztán az AI-étel, aztán a többi. A szöveges rögzítés és az AI-generálás ezt nézi meg először.
   */
  /**
   * Egy étel meglévő változatai: azok a (nem recept) tételek, amelyek nevében a keresett név minden szava
   * benne van (pl. „csirkemell” → Csirkemell, Roston sült csirkemell, Rántott csirkemell).
   */
  async variants(name: string, userId: string, limit = 12): Promise<FoodRow[]> {
    const words = normalizeName(name)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 3);
    if (words.length === 0) return [];
    const cands = await this.searchLocal(name, userId, 60);
    return cands
      .filter((r) => r.source !== 'recipe')
      .filter((r) => {
        const n = normalizeName(`${r.name} ${r.brand ?? ''}`);
        return words.every((w) => n.includes(w));
      })
      .slice(0, limit);
  }

  async findByName(name: string, userId: string): Promise<FoodRow | null> {
    const norm = normalizeName(name);
    if (!norm) return null;
    const cands = await this.searchLocal(name, userId, 30);
    return (
      cands
        .filter((r) => normalizeName(r.name) === norm && r.source !== 'recipe')
        .sort(
          (a, b) =>
            Number(b.verified) - Number(a.verified) ||
            Number(b.source === 'ai') - Number(a.source === 'ai') ||
            Number(b.ownerId === userId) - Number(a.ownerId === userId),
        )[0] ?? null
    );
  }

  /** AI által generált, közös (nem ellenőrzött) étel mentése, hogy legközelebb kereshető legyen. */
  async createAi(
    f: Omit<FoodInput, 'source' | 'shared' | 'verified' | 'units'> & {
      units?: FoodInput['units'];
      confidence: number;
    },
    userId: string,
  ): Promise<FoodRow> {
    const dto = await this.create(
      { ...f, units: f.units ?? [], source: 'ai', shared: true, verified: false } as FoodInput,
      userId,
    );
    return (await this.getRow(dto.id))!;
  }

  /** Admin-export: a tételek importálható formában (egyedi mértékegységekkel). */
  async exportItems(ids: string[]): Promise<(FoodImportItem & { id: string })[]> {
    const out: (FoodImportItem & { id: string })[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      const rows = await this.d.db.select().from(foods).where(inArray(foods.id, part));
      const units = await this.d.db.select().from(foodUnits).where(inArray(foodUnits.foodId, part));
      for (const r of rows) {
        if (r.source === 'recipe') continue; // a recept a receptekkel együtt értelmes
        out.push({
          id: r.id,
          name: r.name,
          brand: r.brand,
          barcode: r.barcode,
          source: r.source,
          verified: r.verified,
          shared: r.shared,
          basis: r.basis,
          kcal: r.kcal,
          protein: r.protein,
          carbs: r.carbs,
          sugar: r.sugar,
          fat: r.fat,
          satFat: r.satFat,
          fiber: r.fiber,
          salt: r.salt,
          servingSize: r.servingSize,
          servingLabel: r.servingLabel,
          density: r.density,
          ingredients: r.ingredients,
          allergens: r.allergens,
          preparation: r.preparation,
          confidence: r.confidence,
          units: units
            .filter((u) => u.foodId === r.id)
            .map((u) => ({ unit: u.unit, label: u.label, grams: u.grams })),
        });
      }
    }
    return out;
  }

  /**
   * Admin-import egy tétele: létező azonosítónál módosítás (a tulajdonos marad), egyébként új tétel
   * az admin nevén. A forrás és az ellenőrzött jelző a fájlból jön.
   */
  async importItem(item: FoodImportItem, adminId: string): Promise<'created' | 'updated'> {
    const { id, source, ...rest } = item;
    const input = { ...rest, source: source === 'off' || source === 'usda' ? 'own' : source } as FoodInput;
    const exists = id ? await this.getRow(id) : undefined;
    if (exists && exists.source === 'recipe')
      throw new MergeError('Recepthez tartozó tétel nem írható felül.');
    if (!exists) await this.assertNoDuplicate(input, adminId);
    const dto = exists
      ? await this.update(exists.id, input, adminId, true)
      : await this.create(input, adminId);
    await this.d.db
      .update(foods)
      .set({
        source,
        verified: item.verified ?? (source !== 'ai' && source !== 'off' && source !== 'usda'),
        ...(item.confidence !== undefined ? { confidence: item.confidence } : {}),
      })
      .where(eq(foods.id, dto!.id));
    return exists ? 'updated' : 'created';
  }

  /** Admin: tömeges törlés; a receptben használt tétel kimarad (a napló pillanatképe megmarad). */
  async bulkDelete(ids: string[]): Promise<{ deleted: number; skipped: { id: string; name: string }[] }> {
    let deleted = 0;
    const skipped: { id: string; name: string }[] = [];
    const used = new Set(
      (
        await this.d.db
          .select({ id: recipeItems.foodId })
          .from(recipeItems)
          .where(inArray(recipeItems.foodId, ids))
      ).map((r) => r.id),
    );
    const rows = await this.d.db
      .select({ id: foods.id, name: foods.name, source: foods.source })
      .from(foods)
      .where(inArray(foods.id, ids));
    const del = rows.filter((r) => {
      // a recept saját élelmiszer-sorát a recept törlése viszi
      const keep = used.has(r.id) || r.source === 'recipe';
      if (keep) skipped.push({ id: r.id, name: r.name });
      return !keep;
    });
    if (del.length)
      deleted = (
        await this.d.db
          .delete(foods)
          .where(
            inArray(
              foods.id,
              del.map((r) => r.id),
            ),
          )
          .returning({ id: foods.id })
      ).length;
    return { deleted, skipped };
  }

  /** Törlés: ha naplóbejegyzés hivatkozik rá, a napló pillanatképe megmarad (food_id → NULL). */
  async delete(id: string, userId: string, admin = false): Promise<boolean> {
    const r = (
      await this.d.db
        .delete(foods)
        .where(admin ? eq(foods.id, id) : and(eq(foods.id, id), eq(foods.ownerId, userId)))
        .returning({ id: foods.id })
    )[0];
    return Boolean(r);
  }
}

/** Egyszerű heurisztika: nincs magyar ékezet és gyakori angol szó/végződés. */
export function isLikelyEnglish(q: string): boolean {
  if (/[áéíóöőúüű]/i.test(q)) return false;
  return /\b(raw|cooked|boiled|fried|chicken|beef|pork|rice|egg|eggs|milk|cheese|bread|apple|banana|potato|oil)\b/i.test(
    q,
  );
}
