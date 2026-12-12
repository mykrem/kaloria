import { and, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import type { FoodDto, FoodImportItem, FoodInput, SearchResult, FoodSource } from '@kaloria/shared';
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
      verified: r.verified,
      favorite: favs.has(r.id),
    }));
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

  /** Külső találat mentése/frissítése a helyi gyorsítótárba. */
  async upsertExternal(f: ExternalFood): Promise<FoodRow> {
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
      shared: true,
      fetchedAt: new Date(),
    };
    const { ownerId: _o, ...update } = values;
    return (
      await this.d.db
        .insert(foods)
        .values(values)
        .onConflictDoUpdate({
          target: [foods.source, foods.externalId],
          set: { ...update, updatedAt: new Date() },
        })
        .returning()
    )[0]!;
  }

  /**
   * Rétegzett keresés: 1. saját/közösségi, 2. Open Food Facts, 3. USDA (angol fordítással).
   * A külső források hibája nem akasztja meg a keresést – a választ forrásonkénti állapottal adjuk.
   */
  async search(
    q: string,
    userId: string,
    opts: { external?: boolean; verified?: boolean } = {},
  ): Promise<SearchResult> {
    const sources: SearchResult['sources'] = [];
    const verifiedOnly = Boolean(opts.verified);
    const local = await this.searchLocal(q, userId, 30, verifiedOnly);
    const seen = new Set(local.map((r) => r.id));
    const rows = [...local];
    sources.push({ source: 'own', count: local.length });

    // „Ellenőrzött tápértékek”: csak a felhasználói tételek, külső forrás nélkül
    const wantExternal = !verifiedOnly && opts.external !== false && normalizeName(q).length >= 3;
    if (wantExternal && local.filter((r) => r.source !== 'usda').length < 8) {
      try {
        const offItems = await this.d.off.search(q, 20);
        let added = 0;
        for (const f of offItems) {
          const row = await this.upsertExternal(f);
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

    if (wantExternal && this.d.usda.configured && rows.length < 10) {
      try {
        const en = isLikelyEnglish(q) ? q : ((await this.d.translate?.(q)) ?? null);
        if (en) {
          const usdaItems = await this.d.usda.search(en);
          let added = 0;
          for (const f of usdaItems) {
            const row = await this.upsertExternal(f);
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
    return {
      items: await this.toDto((await this.hideVerifiedCopies(rows, userId)).slice(0, 50), userId),
      sources,
    };
  }

  /** A külső tétel kimarad, ha már van ellenőrzött párja (azonos vonalkód vagy név). */
  private async hideVerifiedCopies(rows: FoodRow[], userId: string): Promise<FoodRow[]> {
    const ext = rows.filter((r) => !r.verified && (r.source === 'off' || r.source === 'usda'));
    if (ext.length === 0) return rows;
    const codes = ext.map((r) => r.barcode).filter((c): c is string => Boolean(c));
    const names = ext.map((r) => r.nameNorm);
    const twins = await this.d.db
      .select({ barcode: foods.barcode, nameNorm: foods.nameNorm })
      .from(foods)
      .where(
        and(
          eq(foods.verified, true),
          this.visible(userId),
          or(codes.length ? inArray(foods.barcode, codes) : undefined, inArray(foods.nameNorm, names)),
        ),
      );
    const tc = new Set(twins.map((t) => t.barcode).filter(Boolean));
    const tn = new Set(twins.map((t) => t.nameNorm));
    return rows.filter((r) => !ext.includes(r) || !((r.barcode && tc.has(r.barcode)) || tn.has(r.nameNorm)));
  }

  /** Vonalkód: helyi (saját/címke előnyben) → Open Food Facts. */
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
          desc(foods.confidence),
        )
        .limit(1)
    )[0];
    const fresh =
      local &&
      (local.verified ||
        local.source !== 'off' ||
        Date.now() - (local.fetchedAt?.getTime() ?? 0) < 30 * 86400_000);
    if (local && fresh) return { food: (await this.toDto([local], userId))[0]! };
    try {
      const ext = await this.d.off.byBarcode(code);
      if (ext) return { food: (await this.toDto([await this.upsertExternal(ext)], userId))[0]! };
    } catch (e) {
      this.d.log?.warn({ err: e }, 'OFF vonalkód-lekérés sikertelen');
      if (local) return { food: (await this.toDto([local], userId))[0]! };
      return { food: null, error: (e as Error).message };
    }
    return { food: local ? (await this.toDto([local], userId))[0]! : null };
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
            shared: input.shared,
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
            shared: input.shared,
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
