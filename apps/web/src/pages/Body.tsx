import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Plus, Scale, Trash2 } from 'lucide-react';
import { movingAverage, parseISODate, todayISO, type BodyDto } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { date as fmtDate, num, parseNum } from '../lib/format';
import { Button, Card, EmptyState, Field, PageHeader, Sheet, Skeleton } from '../components/ui';
import { useToast } from '../components/toast';
import { enqueue } from '../lib/outbox';

const FIELDS = [
  ['weightKg', 'Testsúly', 'kg'],
  ['waistCm', 'Derék', 'cm'],
  ['hipCm', 'Csípő', 'cm'],
  ['chestCm', 'Mellkas', 'cm'],
  ['armCm', 'Felkar', 'cm'],
  ['thighCm', 'Comb', 'cm'],
  ['bodyFatPct', 'Testzsír', '%'],
] as const;
type FieldKey = (typeof FIELDS)[number][0];

const shortDate = new Intl.DateTimeFormat('hu-HU', { month: '2-digit', day: '2-digit' });

export function BodyPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['body'],
    queryFn: () => api<{ items: BodyDto[] }>('/body').then((r) => r.items),
  });
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(todayISO());
  const [vals, setVals] = useState<Partial<Record<FieldKey, string>>>({});

  const weights = useMemo(
    () =>
      movingAverage(
        (q.data ?? []).filter((x) => x.weightKg != null).map((x) => ({ date: x.date, value: x.weightKg! })),
        7,
      ),
    [q.data],
  );
  const last = weights[weights.length - 1];
  const first = weights[0];

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = { id: crypto.randomUUID(), date };
      for (const [k] of FIELDS) body[k] = parseNum(vals[k] ?? '');
      if (FIELDS.every(([k]) => body[k] == null)) throw new Error('Adj meg legalább egy mérést.');
      await enqueue({ method: 'POST', path: '/body', body, invalidate: [['body'], ['goals']] });
    },
    onSuccess: () => {
      setOpen(false);
      setVals({});
      toast('Mérés rögzítve');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const remove = async (id: string) => {
    qc.setQueryData<BodyDto[]>(['body'], (xs) => xs?.filter((x) => x.id !== id));
    await enqueue({ method: 'DELETE', path: `/body/${id}`, invalidate: [['body']] });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        back="/profil"
        title="Testsúly és méretek"
        action={
          <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>
            Új mérés
          </Button>
        }
      />

      {q.isLoading && <Skeleton className="h-64" />}

      {weights.length > 0 && (
        <Card className="space-y-3">
          <div className="flex items-end justify-between">
            <div>
              <p className="text-sm text-muted">Trend (7 mérés átlaga)</p>
              <p className="text-3xl font-semibold tabular-nums">
                {num(last!.trend, 1)} <span className="text-base font-normal text-muted">kg</span>
              </p>
            </div>
            {first && last && first !== last && (
              <p className="text-sm tabular-nums text-muted">
                {last.trend - first.trend > 0 ? '+' : ''}
                {num(last.trend - first.trend, 1)} kg összesen
              </p>
            )}
          </div>
          <div className="h-52" aria-label="Testsúly diagram">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={weights} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-line" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d: string) => shortDate.format(parseISODate(d))}
                  tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis
                  domain={['dataMin - 1', 'dataMax + 1']}
                  tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => num(v, 0)}
                />
                <Tooltip
                  contentStyle={{
                    background: 'var(--color-card)',
                    border: '1px solid var(--color-line)',
                    borderRadius: 12,
                  }}
                  labelFormatter={(d) => fmtDate(parseISODate(String(d)))}
                  formatter={(v, name) => [`${num(Number(v), 1)} kg`, name === 'trend' ? 'Trend' : 'Mért']}
                />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke="var(--color-muted)"
                  strokeWidth={0}
                  dot={{ r: 3, fill: 'var(--color-muted)' }}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="trend"
                  stroke="var(--color-brand-500)"
                  strokeWidth={3}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {q.data?.length === 0 && (
        <EmptyState icon={<Scale className="h-6 w-6" />} title="Még nincs mérésed">
          Rögzítsd a testsúlyodat rendszeresen (pl. reggelente) – a trendvonal kisimítja a napi ingadozást.
        </EmptyState>
      )}

      {q.data && q.data.length > 0 && (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-line">
            {[...q.data].reverse().map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-3">
                <div className="flex-1">
                  <p className="font-medium">{fmtDate(parseISODate(m.date))}</p>
                  <p className="text-sm text-muted">
                    {FIELDS.filter(([k]) => m[k] != null)
                      .map(([k, l, u]) => `${l}: ${num(m[k] as number, 1)} ${u}`)
                      .join(' · ')}
                  </p>
                </div>
                <button
                  className="rounded-xl p-2 text-muted hover:text-red-600"
                  aria-label="Mérés törlése"
                  onClick={() => remove(m.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Új mérés"
        footer={
          <Button block loading={save.isPending} onClick={() => save.mutate()}>
            Mentés
          </Button>
        }
      >
        <div className="space-y-3">
          <Field
            label="Dátum"
            type="date"
            value={date}
            max={todayISO()}
            onChange={(e) => setDate(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-3">
            {FIELDS.map(([k, l, u]) => (
              <Field
                key={k}
                label={l}
                inputMode="decimal"
                suffix={u}
                value={vals[k] ?? ''}
                onChange={(e) => setVals({ ...vals, [k]: e.target.value.replace(/[^\d,.]/g, '') })}
                autoFocus={k === 'weightKg'}
              />
            ))}
          </div>
        </div>
      </Sheet>
    </div>
  );
}
