import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Heart, Pencil } from 'lucide-react';
import { Link } from 'react-router';
import type { FoodDto } from '@kaloria/shared';
import { Button, Sheet } from './ui';
import { AmountPicker, ConfidenceMeter, MacroLine, NutrientTable, SourceBadge, useScaled } from './food';
import { api, errorMessage } from '../lib/api';
import { useToast } from './toast';
import { BarcodeView } from './BarcodeView';
import { useMe } from '../auth/useAuth';
import { num } from '../lib/format';
import { cn } from '../lib/cn';

export interface AddPayload {
  food: FoodDto;
  amount: number;
  unit: string;
  qty: number;
}

/** Élelmiszer részletei, mennyiségválasztóval. Az `onAdd` adja a fő műveletet (pl. naplóba). */
export function FoodSheet({
  food,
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
  const [amount, setAmount] = useState('100');
  const [unit, setUnit] = useState('g');
  const [fav, setFav] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!food) return;
    if (initialAmount !== undefined && initialUnit) {
      setAmount(String(initialAmount).replace('.', ','));
      setUnit(initialUnit);
    } else if (food.servingSize) {
      setAmount('1');
      setUnit('adag');
    } else if (food.units[0]) {
      setAmount('1');
      setUnit(food.units[0].unit);
    } else {
      setAmount('100');
      setUnit(food.basis);
    }
    setFav(Boolean(food.favorite));
  }, [food, initialAmount, initialUnit]);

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
              <div className="flex flex-wrap items-center gap-2">
                <SourceBadge source={food.source} confidence={food.confidence} />
                <ConfidenceMeter value={food.confidence} />
              </div>
            </div>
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
        </div>
      )}
    </Sheet>
  );
}
