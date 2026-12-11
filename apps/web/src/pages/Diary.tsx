import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Droplets,
  MoreHorizontal,
  Plus,
  Trash2,
  Undo2,
  UtensilsCrossed,
} from 'lucide-react';
import {
  addDays,
  parseISODate,
  scaleNutrients,
  sumNutrients,
  todayISO,
  type DayDto,
  type FoodDto,
  type LogEntryDto,
} from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { date as fmtDate, num } from '../lib/format';
import { dayKey, useAddWater, useDay, useDeleteEntry, useRemoveWater, useSaveEntry } from '../lib/diary';
import { Button, Card, Sheet, Skeleton, STICKY_TOP } from '../components/ui';
import { CalorieRing, MacroBar } from '../components/charts';
import { AmountPicker, MacroLine, NutrientTable, SourceBadge, useScaled } from '../components/food';
import { useToast } from '../components/toast';
import { cn } from '../lib/cn';

const WEEKDAY = new Intl.DateTimeFormat('hu-HU', { weekday: 'long' });

function dayTitle(d: string) {
  const t = todayISO();
  if (d === t) return 'Ma';
  if (d === addDays(t, -1)) return 'Tegnap';
  if (d === addDays(t, 1)) return 'Holnap';
  return WEEKDAY.format(parseISODate(d)).replace(/^./, (c) => c.toUpperCase());
}

export function DiaryPage() {
  const [params, setParams] = useSearchParams();
  const date = params.get('datum') ?? todayISO();
  const setDate = (d: string) => setParams(d === todayISO() ? {} : { datum: d }, { replace: true });
  const day = useDay(date);
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<LogEntryDto | null>(null);
  const [menu, setMenu] = useState(false);
  const addWater = useAddWater();
  const removeWater = useRemoveWater();

  const d = day.data;
  const goal = d?.goal ?? null;
  const byMeal = useMemo(() => {
    const m = new Map<string | null, LogEntryDto[]>();
    for (const e of d?.entries ?? []) m.set(e.mealTypeId, [...(m.get(e.mealTypeId) ?? []), e]);
    return m;
  }, [d]);
  const meals = d?.meals.filter((m) => !m.archived) ?? [];
  const orphan = (d?.entries ?? []).filter((e) => !e.mealTypeId || !meals.some((m) => m.id === e.mealTypeId));

  async function copyFrom(from: string) {
    setMenu(false);
    try {
      const r = await api<{ copied: number; day: DayDto }>('/log/copy', { body: { from, to: date } });
      qc.setQueryData(dayKey(date), r.day);
      toast(
        r.copied ? `${r.copied} tétel átmásolva` : 'Azon a napon nem volt bejegyzés',
        r.copied ? 'success' : 'info',
      );
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  }

  return (
    <div className="space-y-4">
      <header className={cn(STICKY_TOP, 'flex items-center justify-between gap-2 py-2')}>
        <button
          className="rounded-full p-2.5 hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Előző nap"
          onClick={() => setDate(addDays(date, -1))}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button
          className="flex-1 text-center"
          onClick={() => setDate(todayISO())}
          aria-label="Ugrás a mai napra"
        >
          <h1 className="text-xl font-semibold tracking-tight">{dayTitle(date)}</h1>
          <p className="text-sm text-muted">{fmtDate(parseISODate(date))}</p>
        </button>
        <button
          className="rounded-full p-2.5 hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Következő nap"
          onClick={() => setDate(addDays(date, 1))}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
        <button
          className="rounded-full p-2.5 hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="További műveletek"
          onClick={() => setMenu(true)}
        >
          <MoreHorizontal className="h-5 w-5" />
        </button>
      </header>

      {/* Összesítő: energia + makrók */}
      <Card className="space-y-4 p-5">
        <div className="flex items-center gap-5">
          {d ? (
            <CalorieRing eaten={d.totals.kcal} goal={goal?.kcal ?? null} />
          ) : (
            <Skeleton className="h-[168px] w-[168px] rounded-full" />
          )}
          <div className="flex-1 space-y-3">
            <div className="flex justify-between text-sm">
              <div>
                <p className="text-muted">Bevitel (kcal)</p>
                <p className="text-lg font-semibold tabular-nums">{num(d?.totals.kcal ?? 0)}</p>
              </div>
              <div className="text-right">
                <p className="text-muted">Cél (kcal)</p>
                <p className="text-lg font-semibold tabular-nums">{goal ? num(goal.kcal) : '–'}</p>
              </div>
            </div>
            <MacroBar
              label="Fehérje"
              value={d?.totals.protein ?? 0}
              goal={goal?.protein}
              color="bg-protein"
            />
            <MacroBar label="Szénhidrát" value={d?.totals.carbs ?? 0} goal={goal?.carbs} color="bg-carbs" />
            <MacroBar label="Zsír" value={d?.totals.fat ?? 0} goal={goal?.fat} color="bg-fat" />
          </div>
        </div>
        <dl
          className="grid grid-cols-4 gap-2 border-t border-line pt-3 text-center"
          data-testid="macro-details"
        >
          {(
            [
              ['Cukor', d?.totals.sugar, null, 'g'],
              ['Telített zsír', d?.totals.satFat, null, 'g'],
              ['Rost', d?.totals.fiber, goal?.fiber ?? null, 'g'],
              ['Só', d?.totals.salt, goal?.salt ?? null, 'g'],
            ] as const
          ).map(([label, v, g, unit]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[11px] leading-tight text-muted">{label}</dt>
              <dd className="text-sm font-semibold tabular-nums">
                {num(v ?? 0, 1)}
                {g ? <span className="font-normal text-muted"> / {num(g)}</span> : null} {unit}
              </dd>
            </div>
          ))}
        </dl>
      </Card>

      {/* Víz */}
      {d && (
        <Card className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="rounded-2xl bg-sky-100 p-2.5 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
              <Droplets className="h-5 w-5" aria-hidden />
            </div>
            <div className="flex-1">
              <p className="font-medium">Víz</p>
              <p className="text-sm tabular-nums text-muted">
                {num(d.waterTotal / 1000, 2)} l{goal?.waterMl ? ` / ${num(goal.waterMl / 1000, 1)} l` : ''}
              </p>
            </div>
            {d.water.length > 0 && (
              <button
                className="rounded-full p-2 text-muted hover:bg-black/5"
                aria-label="Utolsó vízbevitel visszavonása"
                onClick={() => removeWater.mutate({ date, id: d.water[d.water.length - 1]!.id })}
              >
                <Undo2 className="h-4 w-4" />
              </button>
            )}
          </div>
          {goal?.waterMl ? (
            <div className="h-2 overflow-hidden rounded-full bg-sky-100 dark:bg-sky-950">
              <div
                className="h-full rounded-full bg-sky-500 transition-[width] duration-500"
                style={{ width: `${Math.min((d.waterTotal / goal.waterMl) * 100, 100)}%` }}
              />
            </div>
          ) : null}
          <div className="flex gap-2">
            {[250, 500].map((ml) => (
              <Button
                key={ml}
                variant="secondary"
                size="sm"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => addWater.mutate({ date, ml })}
              >
                {ml} ml
              </Button>
            ))}
          </div>
        </Card>
      )}

      {!goal && d && (
        <Link
          to="/celok"
          className="block rounded-2xl border border-dashed border-brand-500/50 p-3 text-center text-sm font-medium text-brand-700 dark:text-brand-300"
        >
          Állítsd be a napi célodat →
        </Link>
      )}

      {day.isLoading &&
        [0, 1, 2].map((i) => (
          <Card key={i} className="space-y-3">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-10" />
          </Card>
        ))}

      {day.isError && !d && (
        <Card className="text-center text-sm text-muted">
          Nem sikerült betölteni a napot. {errorMessage(day.error)}
        </Card>
      )}

      {meals.map((m) => {
        const list = byMeal.get(m.id) ?? [];
        const total = sumNutrients(list);
        return (
          <MealSection
            key={m.id}
            title={m.name}
            entries={list}
            kcal={total.kcal}
            onAdd={() => nav(`/hozzaadas?datum=${date}&etkezes=${m.id}`)}
            onEdit={setEditing}
          />
        );
      })}
      {orphan.length > 0 && (
        <MealSection
          title="Egyéb"
          entries={orphan}
          kcal={sumNutrients(orphan).kcal}
          onAdd={() => nav(`/hozzaadas?datum=${date}`)}
          onEdit={setEditing}
        />
      )}

      <EditEntrySheet entry={editing} meals={meals} onClose={() => setEditing(null)} />

      <Sheet open={menu} onClose={() => setMenu(false)} title="Napló">
        <div className="space-y-2 pb-2">
          <Button
            variant="secondary"
            block
            icon={<Copy className="h-4 w-4" />}
            onClick={() => copyFrom(addDays(date, -1))}
          >
            Másolás az előző napról
          </Button>
          <Button
            variant="secondary"
            block
            icon={<UtensilsCrossed className="h-4 w-4" />}
            onClick={() => nav('/receptek')}
          >
            Receptek
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

function MealSection({
  title,
  entries,
  kcal,
  onAdd,
  onEdit,
}: {
  title: string;
  entries: LogEntryDto[];
  kcal: number;
  onAdd: () => void;
  onEdit: (e: LogEntryDto) => void;
}) {
  return (
    <Card className="p-0">
      <div className="flex items-center justify-between px-4 pb-2 pt-3.5">
        <h2 className="font-semibold">
          {title}
          {kcal > 0 && (
            <span className="ml-2 text-sm font-normal tabular-nums text-muted">{num(kcal)} kcal</span>
          )}
        </h2>
        <button
          onClick={onAdd}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-100 text-brand-700 transition active:scale-95 dark:bg-brand-900/60 dark:text-brand-300"
          aria-label={`Hozzáadás: ${title}`}
        >
          <Plus className="h-5 w-5" />
        </button>
      </div>
      {entries.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {entries.map((e) => (
            <li key={e.id}>
              <button
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-black/[.03] dark:hover:bg-white/[.03]"
                onClick={() => onEdit(e)}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{e.name}</p>
                  <p className="flex items-center gap-2 text-sm text-muted">
                    <span className="tabular-nums">
                      {num(e.amount, 2)} {e.unit}
                      {e.unit !== 'g' && e.unit !== 'ml' && e.grams ? ` (${num(e.grams)} g)` : ''}
                    </span>
                    {(e.source === 'ai' || e.source === 'label') && <SourceBadge source={e.source} />}
                  </p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums">
                  {num(e.kcal)} <span className="text-sm font-normal text-muted">kcal</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Bejegyzés szerkesztése: mennyiség, egység, étkezés; törlés visszavonással. */
function EditEntrySheet({
  entry,
  meals,
  onClose,
}: {
  entry: LogEntryDto | null;
  meals: { id: string; name: string }[];
  onClose: () => void;
}) {
  const save = useSaveEntry();
  const del = useDeleteEntry();
  const toast = useToast();
  const food = useQuery({
    queryKey: ['food', entry?.foodId],
    queryFn: () => api<{ food: FoodDto }>(`/foods/${entry!.foodId}`).then((r) => r.food),
    enabled: Boolean(entry?.foodId),
    retry: false,
  });
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState('g');
  const [meal, setMeal] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  if (entry && key !== entry.id) {
    setKey(entry.id);
    setAmount(String(entry.amount).replace('.', ','));
    setUnit(entry.unit);
    setMeal(entry.mealTypeId);
  }
  const f = food.data ?? null;
  const scaled = useScaled(f, amount, unit);
  const amt = Number(amount.replace(',', '.'));
  // étel nélküli (AI / gyors) bejegyzés: arányos skálázás
  const preview = f ? scaled?.n : entry && amt > 0 ? scaleNutrients(entry, (amt / entry.amount) * 100) : null;

  return (
    <Sheet
      open={!!entry}
      onClose={onClose}
      title={entry?.name ?? ''}
      footer={
        <div className="flex gap-2">
          <Button
            variant="secondary"
            aria-label="Törlés"
            icon={<Trash2 className="h-4 w-4 text-red-600" />}
            onClick={() => {
              if (!entry) return;
              const e = entry;
              del.mutate(e);
              onClose();
              toast(`„${e.name}” törölve`, 'info', {
                label: 'Visszavonás',
                onClick: () =>
                  save.mutate({
                    input: {
                      id: e.id,
                      date: e.date,
                      mealTypeId: e.mealTypeId,
                      foodId: e.foodId,
                      amount: e.amount,
                      unit: e.unit,
                      name: e.name,
                      ...(e.foodId ? {} : { nutrients: e, grams: e.grams, source: e.source }),
                    },
                  }),
              });
            }}
          />
          <Button
            block
            disabled={!preview || !(amt > 0)}
            onClick={() => {
              if (!entry || !preview) return;
              save.mutate({
                input: {
                  id: entry.id,
                  date: entry.date,
                  mealTypeId: meal,
                  foodId: entry.foodId,
                  amount: amt,
                  unit,
                  name: entry.name,
                  ...(f
                    ? {}
                    : {
                        nutrients: preview,
                        grams: (entry.grams * amt) / entry.amount,
                        source: entry.source,
                      }),
                },
                food: f ?? undefined,
              });
              onClose();
            }}
          >
            Mentés {preview && <span className="font-normal opacity-80">· {num(preview.kcal)} kcal</span>}
          </Button>
        </div>
      }
    >
      {entry && (
        <div className="space-y-4">
          {f ? (
            <AmountPicker
              food={f}
              amount={amount}
              unit={unit}
              onChange={(a, u) => {
                setAmount(a);
                setUnit(u);
              }}
            />
          ) : (
            <div className="flex items-center gap-2">
              <input
                aria-label="Mennyiség"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d,.]/g, ''))}
                className="h-12 w-28 rounded-2xl border border-line bg-card px-4 text-lg font-semibold"
              />
              <span className="text-muted">{entry.unit}</span>
            </div>
          )}
          {preview && (
            <div className="rounded-2xl bg-surface p-3 text-sm">
              <MacroLine n={preview} />
              <details className="mt-2" data-testid="entry-nutrients">
                <summary className="cursor-pointer text-sm font-medium text-brand-700 dark:text-brand-300">
                  Részletes tápérték
                </summary>
                <div className="mt-2">
                  <NutrientTable n={preview} title="Ebben az adagban" />
                </div>
              </details>
            </div>
          )}
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Étkezés</legend>
            <div className="flex flex-wrap gap-2">
              {meals.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMeal(m.id)}
                  aria-pressed={meal === m.id}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-sm',
                    meal === m.id
                      ? 'border-transparent bg-brand-900 text-white dark:bg-brand-400 dark:text-brand-900'
                      : 'border-line',
                  )}
                >
                  {m.name}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
      )}
    </Sheet>
  );
}
