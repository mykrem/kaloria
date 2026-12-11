import { num } from '../lib/format';
import { cn } from '../lib/cn';

/** Kalóriagyűrű: elfogyasztott / cél, a maradék középen. */
export function CalorieRing({
  eaten,
  goal,
  size = 168,
}: {
  eaten: number;
  goal: number | null;
  size?: number;
}) {
  const stroke = 14;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const ratio = goal ? Math.min(eaten / goal, 1) : 0;
  const over = goal ? eaten > goal : false;
  const remaining = goal ? Math.round(goal - eaten) : null;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          className="stroke-black/[.06] dark:stroke-white/10"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - ratio)}
          className={cn(
            'transition-[stroke-dashoffset] duration-700 ease-out',
            over ? 'stroke-red-500' : 'stroke-brand-500',
          )}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {remaining !== null ? (
          <>
            <span
              className={cn(
                'text-3xl font-semibold tabular-nums tracking-tight',
                over && 'text-red-600 dark:text-red-400',
              )}
            >
              {num(Math.abs(remaining))}
            </span>
            <span className="text-xs text-muted">{over ? 'kcal túllépés' : 'kcal maradt'}</span>
          </>
        ) : (
          <>
            <span className="text-3xl font-semibold tabular-nums">{num(eaten)}</span>
            <span className="text-xs text-muted">kcal</span>
          </>
        )}
      </div>
      <span className="sr-only">
        {goal ? `${num(eaten)} kcal a ${num(goal)} kcal célból` : `${num(eaten)} kcal, nincs beállított cél`}
      </span>
    </div>
  );
}

export function MacroBar({
  label,
  value,
  goal,
  color,
  unit = 'g',
}: {
  label: string;
  value: number;
  goal: number | null | undefined;
  color: string;
  unit?: string;
}) {
  const pct = goal ? Math.min((value / goal) * 100, 100) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-muted">
          <span className="text-ink">{num(value)}</span>
          {goal ? ` / ${num(goal)}` : ''} {unit}
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-black/[.06] dark:bg-white/10"
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(value)}
        aria-valuemax={goal ? Math.round(goal) : undefined}
      >
        <div
          className={cn('h-full rounded-full transition-[width] duration-700 ease-out', color)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
