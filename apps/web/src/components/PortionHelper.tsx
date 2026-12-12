import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ruler, Sparkles } from 'lucide-react';
import type { AiStatus, FoodDto, PortionEstimate } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { num } from '../lib/format';
import { Alert, Button } from './ui';
import { useToast } from './toast';

const EXAMPLES = ['1 szelet', '1 db', '1 marék', '1 evőkanál'];

/**
 * AI-adagbecslés: „1 vékony szelet”, „egy marék” → mennyiség g-ban / ml-ben. Az eredmény a mennyiségválasztóba
 * tölthető, vagy (helyi ételnél) egyedi egységként menthető, így legközelebb a listából választható.
 */
export function PortionHelper({
  food,
  onApply,
  onFoodUpdate,
}: {
  food: FoodDto;
  onApply: (amount: number, unit: string) => void;
  /** az egység mentése után a frissített étel (az új egységgel) */
  onFoodUpdate?: (food: FoodDto, amount: number, unit: string) => void;
}) {
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [est, setEst] = useState<(PortionEstimate & { for: string }) | null>(null);
  if (!status.data?.configured) return null;
  const canSave = !food.id.startsWith('ext-') && food.source !== 'recipe' && Boolean(onFoodUpdate);
  const current = est?.for === food.id ? est : null;

  async function estimate(description: string) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ estimate: PortionEstimate }>('/ai/portion', {
        body: {
          name: [food.name, food.brand].filter(Boolean).join(' – '),
          basis: food.basis,
          description,
        },
      });
      setEst({ ...r.estimate, for: food.id });
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveUnit(p: PortionEstimate) {
    setSaving(true);
    try {
      const r = await api<{ food: FoodDto }>(`/foods/${food.id}/units`, {
        body: { unit: p.unit, grams: p.perUnit },
      });
      const saved = r.food.units.find((u) => Math.abs(u.grams - p.perUnit) < 0.05) ?? null;
      toast(`Mentve: 1 ${saved?.unit ?? p.unit} = ${num(p.perUnit)} ${food.basis}`, 'success');
      void qc.invalidateQueries({ queryKey: ['search'] });
      void qc.invalidateQueries({ queryKey: ['food', food.id] });
      if (saved) onFoodUpdate?.(r.food, p.count, saved.unit);
      else onApply(p.quantity, food.basis);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="rounded-2xl border border-line p-3" data-testid="portion-helper">
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
        <Ruler className="h-4 w-4 text-violet-600" aria-hidden />
        Mennyi egy adag? – AI-adagbecslés
      </summary>
      <div className="mt-3 space-y-3">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) void estimate(text.trim());
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="pl. 2 vékony szelet"
            aria-label="Adag leírása"
            maxLength={120}
            className="h-11 min-w-0 flex-1 rounded-2xl border border-line bg-card px-4 text-[16px] focus:border-brand-500 focus:outline-none"
          />
          <Button
            type="submit"
            variant="secondary"
            loading={busy}
            disabled={!text.trim()}
            icon={<Sparkles className="h-4 w-4 text-violet-600" />}
          >
            Becslés
          </Button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map((x) => (
            <button
              key={x}
              type="button"
              disabled={busy}
              onClick={() => {
                setText(x);
                void estimate(x);
              }}
              className="rounded-full border border-line px-3 py-1 text-sm hover:bg-black/5 dark:hover:bg-white/5"
            >
              {x}
            </button>
          ))}
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        {current && (
          <div className="space-y-2 rounded-2xl bg-surface p-3 text-sm" data-testid="portion-result">
            <p>
              <strong className="font-semibold tabular-nums">
                {num(current.count, 1)} {current.unit} ≈ {num(current.quantity)} {food.basis}
              </strong>
              {current.count !== 1 && (
                <span className="text-muted">
                  {' '}
                  (1 {current.unit} ≈ {num(current.perUnit)} {food.basis})
                </span>
              )}
            </p>
            {current.note && <p className="text-muted">{current.note}</p>}
            <p className="text-xs text-muted">AI-becslés – ha van konyhamérleged, az pontosabb.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => onApply(current.quantity, food.basis)}>
                Használom ({num(current.quantity)} {food.basis})
              </Button>
              {canSave && (
                <Button size="sm" variant="secondary" loading={saving} onClick={() => void saveUnit(current)}>
                  Mentés egységként
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
