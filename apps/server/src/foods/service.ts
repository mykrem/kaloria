import { and, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import type { FoodDto, FoodInput, SearchResult, FoodSource } from '@kaloria/shared';
import type { Db } from '../db/index.js';
import { favorites, foods, foodUnits, logEntries, recipeItems } from '../db/schema.js';
import type { OpenFoodFacts } from './off.js';
import type { Usda } from './usda.js';
import type { ExternalFood } from './types.js';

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

export class FoodService {
  constructor(private d: FoodServiceDeps) {}

  setTranslator(fn: FoodServiceDeps['translate']) {
    this.d.translate = fn;
  }

  private visible(userId: string) {
    return or(isNull(foods.ownerId), eq(foods.ownerId, userId), eq(foods.shared, true));
  }

  toDto(rows: FoodRow[], userId: string): FoodDto[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const units = this.d.db.select().from(foodUnits).where(inArray(foodUnits.foodId, ids)).all();
    const favs = new Set(
      this.d.db
        .select({ id: favorites.foodId })
        .from(favorites)
        .where(and(eq(favorites.userId, userId), inArray(favorites.foodId, ids)))
        .all()
        .map((f) => f.id),
    );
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
      imageUrl: r.imageUrl,
      units: units
        .filter((u) => u.foodId === r.id)
        .map((u) => ({ unit: u.unit, label: u.label, grams: u.grams })),
      mine: r.ownerId === userId,
      shared: r.shared,
      favorite: favs.has(r.id),
    }));
  }

  get(id: string, userId: string, admin = false): FoodDto | null {
    const row = this.d.db
      .select()
      .from(foods)
      .where(admin ? eq(foods.id, id) : and(eq(foods.id, id), this.visible(userId)))
      .get();
    return row ? this.toDto([row], userId)[0]! : null;
  }

  getRow(id: string) {
    return this.d.db.select().from(foods).where(eq(foods.id, id)).get();
  }

  /** Helyi keresés: saját és közösségi tételek + gyorsítótárazott külső találatok. */
  searchLocal(q: string, userId: string, limit = 30, huOnly = false): FoodRow[] {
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
    return this.d.db
      .select()
      .from(foods)
      .where(and(this.visible(userId), ...conds, huOnly ? eq(foods.hu, true) : undefined))
      .orderBy(
        // előre: a saját, a név elején egyező, a saját forrású, a megbízhatóbb, a rövidebb nevű
        desc(sql`${foods.ownerId} = ${userId}`),
        desc(sql`${foods.nameNorm} like ${prefix}`),
        desc(sql`${foods.source} in ('own','label','recipe')`),
        desc(foods.confidence),
        sql`length(${foods.name})`,
      )
      .limit(limit)
      .all();
  }

  /** Külső találat mentése/frissítése a helyi gyorsítótárba. */
  upsertExternal(f: ExternalFood): FoodRow {
    const values = {
      ownerId: null,
      name: f.name,
      nameNorm: normalizeName(`${f.name} ${f.brand ?? ''}`),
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
      ingredients: f.ingredients,
      allergens: f.allergens,
      imageUrl: f.imageUrl,
      externalId: f.externalId,
      lang: f.lang,
      hu: f.hu,
      shared: true,
      fetchedAt: new Date(),
    };
    const { ownerId: _o, ...update } = values;
    return this.d.db
      .insert(foods)
      .values(values)
      .onConflictDoUpdate({
        target: [foods.source, foods.externalId],
        set: { ...update, updatedAt: new Date() },
      })
      .returning()
      .get();
  }

  /**
   * Rétegzett keresés: 1. saját/közösségi, 2. Open Food Facts, 3. USDA (angol fordítással).
   * A külső források hibája nem akasztja meg a keresést – a választ forrásonkénti állapottal adjuk.
   */
  async search(
    q: string,
    userId: string,
    opts: { external?: boolean; hu?: boolean } = {},
  ): Promise<SearchResult> {
    const sources: SearchResult['sources'] = [];
    const hu = Boolean(opts.hu);
    const local = this.searchLocal(q, userId, 30, hu);
    const seen = new Set(local.map((r) => r.id));
    const rows = [...local];
    sources.push({ source: 'own', count: local.length });

    const wantExternal = opts.external !== false && normalizeName(q).length >= 3;
    if (wantExternal && local.filter((r) => r.source !== 'usda').length < 8) {
      try {
        const offItems = await this.d.off.search(q, 20, hu);
        let added = 0;
        for (const f of offItems) {
          const row = this.upsertExternal(f);
          if (!seen.has(row.id)) {
            seen.add(row.id);
            rows.push(row);
            added++;
          }
        }
        sources.push({ source: 'off', count: added });
      } catch (e) {
        this.d.log?.warn({ err: e }, 'OFF keresés sikertelen');
        sources.push({ source: 'off', count: 0, error: (e as Error).message });
      }
    }

    // az USDA amerikai adatbázis: a magyar szűrőnél kimarad
    if (wantExternal && !hu && this.d.usda.configured && rows.length < 10) {
      try {
        const en = isLikelyEnglish(q) ? q : ((await this.d.translate?.(q)) ?? null);
        if (en) {
          const usdaItems = await this.d.usda.search(en);
          let added = 0;
          for (const f of usdaItems) {
            const row = this.upsertExternal(f);
            if (!seen.has(row.id)) {
              seen.add(row.id);
              rows.push(row);
              added++;
            }
          }
          sources.push({ source: 'usda', count: added });
        }
      } catch (e) {
        this.d.log?.warn({ err: e }, 'USDA keresés sikertelen');
        sources.push({ source: 'usda', count: 0, error: (e as Error).message });
      }
    }
    return { items: this.toDto(rows.slice(0, 50), userId), sources };
  }

  /** Egy oldal magyar OFF-termék betöltése a helyi adatbázisba (import). */
  async importOffPage(page: number, pageSize: number) {
    const r = await this.d.off.listHungarian(page, pageSize);
    this.d.db.transaction(() => {
      for (const f of r.products) this.upsertExternal(f);
    });
    return { count: r.count, received: r.received, imported: r.products.length };
  }

  /** Vonalkód: helyi (saját/címke előnyben) → Open Food Facts. */
  async byBarcode(code: string, userId: string): Promise<{ food: FoodDto | null; error?: string }> {
    const local = this.d.db
      .select()
      .from(foods)
      .where(and(eq(foods.barcode, code), this.visible(userId)))
      .orderBy(
        desc(sql`${foods.ownerId} = ${userId}`),
        desc(sql`${foods.source} in ('label','own')`),
        desc(foods.confidence),
      )
      .limit(1)
      .get();
    const fresh =
      local && (local.source !== 'off' || Date.now() - (local.fetchedAt?.getTime() ?? 0) < 30 * 86400_000);
    if (local && fresh) return { food: this.toDto([local], userId)[0]! };
    try {
      const ext = await this.d.off.byBarcode(code);
      if (ext) return { food: this.toDto([this.upsertExternal(ext)], userId)[0]! };
    } catch (e) {
      this.d.log?.warn({ err: e }, 'OFF vonalkód-lekérés sikertelen');
      if (local) return { food: this.toDto([local], userId)[0]! };
      return { food: null, error: (e as Error).message };
    }
    return { food: local ? this.toDto([local], userId)[0]! : null };
  }

  create(input: FoodInput, userId: string): FoodDto {
    const row = this.d.db.transaction((tx) => {
      const r = tx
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
          shared: input.shared,
        })
        .returning()
        .get();
      if (input.units.length)
        tx.insert(foodUnits)
          .values(
            input.units.map((u) => ({ foodId: r.id, unit: u.unit, label: u.label ?? null, grams: u.grams })),
          )
          .run();
      return r;
    });
    return this.toDto([row], userId)[0]!;
  }

  /** Módosítás: a saját tétel, adminnál bármely tétel (a tulajdonos és a forrás marad). */
  update(id: string, input: FoodInput, userId: string, admin = false): FoodDto | null {
    const row = this.d.db.transaction((tx) => {
      const r = tx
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
          shared: input.shared,
          updatedAt: new Date(),
        })
        .where(admin ? eq(foods.id, id) : and(eq(foods.id, id), eq(foods.ownerId, userId)))
        .returning()
        .get();
      if (!r) return null;
      tx.delete(foodUnits).where(eq(foodUnits.foodId, id)).run();
      if (input.units.length)
        tx.insert(foodUnits)
          .values(
            input.units.map((u) => ({ foodId: id, unit: u.unit, label: u.label ?? null, grams: u.grams })),
          )
          .run();
      return r;
    });
    return row ? this.toDto([row], userId)[0]! : null;
  }

  /**
   * Összevonás (admin): a források naplóbejegyzései, receptösszetevői, kedvencei és egyedi
   * mértékegységei a célra kerülnek, a hiányzó vonalkódot átveszi, majd a források törlődnek.
   */
  merge(targetId: string, sourceIds: string[]): { merged: number; entries: number } {
    const ids = [...new Set(sourceIds)].filter((x) => x !== targetId);
    return this.d.db.transaction((tx) => {
      const all = tx
        .select()
        .from(foods)
        .where(inArray(foods.id, [targetId, ...ids]))
        .all();
      const target = all.find((f) => f.id === targetId);
      if (!target || all.length !== ids.length + 1) throw new MergeError('Nincs ilyen élelmiszer.');
      if (all.some((f) => f.source === 'recipe'))
        throw new MergeError('Recepthez tartozó tétel nem vonható össze.');
      const entries = tx
        .update(logEntries)
        .set({ foodId: targetId })
        .where(inArray(logEntries.foodId, ids))
        .returning({ id: logEntries.id })
        .all().length;
      tx.update(recipeItems).set({ foodId: targetId }).where(inArray(recipeItems.foodId, ids)).run();
      const favs = tx.select().from(favorites).where(inArray(favorites.foodId, ids)).all();
      for (const f of favs)
        tx.insert(favorites)
          .values({ ...f, foodId: targetId })
          .onConflictDoNothing()
          .run();
      const have = new Set(
        tx
          .select({ unit: foodUnits.unit })
          .from(foodUnits)
          .where(eq(foodUnits.foodId, targetId))
          .all()
          .map((u) => u.unit),
      );
      for (const u of tx.select().from(foodUnits).where(inArray(foodUnits.foodId, ids)).all()) {
        if (have.has(u.unit)) continue;
        have.add(u.unit);
        tx.insert(foodUnits).values({ foodId: targetId, unit: u.unit, label: u.label, grams: u.grams }).run();
      }
      const barcode = target.barcode ?? all.find((f) => f.barcode)?.barcode ?? null;
      tx.delete(foods).where(inArray(foods.id, ids)).run();
      if (barcode !== target.barcode)
        tx.update(foods).set({ barcode, updatedAt: new Date() }).where(eq(foods.id, targetId)).run();
      return { merged: ids.length, entries };
    });
  }

  /** Törlés: ha naplóbejegyzés hivatkozik rá, a napló pillanatképe megmarad (food_id → NULL). */
  delete(id: string, userId: string, admin = false): boolean {
    const r = this.d.db
      .delete(foods)
      .where(admin ? eq(foods.id, id) : and(eq(foods.id, id), eq(foods.ownerId, userId)))
      .returning({ id: foods.id })
      .get();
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
