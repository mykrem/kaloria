import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Flag, Heart, Pencil, ShieldCheck } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { defaultPortion, needsVerification, type FoodDto } from '@kaloria/shared';
import { Button, Sheet } from './ui';
import {
  AmountPicker,
  ConfidenceMeter,
  MacroLine,
  NutrientTable,
  SourceBadge,
  useScaled,
  VerifiedBadge,
} from './food';
import { api, errorMessage } from '../lib/api';
import { useToast } from './toast';
import { BarcodeView } from './BarcodeView';
import { PortionHelper } from './PortionHelper';
import { ReportFoodSheet } from './ReportFoodSheet';
import { useMe } from '../auth/useAuth';
import { num } from '../lib/format';
import { cn } from '../lib/cn';

export interface AddPayload {
  food: FoodDto;
  amount: number;
  unit: string;
  qty: number;
  /** a találati lista „+” gombjáról (alapmennyiséggel, a lap megnyitása nélkül) */
  quick?: boolean;
}

/** Élelmiszer részletei, mennyiségválasztóval. Az `onAdd` adja a fő műveletet (pl. naplóba). */
export function FoodSheet({
  food: foodProp,
  onClose,
  onAdd,
  addLabel = 'Hozzáadás a naplóhoz',
  initialAmount,
  initialUnit,
  extra,
}: {
  food: FoodDto | null;
  onClose: () => void;
  onAdd?: (p: AddPayload) => Promise<void> | void;
  addLabel?: string;
  initialAmount?: number;
  initialUnit?: string;
  extra?: ReactNode;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const isAdmin = useMe().data?.role === 'admin';
  const location = useLocation();
  const [amount, setAmount] = useState('100');
  const [unit, setUnit] = useState('g');
  const [fav, setFav] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(false);
  // az adagbecslőben mentett új egység után a frissített étel
  const [updated, setUpdated] = useState<FoodDto | null>(null);
  const food = updated && foodProp && updated.id === foodProp.id ? updated : foodProp;

  useEffect(() => {
    const food = foodProp;
    if (!food) return;
    if (initialAmount !== undefined && initialUnit) {
      setAmount(String(initialAmount).replace('.', ','));
      setUnit(initialUnit);
    } else {
      const p = defaultPortion(food);
      setAmount(String(p.amount).replace('.', ','));
      setUnit(p.unit);
    }
    setFav(Boolean(food.favorite));
  }, [foodProp, initialAmount, initialUnit]);

  const scaled = useScaled(food, amount, unit);

  const favMut = useMutation({
    mutationFn: (on: boolean) =>
      api(`/foods/${food!.id}/favorite`, on ? { method: 'PUT', body: {} } : { method: 'DELETE' }),
    onMutate: (on) => setFav(on),
    onError: (e, on) => {
      setFav(!on);
      toast(errorMessage(e), 'error');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['favorites'] }),
  });

  return (
    <Sheet
      open={!!food}
      onClose={onClose}
      title={food?.name ?? ''}
      footer={
        onAdd && (
          <Button
            block
            size="lg"
            loading={busy}
            disabled={!scaled || scaled.qty <= 0}
            onClick={async () => {
              if (!food || !scaled) return;
              setBusy(true);
              try {
                await onAdd({ food, amount: Number(amount.replace(',', '.')), unit, qty: scaled.qty });
              } finally {
                setBusy(false);
              }
            }}
          >
            {addLabel}
            {scaled && <span className="font-normal opacity-80">· {num(scaled.n.kcal)} kcal</span>}
          </Button>
        )
      }
    >
      {food && (
        <div className="space-y-5">
          <div className="flex items-start gap-3">
            {food.imageUrl && (
              <img
                src={food.imageUrl}
                alt=""
                className="h-16 w-16 shrink-0 rounded-2xl border border-line object-cover"
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              {food.brand && <p className="text-sm text-muted">{food.brand}</p>}
              {food.preparation && (
                <p className="text-sm" data-testid="food-preparation">
                  <span className="text-muted">Elkészítés:</span> {food.preparation}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {food.verified && food.source !== 'recipe' && <VerifiedBadge />}
                <SourceBadge source={food.source} confidence={food.confidence} />
                {!food.verified && <ConfidenceMeter value={food.confidence} />}
              </div>
            </div>
            {!food.id.startsWith('ext-') && (
              <button
                onClick={() => favMut.mutate(!fav)}
                className={cn(
                  'rounded-full p-2.5 transition',
                  fav ? 'text-red-500' : 'text-muted hover:bg-black/5',
                )}
                aria-pressed={fav}
                aria-label={fav ? 'Eltávolítás a kedvencek közül' : 'Kedvencekhez adás'}
              >
                <Heart className={cn('h-5 w-5', fav && 'fill-current')} />
              </button>
            )}
            {(food.mine || isAdmin) && (
              <Link
                to={`/elelmiszer/${food.id}/szerkesztes`}
                className="rounded-full p-2.5 text-muted hover:bg-black/5"
                aria-label="Szerkesztés"
              >
                <Pencil className="h-5 w-5" />
              </Link>
            )}
          </div>

          {needsVerification(food) && (
            <Link
              to={`/elelmiszer/ellenorzes/${food.id}?vissza=${encodeURIComponent(location.pathname + location.search)}`}
              className="flex items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40"
            >
              <ShieldCheck className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
              <span className="flex-1">
                <span className="block font-medium">Nem ellenőrzött tápérték</span>
                <span className="block text-muted">
                  Ellenőrizd a címke alapján, és mentsd a saját adatbázisba.
                </span>
              </span>
              <span className="font-medium text-brand-700 dark:text-brand-300">Ellenőrzés</span>
            </Link>
          )}

          {food.barcode && <BarcodeView code={food.barcode} />}

          {onAdd && (
            <AmountPicker
              food={food}
              amount={amount}
              unit={unit}
              onChange={(a, u) => {
                setAmount(a);
                setUnit(u);
              }}
            />
          )}

          {onAdd && (
            <PortionHelper
              food={food}
              onApply={(a, u) => {
                setAmount(String(a).replace('.', ','));
                setUnit(u);
              }}
              onFoodUpdate={(f, a, u) => {
                setUpdated(f);
                setAmount(String(a).replace('.', ','));
                setUnit(u);
              }}
            />
          )}

          {scaled && onAdd && (
            <div className="rounded-2xl bg-surface p-3 text-sm">
              <MacroLine n={scaled.n} />
            </div>
          )}

          {extra}

          <NutrientTable n={food} title={`100 ${food.basis}-ban`} />

          {food.ingredients && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Összetevők</summary>
              <p className="mt-2 leading-relaxed text-muted">{food.ingredients}</p>
            </details>
          )}
          {food.allergens && (
            <p className="text-sm">
              <span className="font-medium">Allergének:</span>{' '}
              <span className="text-muted">{food.allergens}</span>
            </p>
          )}
          {food.source === 'off' && (
            <p className="text-xs text-muted">
              Adatforrás: Open Food Facts (ODbL licenc) – a közösség által feltöltött adat, ellenőrizd a
              címkén.
            </p>
          )}
          {food.source === 'usda' && <p className="text-xs text-muted">Adatforrás: USDA FoodData Central.</p>}
          {!food.id.startsWith('ext-') && (
            <button
              type="button"
              onClick={() => setReport(true)}
              className="flex items-center gap-1.5 text-sm text-muted underline-offset-2 hover:underline"
            >
              <Flag className="h-3.5 w-3.5" aria-hidden /> Hibás adat jelzése
            </button>
          )}
        </div>
      )}
      <ReportFoodSheet food={report ? food : null} onClose={() => setReport(false)} />
    </Sheet>
  );
}
