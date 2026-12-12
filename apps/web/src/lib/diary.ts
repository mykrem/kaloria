import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  mealIndexForHour,
  scaleNutrients,
  sumNutrients,
  toBaseQty,
  todayISO,
  type DayDto,
  type FoodDto,
  type LogEntryDto,
  type LogEntryInput,
  type Nutrients,
  type TemplateDto,
} from '@kaloria/shared';
import { api } from './api';
import { enqueue } from './outbox';

export const dayKey = (date: string) => ['day', date] as const;

export function useDay(date: string) {
  return useQuery({
    queryKey: dayKey(date),
    queryFn: () => api<DayDto>(`/log?date=${date}`),
    staleTime: 15_000,
  });
}

/** Az aktuális napszakhoz illő étkezés azonosítója. */
export function defaultMealId(day: DayDto | undefined): string | null {
  const meals = day?.meals.filter((m) => !m.archived) ?? [];
  if (!meals.length) return null;
  const idx = Math.min(mealIndexForHour(new Date().getHours()), meals.length - 1);
  return meals[idx]!.id;
}

function patchDay(qc: QueryClient, date: string, fn: (d: DayDto) => DayDto) {
  qc.setQueryData<DayDto>(dayKey(date), (d) => (d ? fn(d) : d));
}

function withTotals(d: DayDto): DayDto {
  return { ...d, totals: sumNutrients(d.entries), waterTotal: d.water.reduce((s, w) => s + w.ml, 0) };
}

/** Kliensoldali bejegyzés (optimista frissítéshez és offline módhoz) – ugyanaz a számítás, mint a szerveren. */
/**
 * Naplóbejegyzés egy ételből. A külső (OFF/USDA), nem ellenőrzött találat nincs az adatbázisban: ilyenkor
 * tápérték-pillanatkép kerül a naplóba (foodId nélkül).
 */
export function entryFromFood(
  base: Pick<LogEntryInput, 'id' | 'date' | 'mealTypeId'>,
  food: FoodDto,
  amount: number,
  unit: string,
): LogEntryInput {
  if (!food.id.startsWith('ext-')) return { ...base, foodId: food.id, amount, unit };
  const grams = toBaseQty(amount, unit, food) ?? amount;
  return {
    ...base,
    amount,
    unit,
    name: food.name,
    brand: food.brand,
    source: food.source,
    grams,
    nutrients: scaleNutrients(food, grams),
  };
}

export function localEntry(input: LogEntryInput, food?: FoodDto): LogEntryDto {
  const now = Date.now();
  let n: Nutrients;
  let grams: number;
  if (food) {
    grams = toBaseQty(input.amount, input.unit, food) ?? 0;
    n = scaleNutrients(food, grams);
  } else {
    grams = input.grams ?? 0;
    n = input.nutrients!;
  }
  return {
    id: input.id,
    date: input.date,
    mealTypeId: input.mealTypeId,
    foodId: input.foodId ?? null,
    name: input.name ?? food?.name ?? '',
    brand: food?.brand ?? input.brand ?? null,
    source: food?.source ?? input.source ?? 'own',
    amount: input.amount,
    unit: input.unit,
    grams,
    ...n,
    note: input.note ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Bejegyzés mentése: azonnal megjelenik (optimista), a kérés az outboxon át megy ki –
 * offline állapotban sorba áll, és visszatéréskor szinkronizálódik.
 */
export function useSaveEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ input, food }: { input: LogEntryInput; food?: FoodDto }) => {
      const entry = localEntry({ ...input, clientUpdatedAt: input.clientUpdatedAt ?? Date.now() }, food);
      patchDay(qc, input.date, (d) =>
        withTotals({
          ...d,
          entries: d.entries.some((e) => e.id === entry.id)
            ? d.entries.map((e) => (e.id === entry.id ? { ...entry, createdAt: e.createdAt } : e))
            : [...d.entries, entry],
        }),
      );
      await enqueue({
        method: 'POST',
        path: '/log',
        body: { ...input, clientUpdatedAt: input.clientUpdatedAt ?? Date.now() },
        invalidate: [dayKey(input.date)],
      });
      return entry;
    },
    onSettled: (_r, _e, v) => {
      void qc.invalidateQueries({ queryKey: ['recent'] });
      void qc.invalidateQueries({ queryKey: ['stats'] });
      void v;
    },
  });
}

export function useDeleteEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (e: LogEntryDto) => {
      patchDay(qc, e.date, (d) => withTotals({ ...d, entries: d.entries.filter((x) => x.id !== e.id) }));
      await enqueue({ method: 'DELETE', path: `/log/${e.id}`, invalidate: [dayKey(e.date)] });
      return e;
    },
  });
}

export function useAddWater() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ date, ml }: { date: string; ml: number }) => {
      const id = crypto.randomUUID();
      patchDay(qc, date, (d) =>
        withTotals({ ...d, water: [...d.water, { id, date, ml, createdAt: Date.now() }] }),
      );
      await enqueue({ method: 'POST', path: '/water', body: { id, date, ml }, invalidate: [dayKey(date)] });
    },
  });
}

export function useRemoveWater() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ date, id }: { date: string; id: string }) => {
      patchDay(qc, date, (d) => withTotals({ ...d, water: d.water.filter((w) => w.id !== id) }));
      await enqueue({ method: 'DELETE', path: `/water/${id}`, invalidate: [dayKey(date)] });
    },
  });
}

export interface QuickItem {
  food: FoodDto;
  last: { amount: number; unit: string } | null;
  uses?: number;
}

export function useRecent() {
  return useQuery({
    queryKey: ['recent'],
    queryFn: () => api<{ items: QuickItem[] }>('/log/recent').then((r) => r.items),
    staleTime: 60_000,
  });
}

/** A leggyakrabban választott ételek (a 'recent' kulcs alatt, így együtt frissül vele). */
export function useTop() {
  return useQuery({
    queryKey: ['recent', 'top'],
    queryFn: () => api<{ items: QuickItem[] }>('/log/recent?sort=top').then((r) => r.items),
    staleTime: 60_000,
  });
}

export function useFavorites() {
  return useQuery({
    queryKey: ['favorites'],
    queryFn: () => api<{ items: QuickItem[] }>('/favorites').then((r) => r.items),
    staleTime: 60_000,
  });
}

export const isToday = (d: string) => d === todayISO();

export const templatesKey = ['templates'] as const;

/** Mentett étkezések („menük”). */
export function useTemplates() {
  return useQuery({
    queryKey: templatesKey,
    queryFn: () => api<{ templates: TemplateDto[] }>('/templates').then((r) => r.templates),
    staleTime: 60_000,
  });
}
