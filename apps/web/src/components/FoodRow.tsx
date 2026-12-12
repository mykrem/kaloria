import { Plus } from 'lucide-react';
import type { FoodDto } from '@kaloria/shared';
import { num } from '../lib/format';
import { MacroLine, SourceBadge, VerifiedBadge } from './food';

export function FoodRow({
  f,
  onClick,
  onQuickAdd,
}: {
  f: FoodDto;
  onClick: () => void;
  /** gyors hozzáadás az alapmennyiséggel (adag / darab / 100 g) */
  onQuickAdd?: () => void;
}) {
  return (
    <li className="flex items-center">
      <button
        onClick={onClick}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2 text-left transition hover:bg-black/[.03] dark:hover:bg-white/[.03]"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{f.name}</p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            {f.brand && <span className="truncate">{f.brand}</span>}
            {f.verified && f.source !== 'recipe' ? (
              <VerifiedBadge />
            ) : (
              <SourceBadge source={f.source} confidence={f.confidence} />
            )}
          </p>
          <MacroLine n={f} kcal={false} className="mt-0.5 text-xs" />
        </div>
        <div className="shrink-0 text-right text-sm">
          <span>
            <strong className="font-semibold">{num(f.kcal)}</strong>
            <span className="text-muted"> kcal</span>
          </span>
          <span className="block text-xs text-muted">/100 {f.basis}</span>
        </div>
      </button>
      {onQuickAdd && (
        <button
          onClick={onQuickAdd}
          aria-label={`Gyors hozzáadás: ${f.name}`}
          className="mr-3 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-800 transition hover:bg-brand-200 active:scale-95 dark:bg-brand-900/60 dark:text-brand-200"
        >
          <Plus className="h-5 w-5" />
        </button>
      )}
    </li>
  );
}

/** A gyors hozzáadás alapmennyisége – ugyanaz, amivel a részletek lap is nyílik. */
export function defaultPortion(f: FoodDto): { amount: number; unit: string } {
  if (f.servingSize) return { amount: 1, unit: 'adag' };
  if (f.units[0]) return { amount: 1, unit: f.units[0].unit };
  return { amount: 100, unit: f.basis };
}
