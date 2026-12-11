/**
 * USDA FoodData Central kliens (alapélelmiszerek: Foundation, SR Legacy).
 * Ingyenes API-kulcs: https://fdc.nal.usda.gov/api-key-signup – korlát: 1000 kérés/óra.
 */
import { kcalFromMacros, saltFromSodiumMg } from '@kaloria/shared';
import { fetchWithRetry, LruCache, RateLimiter, UpstreamError } from '../lib/http.js';
import type { ExternalFood } from './types.js';

const SEARCH_URL = 'https://api.nal.usda.gov/fdc/v1/foods/search';

interface FdcNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  unitName?: string;
  value?: number;
}
interface FdcFood {
  fdcId: number;
  description: string;
  dataType?: string;
  brandOwner?: string;
  foodNutrients?: FdcNutrient[];
}

// FDC nutrient ID-k
const ID = {
  kcal: [1008, 2047, 2048],
  kj: [1062],
  protein: [1003],
  carbs: [1005, 1050],
  sugar: [2000, 1063],
  fat: [1004, 1085],
  satFat: [1258],
  fiber: [1079],
  sodium: [1093],
};

function pick(list: FdcNutrient[], ids: number[]): number | null {
  for (const id of ids) {
    const n = list.find((x) => x.nutrientId === id);
    if (n && typeof n.value === 'number' && n.value >= 0) return n.value;
  }
  return null;
}

/** "Eggs, Grade A, Large, egg whole" → "Eggs, Grade A, Large, egg whole" (rövidítve) */
const tidy = (s: string) => (s.length > 140 ? `${s.slice(0, 137)}…` : s);

export function mapFdcFood(f: FdcFood): ExternalFood | null {
  const n = f.foodNutrients ?? [];
  const protein = pick(n, ID.protein);
  const carbs = pick(n, ID.carbs);
  const fat = pick(n, ID.fat);
  const fiber = pick(n, ID.fiber);
  let kcal = pick(n, ID.kcal);
  const kj = pick(n, ID.kj);
  if (kcal === null && kj !== null) kcal = Math.round((kj / 4.184) * 10) / 10;
  if (kcal === null && protein !== null && carbs !== null && fat !== null)
    kcal = kcalFromMacros({ protein, carbs, fat, fiber });
  if (kcal === null) return null;
  const sodium = pick(n, ID.sodium);
  return {
    source: 'usda',
    externalId: String(f.fdcId),
    barcode: null,
    name: tidy(f.description),
    brand: f.brandOwner ?? null,
    basis: 'g',
    kcal,
    protein: protein ?? 0,
    carbs: carbs ?? 0,
    sugar: pick(n, ID.sugar),
    fat: fat ?? 0,
    satFat: pick(n, ID.satFat),
    fiber,
    salt: sodium === null ? null : saltFromSodiumMg(sodium),
    confidence: f.dataType === 'Foundation' ? 0.92 : 0.88,
    servingSize: null,
    servingLabel: null,
    ingredients: null,
    allergens: null,
    imageUrl: null,
    lang: 'en',
    hu: false,
  };
}

export class Usda {
  private limit = new RateLimiter(900, 3600_000);
  private cache = new LruCache<ExternalFood[]>(300, 24 * 3600_000);

  constructor(
    private apiKey: () => string | undefined,
    private fetchImpl: typeof fetchWithRetry = fetchWithRetry,
  ) {}

  get configured() {
    return Boolean(this.apiKey());
  }

  async search(query: string, pageSize = 15): Promise<ExternalFood[]> {
    const key = this.apiKey();
    if (!key) return [];
    const ck = `${query.toLowerCase()}|${pageSize}`;
    const hit = this.cache.get(ck);
    if (hit) return hit;
    if (!this.limit.tryTake()) throw new UpstreamError('USDA: óránkénti korlát elérve');
    const url = new URL(SEARCH_URL);
    url.searchParams.set('query', query);
    url.searchParams.set('pageSize', String(pageSize));
    url.searchParams.append('dataType', 'Foundation');
    url.searchParams.append('dataType', 'SR Legacy');
    // A kulcs fejlécben megy (X-Api-Key), így nem kerül naplózott URL-be.
    const res = await this.fetchImpl(url.toString(), {
      headers: { 'X-Api-Key': key, Accept: 'application/json' },
      timeoutMs: 8000,
      retries: 1,
    });
    if (res.status === 403) throw new UpstreamError('USDA: érvénytelen API-kulcs', 403);
    if (!res.ok) throw new UpstreamError(`USDA hiba (${res.status})`, res.status);
    const body = (await res.json()) as { foods?: FdcFood[] };
    const items = (body.foods ?? []).map(mapFdcFood).filter((x): x is ExternalFood => x !== null);
    this.cache.set(ck, items);
    return items;
  }
}
