import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Flame, Sparkles, Table2 } from 'lucide-react';
import {
  addDays,
  dateRange,
  macroSplit,
  movingAverage,
  parseISODate,
  todayISO,
  type TdeeEstimate,
  type WeeklySummary,
} from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { date as fmtDate, num } from '../lib/format';
import { Alert, Button, Card, PageHeader, Section, Skeleton } from '../components/ui';
import { cn } from '../lib/cn';

interface DayStat {
  date: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  salt: number;
  satFat: number;
  entries: number;
}
interface StatsDto {
  from: string;
  to: string;
  days: DayStat[];
  water: { date: string; ml: number }[];
  goals: {
    effectiveFrom: string;
    kcal: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber: number | null;
    sugar: number | null;
    salt: number | null;
    waterMl: number | null;
  }[];
  weights: { date: string; weightKg: number }[];
  topFoods: { name: string; kcal: number; count: number }[];
  byMeal: { name: string; kcal: number }[];
  tdee: TdeeEstimate | null;
}

const PERIODS = [
  { days: 7, label: '7 nap' },
  { days: 30, label: '30 nap' },
  { days: 90, label: '90 nap' },
] as const;

const short = new Intl.DateTimeFormat('hu-HU', { month: '2-digit', day: '2-digit' });
const weekday = new Intl.DateTimeFormat('hu-HU', { weekday: 'short' });
const tickFmt = (days: number) => (d: string) =>
  days <= 7 ? weekday.format(parseISODate(d)) : short.format(parseISODate(d));
const axis = { fontSize: 11, fill: 'var(--color-muted)' };
const tooltipStyle = {
  background: 'var(--color-card)',
  border: '1px solid var(--color-line)',
  borderRadius: 12,
  fontSize: 13,
};

export default function StatsPage() {
  const [days, setDays] = useState<number>(7);
  const [table, setTable] = useState(false);
  const to = todayISO();
  const from = addDays(to, -(days - 1));
  const q = useQuery({
    queryKey: ['stats', from, to],
    queryFn: () => api<StatsDto>(`/stats?from=${from}&to=${to}`),
  });

  const d = q.data;
  const goalFor = (date: string) => {
    let g: StatsDto['goals'][number] | null = null;
    for (const x of d?.goals ?? []) if (x.effectiveFrom <= date) g = x;
    return g;
  };
  const series = useMemo(() => {
    const byDate = new Map((d?.days ?? []).map((x) => [x.date, x]));
    return dateRange(from, to).map((date) => ({
      date,
      kcal: byDate.get(date)?.kcal ?? 0,
      logged: byDate.has(date),
    }));
  }, [d, from, to]);
  const logged = d?.days ?? [];
  const avg = (k: keyof DayStat) =>
    logged.length ? logged.reduce((s, x) => s + (x[k] as number), 0) / logged.length : 0;
  const goalNow = goalFor(to);
  const avgKcal = avg('kcal');
  const split = macroSplit({ protein: avg('protein'), carbs: avg('carbs'), fat: avg('fat') });
  const waterAvg = d?.water.length ? d.water.reduce((s, w) => s + w.ml, 0) / d.water.length : 0;
  // eltérés a naponta érvényes céltól (csak a naplózott, céllal rendelkező napokon)
  const devDays = logged
    .map((x) => ({ x, g: goalFor(x.date) }))
    .filter((v): v is { x: DayStat; g: NonNullable<ReturnType<typeof goalFor>> } => Boolean(v.g));
  const avgDev = devDays.length
    ? devDays.reduce((s, v) => s + (v.x.kcal - v.g.kcal), 0) / devDays.length
    : null;
  const weightSeries = useMemo(
    () =>
      movingAverage((d?.weights ?? []).map((w) => ({ date: w.date, value: w.weightKg }))).map((p) => ({
        date: p.date,
        weightKg: p.value,
        trend: p.trend,
      })),
    [d],
  );
  const mealTotal = (d?.byMeal ?? []).reduce((s, m) => s + m.kcal, 0);
  const daysInGoal = logged.filter((x) => {
    const g = goalFor(x.date);
    return g && x.kcal <= g.kcal * 1.05 && x.kcal >= g.kcal * 0.8;
  }).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Statisztika"
        subtitle={`${fmtDate(parseISODate(from))} – ${fmtDate(parseISODate(to))}`}
      />

      <div
        className="flex gap-1 rounded-2xl bg-black/5 p-1 dark:bg-white/5"
        role="tablist"
        aria-label="Időszak"
      >
        {PERIODS.map((p) => (
          <button
            key={p.days}
            role="tab"
            aria-selected={days === p.days}
            onClick={() => setDays(p.days)}
            className={cn(
              'flex-1 rounded-xl py-2 text-sm font-medium transition',
              days === p.days ? 'bg-card shadow-sm' : 'text-muted',
            )}
          >
            {p.label}
          </button>
        ))}
      </div>

      {q.isLoading && <Skeleton className="h-72" />}
      {q.isError && <Alert tone="error">{errorMessage(q.error)}</Alert>}

      {d && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Tile
              label="Átlagos bevitel"
              value={`${num(avgKcal)} kcal`}
              sub={goalNow ? `cél: ${num(goalNow.kcal)} kcal` : 'naplózott napokon'}
            />
            <Tile
              label="Naplózott napok"
              value={`${logged.length} / ${days}`}
              sub={goalNow ? `${daysInGoal} nap a célsávban` : undefined}
            />
            <Tile
              label="Átlagos fehérje"
              value={`${num(avg('protein'))} g`}
              sub={goalNow ? `cél: ${num(goalNow.protein)} g` : undefined}
            />
            <Tile
              label="Átlagos víz"
              value={`${num(waterAvg / 1000, 1)} l`}
              sub={goalNow?.waterMl ? `cél: ${num(goalNow.waterMl / 1000, 1)} l` : 'a vizes napokon'}
            />
            {avgDev !== null && (
              <Tile
                label="Átlagos eltérés a céltól"
                value={`${avgDev > 0 ? '+' : avgDev < 0 ? '−' : ''}${num(Math.abs(avgDev))} kcal`}
                sub={`naponta · ${avgDev > 0 ? 'többlet' : avgDev < 0 ? 'hiány' : 'pont a célon'}`}
              />
            )}
          </div>

          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Napi energiabevitel (kcal)</h2>
              <button
                className="flex items-center gap-1 rounded-xl px-2 py-1 text-sm text-muted hover:bg-black/5"
                onClick={() => setTable((t) => !t)}
                aria-pressed={table}
              >
                <Table2 className="h-4 w-4" /> {table ? 'Diagram' : 'Táblázat'}
              </button>
            </div>
            {table ? (
              <div className="max-h-80 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-card text-left text-[11px] leading-tight text-muted">
                    <tr>
                      <th className="py-1 font-medium">Nap</th>
                      <th className="py-1 text-right font-medium">Energia (kcal)</th>
                      <th className="py-1 text-right font-medium">Fehérje (g)</th>
                      <th className="py-1 text-right font-medium">Szénhidrát (g)</th>
                      <th className="py-1 text-right font-medium">Zsír (g)</th>
                      <th className="py-1 text-right font-medium">Eltérés (kcal)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {[...logged].reverse().map((x) => (
                      <tr key={x.date}>
                        <td className="py-1.5">{fmtDate(parseISODate(x.date))}</td>
                        <td className="py-1.5 text-right">{num(x.kcal)}</td>
                        <td className="py-1.5 text-right">{num(x.protein)}</td>
                        <td className="py-1.5 text-right">{num(x.carbs)}</td>
                        <td className="py-1.5 text-right">{num(x.fat)}</td>
                        <td className="py-1.5 text-right">
                          {(() => {
                            const g = goalFor(x.date);
                            if (!g) return '–';
                            const v = x.kcal - g.kcal;
                            return `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v))}`;
                          })()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-56" role="img" aria-label={`Napi energiabevitel, átlag ${num(avgKcal)} kcal`}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={series}
                    margin={{ top: 16, right: 4, bottom: 0, left: -6 }}
                    barCategoryGap={days > 30 ? 1 : 4}
                  >
                    <CartesianGrid vertical={false} stroke="var(--color-line)" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={tickFmt(days)}
                      tick={axis}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={16}
                    />
                    <YAxis
                      tick={axis}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) => num(v)}
                      width={44}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--color-line)', opacity: 0.5 }}
                      contentStyle={tooltipStyle}
                      labelFormatter={(l) => fmtDate(parseISODate(String(l)))}
                      formatter={(v) => [`${num(Number(v))} kcal`, 'Bevitel']}
                    />
                    {goalNow && (
                      <ReferenceLine
                        y={goalNow.kcal}
                        stroke="var(--color-muted)"
                        strokeDasharray="4 4"
                        label={{
                          value: 'cél',
                          position: 'insideBottomLeft',
                          fontSize: 11,
                          fill: 'var(--color-muted)',
                        }}
                      />
                    )}
                    <Bar
                      dataKey="kcal"
                      fill="var(--color-chart)"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          <TdeeCard tdee={d.tdee} goalKcal={goalNow?.kcal ?? null} />

          {logged.length > 0 && (
            <Card className="space-y-3">
              <h2 className="font-semibold">Makrók energiaaránya (átlag)</h2>
              <div className="flex h-3 gap-[2px] overflow-hidden rounded-full" aria-hidden>
                <div className="bg-protein" style={{ width: `${split.protein}%` }} />
                <div className="bg-carbs" style={{ width: `${split.carbs}%` }} />
                <div className="bg-fat" style={{ width: `${split.fat}%` }} />
              </div>
              <ul className="grid grid-cols-3 gap-2 text-sm">
                {(
                  [
                    ['Fehérje', split.protein, 'bg-protein', avg('protein')],
                    ['Szénhidrát', split.carbs, 'bg-carbs', avg('carbs')],
                    ['Zsír', split.fat, 'bg-fat', avg('fat')],
                  ] as const
                ).map(([l, pct, c, g]) => (
                  <li key={l} className="flex items-start gap-2">
                    <span className={cn('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', c)} aria-hidden />
                    <span>
                      <span className="block font-medium">
                        {l} {num(pct)}%
                      </span>
                      <span className="text-muted">{num(g)} g/nap</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {logged.length > 0 && (
            <Card className="space-y-3" data-testid="micro-stats">
              <h2 className="font-semibold">Mikrotápanyagok (napi átlag)</h2>
              <ul className="space-y-2.5 text-sm">
                {(
                  [
                    ['Rost', avg('fiber'), goalNow?.fiber ?? null, 'g', 'min'],
                    ['Cukor', avg('sugar'), goalNow?.sugar ?? null, 'g', 'max'],
                    ['Telített zsír', avg('satFat'), null, 'g', 'max'],
                    ['Só', avg('salt'), goalNow?.salt ?? null, 'g', 'max'],
                  ] as const
                ).map(([label, v, g, unit, kind]) => {
                  const pct = g ? Math.min((v / g) * 100, 100) : 0;
                  const over = g ? (kind === 'max' ? v > g : v < g) : false;
                  return (
                    <li key={label} className="space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium">{label}</span>
                        <span className="tabular-nums">
                          {num(v, unit === 'g' && label === 'Só' ? 1 : 0)} {unit}
                          {g ? (
                            <span className="text-muted">
                              {' '}
                              / {kind === 'max' ? 'max. ' : ''}
                              {num(g)} {unit}
                            </span>
                          ) : null}
                          {over && (
                            <span className="ml-1.5 text-xs text-amber-700 dark:text-amber-300">
                              {kind === 'max' ? '↑ a határ felett' : '↓ kevés'}
                            </span>
                          )}
                        </span>
                      </div>
                      {g ? (
                        <div
                          className="h-1.5 overflow-hidden rounded-full bg-black/5 dark:bg-white/10"
                          aria-hidden
                        >
                          <div
                            className="h-full rounded-full bg-[var(--color-chart)]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-muted">
                Csak azokból az ételekből számol, amelyeknél az adat megvan – a valós érték lehet magasabb.
              </p>
            </Card>
          )}

          {mealTotal > 0 && (
            <Card className="space-y-3">
              <h2 className="font-semibold">Energia étkezésenként</h2>
              <ul className="space-y-2 text-sm">
                {d.byMeal
                  .filter((m) => m.kcal > 0)
                  .map((m) => {
                    const pct = (m.kcal / mealTotal) * 100;
                    return (
                      <li key={m.name} className="grid grid-cols-[6rem_1fr_auto] items-center gap-3">
                        <span className="truncate">{m.name}</span>
                        <div
                          className="h-2 overflow-hidden rounded-full bg-black/5 dark:bg-white/10"
                          aria-hidden
                        >
                          <div
                            className="h-full rounded-full bg-[var(--color-chart)]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="w-24 text-right tabular-nums">
                          {num(pct)}%{' '}
                          <span className="text-muted">
                            · {num(m.kcal / Math.max(logged.length, 1))} kcal
                          </span>
                        </span>
                      </li>
                    );
                  })}
              </ul>
              <p className="text-xs text-muted">Arány a teljes bevitelből, és átlag naplózott naponként.</p>
            </Card>
          )}

          {d.weights.length > 1 && (
            <Card className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-semibold">Testsúly (kg)</h2>
                <p className="flex items-center gap-3 text-xs text-muted">
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[var(--color-muted)]" aria-hidden /> mérés
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-0.5 w-3 rounded bg-[var(--color-chart)]" aria-hidden /> 7 mérés átlaga
                  </span>
                </p>
              </div>
              <div className="h-40" role="img" aria-label="Testsúly alakulása, mérések és mozgóátlag">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={weightSeries} margin={{ top: 8, right: 8, bottom: 0, left: -6 }}>
                    <CartesianGrid vertical={false} stroke="var(--color-line)" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={tickFmt(days)}
                      tick={axis}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={16}
                    />
                    <YAxis
                      domain={['dataMin - 1', 'dataMax + 1']}
                      tick={axis}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) => num(v)}
                      width={44}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={(l) => fmtDate(parseISODate(String(l)))}
                      formatter={(v, n) => [`${num(Number(v), 1)} kg`, n === 'trend' ? 'Átlag' : 'Mérés']}
                    />
                    <Line
                      type="monotone"
                      dataKey="weightKg"
                      stroke="none"
                      isAnimationActive={false}
                      dot={{ r: 4, strokeWidth: 2, fill: 'var(--color-muted)', stroke: 'var(--color-card)' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="trend"
                      stroke="var(--color-chart)"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}

          {d.topFoods.length > 0 && (
            <Section title="Legtöbb energia innen">
              <Card className="overflow-hidden p-0">
                <ul className="divide-y divide-line">
                  {d.topFoods.map((f) => (
                    <li key={f.name} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                      <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                      <span className="text-muted">{f.count}×</span>
                      <span className="w-20 text-right font-semibold tabular-nums">{num(f.kcal)} kcal</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </Section>
          )}

          {logged.length === 0 && (
            <Card className="text-center text-sm text-muted">
              Ebben az időszakban még nincs naplózott nap.
            </Card>
          )}

          <WeeklySummaryCard />
        </>
      )}
    </div>
  );
}

/** Adaptív TDEE: a naplózott bevitel és a testsúly-trend alapján. */
function TdeeCard({ tdee, goalKcal }: { tdee: TdeeEstimate | null; goalKcal: number | null }) {
  if (!tdee)
    return (
      <Card className="flex items-start gap-3 text-sm" data-testid="tdee-card">
        <Flame className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
        <p className="text-muted">
          <span className="block font-medium text-ink">Tényleges energiaszükséglet</span>
          Ha legalább 2 hétig naplózol, és közben 3–4 alkalommal megméred a testsúlyod, kiszámolom, mennyi a
          valós fenntartó kalóriád.
        </p>
      </Card>
    );
  const sign = tdee.weeklyChange > 0 ? '+' : tdee.weeklyChange < 0 ? '−' : '';
  return (
    <Card className="space-y-2" data-testid="tdee-card">
      <div className="flex items-center gap-2">
        <Flame className="h-5 w-5 text-brand-700 dark:text-brand-300" aria-hidden />
        <h2 className="font-semibold">Tényleges energiaszükséglet</h2>
      </div>
      <p className="text-2xl font-semibold tabular-nums tracking-tight">{num(tdee.tdee)} kcal/nap</p>
      <p className="text-sm text-muted">
        Átlagos bevitel {num(tdee.intake)} kcal, a testsúly-trend {sign}
        {num(Math.abs(tdee.weeklyChange), 2)} kg/hét ({tdee.loggedDays} naplózott nap, {tdee.weighIns} mérés
        az utolsó {tdee.days} napban).
        {goalKcal
          ? ` A célod ${num(goalKcal)} kcal – ez ${goalKcal < tdee.tdee ? `${num(tdee.tdee - goalKcal)} kcal napi hiány` : goalKcal > tdee.tdee ? `${num(goalKcal - tdee.tdee)} kcal napi többlet` : 'pont a fenntartó szint'}.`
          : ''}
      </p>
      <p className="text-xs text-muted">
        Becslés: ha nem naplózol mindent, a valós szükséglet alacsonyabbnak tűnik. Nem orvosi tanács.
      </p>
    </Card>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="space-y-0.5 p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="text-xl font-semibold tabular-nums tracking-tight">{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </Card>
  );
}

function WeeklySummaryCard() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['ai', 'summary'],
    queryFn: () =>
      api<{ weekStart: string; summary: WeeklySummary | null; createdAt: number | null }>('/ai/summary'),
  });
  const gen = useMutation({
    mutationFn: () => api('/ai/summary', { body: {} }),
    onSuccess: (r) => {
      qc.setQueryData(['ai', 'summary'], r);
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
    },
  });
  const s = q.data?.summary;
  const ws = q.data?.weekStart;
  return (
    <Section title={ws ? `Heti AI-összefoglaló · ${fmtDate(parseISODate(ws))} hete` : 'Heti AI-összefoglaló'}>
      <Card className="space-y-3">
        {s ? (
          <>
            <p className="flex items-start gap-2 font-semibold">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />
              {s.headline}
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {s.highlights.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
            {s.suggestions.length > 0 && (
              <div className="rounded-2xl bg-surface p-3 text-sm">
                <p className="mb-1 font-medium">Javaslatok</p>
                <ul className="list-disc space-y-1 pl-5">
                  {s.suggestions.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-xs text-muted">
              AI által készített összefoglaló az előző hét összesítői alapján – nem orvosi tanács.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">
            Az előző hét napi összesítőiből rövid összefoglalót és javaslatokat készít (ételnevek nélkül).
          </p>
        )}
        {gen.isError && <Alert tone="error">{errorMessage(gen.error)}</Alert>}
        <Button
          variant="secondary"
          size="sm"
          loading={gen.isPending}
          icon={<Sparkles className="h-4 w-4" />}
          onClick={() => gen.mutate()}
        >
          {s ? 'Újragenerálás' : 'Összefoglaló készítése'}
        </Button>
      </Card>
    </Section>
  );
}
