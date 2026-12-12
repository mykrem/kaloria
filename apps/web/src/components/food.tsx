import { useMemo } from 'react';
import { BadgeCheck, Bot, Database, Globe, PenLine, ScanLine, ChefHat } from 'lucide-react';
import {
  availableUnits,
  NUTRIENT_KEYS,
  NUTRIENT_LABELS,
  scaleNutrients,
  SOURCE_LABELS,
  toBaseQty,
  type FoodDto,
  type FoodSource,
  type Nutrients,
} from '@kaloria/shared';
import { Badge } from './ui';
import { num, parseNum } from '../lib/format';
import { cn } from '../lib/cn';

const SOURCE_STYLE: Record<
  FoodSource,
  { tone: 'brand' | 'blue' | 'amber' | 'violet' | 'neutral'; icon: typeof Globe }
> = {
  own: { tone: 'neutral', icon: PenLine },
  label: { tone: 'blue', icon: ScanLine },
  off: { tone: 'amber', icon: Globe },
  usda: { tone: 'neutral', icon: Database },
  ai: { tone: 'violet', icon: Bot },
  recipe: { tone: 'brand', icon: ChefHat },
};

export function SourceBadge({ source, confidence }: { source: FoodSource; confidence?: number }) {
  const s = SOURCE_STYLE[source];
  const l = SOURCE_LABELS[source];
  const conf = confidence !== undefined ? ` · megbízhatóság: ${Math.round(confidence * 100)}%` : '';
  return (
    <Badge tone={s.tone} title={`${l.title}${conf}`}>
      <s.icon className="h-3 w-3" aria-hidden />
      {l.label}
    </Badge>
  );
}

/** Ellenőrzött tápérték: felhasználó vitte fel vagy ellenőrizte. */
export function VerifiedBadge() {
  return (
    <Badge tone="brand" title="Ellenőrzött tápérték – felhasználó vitte fel vagy ellenőrizte">
      <BadgeCheck className="h-3 w-3" aria-hidden />
      Ellenőrzött
    </Badge>
  );
}

export function ConfidenceMeter({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const color = pct >= 80 ? 'bg-brand-500' : pct >= 60 ? 'bg-amber-500' : 'bg-red-500';
  return (
    <div className="flex items-center gap-2 text-xs text-muted" title="A modell / forrás bizonyossága">
      <div
        className="h-1.5 w-16 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"
        role="meter"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Bizonyosság"
      >
        <div className={cn('h-full rounded-full', color)} style={{ width: `${pct}%` }} />
      </div>
      {pct}%
    </div>
  );
}

const MACRO_COLORS = { protein: 'text-protein', carbs: 'text-carbs', fat: 'text-fat' } as const;

/** Makrósor teljes nevekkel: 250 kcal  Fehérje 9 g  Szénhidrát 45 g  Zsír 3 g (szükség esetén tördelve) */
export function MacroLine({
  n,
  className,
  kcal = true,
}: {
  n: Nutrients;
  className?: string;
  kcal?: boolean;
}) {
  return (
    <span className={cn('inline-flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 tabular-nums', className)}>
      {kcal && <strong className="whitespace-nowrap font-semibold text-ink">{num(n.kcal)} kcal</strong>}
      {(['protein', 'carbs', 'fat'] as const).map((k) => (
        <span key={k} className="whitespace-nowrap text-muted">
          <span className={MACRO_COLORS[k]}>{NUTRIENT_LABELS[k].label}</span> {num(n[k], 1)} g
        </span>
      ))}
    </span>
  );
}

export function NutrientTable({ n, title }: { n: Nutrients; title: string }) {
  return (
    <table className="w-full text-sm">
      <caption className="pb-1 text-left text-xs font-semibold tracking-wide text-muted">{title}</caption>
      <tbody className="divide-y divide-line">
        {NUTRIENT_KEYS.map((k) => {
          const sub = k === 'sugar' || k === 'satFat';
          return (
            <tr key={k}>
              <th scope="row" className={cn('py-1.5 text-left font-normal', sub ? 'pl-4 text-muted' : '')}>
                {NUTRIENT_LABELS[k].label}
              </th>
              <td className="py-1.5 text-right tabular-nums">
                {n[k] == null
                  ? '–'
                  : `${num(n[k], k === 'kcal' ? 0 : k === 'salt' ? 2 : 1)} ${NUTRIENT_LABELS[k].unit}`}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Mennyiség + egység választó, élő átváltással a bázis egységre. */
export function AmountPicker({
  food,
  amount,
  unit,
  onChange,
}: {
  food: Pick<FoodDto, 'basis' | 'density' | 'servingSize' | 'servingLabel' | 'units'>;
  amount: string;
  unit: string;
  onChange: (amount: string, unit: string) => void;
}) {
  const units = useMemo(() => availableUnits(food), [food]);
  const qty = toBaseQty(parseNum(amount) ?? 0, unit, food);
  const quick = unit === food.basis ? [50, 100, 150, 200] : [0.5, 1, 1.5, 2];
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="amount">
          Mennyiség
        </label>
        <input
          id="amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => onChange(e.target.value.replace(/[^\d,.]/g, ''), unit)}
          className="h-12 w-28 rounded-2xl border border-line bg-card px-4 text-lg font-semibold tabular-nums focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15"
        />
        <label className="sr-only" htmlFor="unit">
          Mértékegység
        </label>
        <select
          id="unit"
          value={unit}
          onChange={(e) => onChange(amount, e.target.value)}
          className="h-12 flex-1 rounded-2xl border border-line bg-card px-3 text-[15px] focus:border-brand-500 focus:outline-none"
        >
          {units.map((u) => {
            const custom = food.units.find((x) => x.unit === u.id);
            const extra =
              u.id === 'adag' && food.servingSize
                ? ` (${num(food.servingSize)} ${food.basis})`
                : custom
                  ? ` (${num(custom.grams)} ${food.basis})`
                  : '';
            return (
              <option key={u.id} value={u.id}>
                {u.label}
                {extra}
              </option>
            );
          })}
        </select>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {quick.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onChange(String(q).replace('.', ','), unit)}
            className="rounded-full border border-line px-3 py-1 text-sm tabular-nums hover:bg-black/5 dark:hover:bg-white/5"
          >
            {num(q, 1)} {units.find((u) => u.id === unit)?.short}
          </button>
        ))}
      </div>
      {qty === null ? (
        <p className="text-sm text-red-600">Ennél az ételnél ez az egység nem értelmezhető.</p>
      ) : (
        unit !== food.basis && (
          <p className="text-sm text-muted">
            = {num(qty)} {food.basis}
          </p>
        )
      )}
    </div>
  );
}

export function useScaled(food: FoodDto | null, amount: string, unit: string) {
  return useMemo(() => {
    if (!food) return null;
    const qty = toBaseQty(parseNum(amount) ?? 0, unit, food);
    return qty === null ? null : { qty, n: scaleNutrients(food, qty) };
  }, [food, amount, unit]);
}
