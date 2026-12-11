/**
 * Open Food Facts kliens.
 * Feltételek: egyedi User-Agent, termék-lekérés ≤100/perc, keresés ≤10/perc (https://openfoodfacts.github.io/openfoodfacts-server/api/).
 * Adatlicenc: ODbL – a felületen forrásmegjelöléssel jelenítjük meg.
 */
import { kcalFromMacros } from '@kaloria/shared';
import { fetchWithRetry, LruCache, RateLimiter, UpstreamError } from '../lib/http.js';
import type { ExternalFood } from './types.js';

const PRODUCT_URL = 'https://world.openfoodfacts.org/api/v2/product/';
const SEARCH_URL = 'https://search.openfoodfacts.org/search';
const V2_SEARCH_URL = 'https://world.openfoodfacts.org/api/v2/search';
const FIELDS = [
  'code',
  'product_name',
  'product_name_hu',
  'generic_name_hu',
  'brands',
  'nutriments',
  'serving_size',
  'serving_quantity',
  'product_quantity_unit',
  'quantity',
  'nutrition_data_per',
  'ingredients_text',
  'ingredients_text_hu',
  'allergens_tags',
  'image_front_small_url',
  'lang',
  'countries_tags',
].join(',');

type Num = number | string | undefined;
interface OffProduct {
  code?: string;
  product_name?: string;
  product_name_hu?: string;
  generic_name_hu?: string;
  brands?: string | string[];
  nutriments?: Record<string, Num>;
  serving_size?: string;
  serving_quantity?: Num;
  product_quantity_unit?: string;
  quantity?: string;
  nutrition_data_per?: string;
  ingredients_text?: string;
  ingredients_text_hu?: string;
  allergens_tags?: string[];
  image_front_small_url?: string;
  lang?: string;
  countries_tags?: string[];
}

const ALLERGENS_HU: Record<string, string> = {
  gluten: 'glutén',
  milk: 'tej',
  eggs: 'tojás',
  nuts: 'diófélék',
  peanuts: 'földimogyoró',
  soybeans: 'szója',
  fish: 'hal',
  crustaceans: 'rákfélék',
  molluscs: 'puhatestűek',
  celery: 'zeller',
  mustard: 'mustár',
  'sesame-seeds': 'szezámmag',
  'sulphur-dioxide-and-sulphites': 'kén-dioxid és szulfitok',
  lupin: 'csillagfürt',
};

const num = (v: Num): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const brandOf = (b: OffProduct['brands']): string | null => {
  const s = Array.isArray(b) ? b[0] : b?.split(',')[0];
  if (!s) return null;
  return s.replace(/^[a-z]{2}:/, '').trim() || null;
};

export function mapOffProduct(p: OffProduct): ExternalFood | null {
  const n = p.nutriments ?? {};
  const name = (p.product_name_hu || p.generic_name_hu || p.product_name || '').trim();
  if (!p.code || !name) return null;
  let kcal = num(n['energy-kcal_100g']);
  const kj = num(n['energy-kj_100g']) ?? num(n['energy_100g']);
  if (kcal === null && kj !== null) kcal = Math.round((kj / 4.184) * 10) / 10;
  const protein = num(n['proteins_100g']);
  const carbs = num(n['carbohydrates_100g']);
  const fat = num(n['fat_100g']);
  const fiber = num(n['fiber_100g']);
  let salt = num(n['salt_100g']);
  const sodium = num(n['sodium_100g']);
  if (salt === null && sodium !== null) salt = Math.round(sodium * 2.5 * 1000) / 1000;
  if (kcal === null && protein !== null && carbs !== null && fat !== null)
    kcal = kcalFromMacros({ protein, carbs, fat, fiber });
  if (kcal === null) return null;

  // Megbízhatóság a kitöltöttség alapján
  const filled = [
    protein,
    carbs,
    fat,
    num(n['sugars_100g']),
    num(n['saturated-fat_100g']),
    fiber,
    salt,
  ].filter((v) => v !== null).length;
  const confidence = Math.round((0.45 + (filled / 7) * 0.35) * 100) / 100;

  const unit = (p.product_quantity_unit || '').toLowerCase();
  const per = (p.nutrition_data_per || '').toLowerCase();
  const basis: 'g' | 'ml' =
    per.includes('ml') || unit === 'ml' || /\d\s*(ml|cl|dl|l)\b/i.test(p.quantity ?? '') ? 'ml' : 'g';

  const allergens = (p.allergens_tags ?? [])
    .map((t) => t.replace(/^[a-z]{2}:/, ''))
    .map((t) => ALLERGENS_HU[t] ?? t)
    .join(', ');

  return {
    source: 'off',
    externalId: p.code,
    barcode: /^\d{8,14}$/.test(p.code) ? p.code : null,
    name,
    brand: brandOf(p.brands),
    basis,
    kcal,
    protein: protein ?? 0,
    carbs: carbs ?? 0,
    sugar: num(n['sugars_100g']),
    fat: fat ?? 0,
    satFat: num(n['saturated-fat_100g']),
    fiber,
    salt,
    confidence,
    servingSize: num(p.serving_quantity),
    servingLabel: p.serving_size?.slice(0, 60) || null,
    ingredients: (p.ingredients_text_hu || p.ingredients_text || '').slice(0, 4000) || null,
    allergens: allergens || null,
    imageUrl: p.image_front_small_url?.startsWith('https://') ? p.image_front_small_url : null,
    lang: p.lang ?? null,
    hu: isHu(p),
  };
}

export class OpenFoodFacts {
  private productLimit = new RateLimiter(90, 60_000);
  private searchLimit = new RateLimiter(9, 60_000);
  private searchCache = new LruCache<ExternalFood[]>(300, 6 * 3600_000);

  constructor(
    private userAgent: string,
    private fetchImpl: typeof fetchWithRetry = fetchWithRetry,
  ) {}

  private headers() {
    return { 'User-Agent': this.userAgent, Accept: 'application/json' };
  }

  async byBarcode(code: string): Promise<ExternalFood | null> {
    if (!this.productLimit.tryTake())
      throw new UpstreamError('Open Food Facts: túl sok kérés, próbáld újra később');
    const res = await this.fetchImpl(`${PRODUCT_URL}${encodeURIComponent(code)}?fields=${FIELDS}`, {
      headers: this.headers(),
      timeoutMs: 8000,
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new UpstreamError(`Open Food Facts hiba (${res.status})`, res.status);
    const body = (await res.json()) as { status?: number; product?: OffProduct };
    if (body.status !== 1 || !body.product) return null;
    return mapOffProduct({ ...body.product, code: body.product.code ?? code });
  }

  /**
   * Magyarországon kapható termékek lapozva, népszerűség szerint (`countries_tags_en=hungary`).
   * A v2 keresés is a 10/perc keresési korlátba számít – a hívó (import) ütemez.
   */
  async listHungarian(
    page: number,
    pageSize = 100,
  ): Promise<{ count: number; received: number; products: ExternalFood[] }> {
    const url = new URL(V2_SEARCH_URL);
    url.searchParams.set('countries_tags_en', 'hungary');
    url.searchParams.set('page', String(page));
    url.searchParams.set('page_size', String(pageSize));
    url.searchParams.set('sort_by', 'unique_scans_n');
    url.searchParams.set('fields', FIELDS);
    const res = await this.fetchImpl(url.toString(), {
      headers: this.headers(),
      timeoutMs: 30_000,
      retries: 2,
    });
    if (!res.ok) throw new UpstreamError(`Open Food Facts hiba (${res.status})`, res.status);
    const body = (await res.json()) as { count?: number; products?: OffProduct[] };
    const products = (body.products ?? [])
      .map((p) => mapOffProduct(p))
      .filter((f): f is ExternalFood => f !== null)
      .map((f) => ({ ...f, hu: true }));
    return { count: body.count ?? 0, received: body.products?.length ?? 0, products };
  }

  async search(q: string, pageSize = 20, huOnly = false): Promise<ExternalFood[]> {
    // csak magyar: több találatot kérünk, és utólag szűrünk (countries_tags / magyar név / 599)
    if (huOnly) return (await this.search(q, 50)).filter((f) => f.hu).slice(0, pageSize);
    const key = `${q.toLowerCase()}|${pageSize}`;
    const hit = this.searchCache.get(key);
    if (hit) return hit;
    if (!this.searchLimit.tryTake())
      throw new UpstreamError('Open Food Facts: keresési korlát (10/perc) elérve');
    const url = new URL(SEARCH_URL);
    url.searchParams.set('q', q);
    url.searchParams.set('langs', 'hu,en');
    url.searchParams.set('page_size', String(pageSize));
    url.searchParams.set('fields', FIELDS);
    // magyar termékek előnyben
    url.searchParams.set('boost_phrase', 'true');
    const res = await this.fetchImpl(url.toString(), {
      headers: this.headers(),
      timeoutMs: 8000,
      retries: 1,
    });
    if (!res.ok) throw new UpstreamError(`Open Food Facts keresési hiba (${res.status})`, res.status);
    const body = (await res.json()) as { hits?: OffProduct[] };
    const items = (body.hits ?? [])
      .map((h) => ({ h, f: mapOffProduct(h) }))
      .filter((x): x is { h: OffProduct; f: ExternalFood } => x.f !== null)
      .sort((a, b) => Number(isHu(b.h)) - Number(isHu(a.h)))
      .map((x) => x.f);
    this.searchCache.set(key, items);
    return items;
  }
}

export const isHu = (p: OffProduct): boolean =>
  Boolean(p.product_name_hu) ||
  (p.countries_tags ?? []).includes('en:hungary') ||
  Boolean(p.code?.startsWith('599'));
