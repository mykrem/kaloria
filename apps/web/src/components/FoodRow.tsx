import type { FoodDto } from '@kaloria/shared';
import { num } from '../lib/format';
import { MacroLine, SourceBadge } from './food';

export function FoodRow({ f, onClick }: { f: FoodDto; onClick: () => void }) {
  return (
    <li>
      <button
        onClick={onClick}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-black/[.03] dark:hover:bg-white/[.03]"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{f.name}</p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            {f.brand && <span className="truncate">{f.brand}</span>}
            <SourceBadge source={f.source} confidence={f.confidence} />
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
    </li>
  );
}
