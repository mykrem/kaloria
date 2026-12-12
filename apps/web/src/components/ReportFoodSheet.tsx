import { useState } from 'react';
import type { FoodDto } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { Alert, Button, Sheet } from './ui';
import { useToast } from './toast';

const PRESETS = ['Hibás a kalória', 'Hibás a makró', 'Rossz a név / márka', 'Duplikált tétel'];

/** Hibás adat jelzése egy ételnél – az admin ellenőrzési sorába kerül. */
export function ReportFoodSheet({ food, onClose }: { food: FoodDto | null; onClose: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!food) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/foods/${food.id}/report`, { body: { message: text.trim() } });
      toast('Köszönjük, a jelzést az admin megkapta.', 'success');
      setText('');
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={!!food}
      onClose={onClose}
      title="Hibás adat jelzése"
      footer={
        <Button block loading={busy} disabled={text.trim().length < 3} onClick={() => void send()}>
          Jelzés küldése
        </Button>
      }
    >
      {food && (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            {food.name}
            {food.brand ? ` (${food.brand})` : ''} – írd le, mi nem stimmel. Ha tudod, add meg a helyes
            értéket is (pl. a címke szerint).
          </p>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setText((t) => (t ? `${t}; ${p}` : p))}
                className="rounded-full border border-line px-3 py-1 text-sm hover:bg-black/5 dark:hover:bg-white/5"
              >
                {p}
              </button>
            ))}
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="A hiba leírása"
            rows={4}
            maxLength={1000}
            placeholder="pl. A címkén 100 g-ban 389 kcal szerepel, itt 289."
            className="w-full rounded-2xl border border-line bg-card p-3 text-[16px] focus:border-brand-500 focus:outline-none"
          />
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      )}
    </Sheet>
  );
}
