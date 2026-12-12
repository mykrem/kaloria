import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiStatus, FoodDto, TemplateDto } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { useToast } from './toast';
import { Clock, DatabaseZap, Heart, Mic, Plus, Sparkles, TrendingUp } from 'lucide-react';
import { useFavorites, useRecent, useTop, type QuickItem } from '../lib/diary';
import { Button, Card, Skeleton } from './ui';
import { FoodRow } from './FoodRow';
import { TemplateList } from './TemplateList';
import { cn } from '../lib/cn';

type Tab = 'top' | 'recent' | 'fav';

/** Üres keresőmezőnél: AI-rögzítés, top / legutóbbi / kedvenc ételek, és új étel felvétele az adatbázisba. */
export function QuickLists({
  open,
  onQuickAdd,
  onAi,
  onLogTemplate,
  addToDb = false,
}: {
  open: (f: QuickItem['food'], last?: QuickItem['last']) => void;
  /** „+”: azonnali hozzáadás a legutóbbi (vagy alap) mennyiséggel */
  onQuickAdd?: (f: QuickItem['food'], last?: QuickItem['last']) => void;
  onAi?: () => void;
  /** mentett menü rögzítése (ha meg van adva, a menük listája is látszik) */
  onLogTemplate?: (t: TemplateDto) => Promise<void>;
  addToDb?: boolean;
}) {
  const top = useTop();
  const recent = useRecent();
  const favs = useFavorites();
  const [tab, setTab] = useState<Tab>('top');
  const list = tab === 'top' ? top : tab === 'recent' ? recent : favs;
  return (
    <div className="space-y-3">
      {onAi && (
        <button
          onClick={onAi}
          className="flex w-full items-center gap-3 rounded-[var(--radius-card)] bg-gradient-to-br from-brand-900 to-brand-700 p-4 text-left text-white shadow-sm dark:from-brand-700 dark:to-brand-900"
        >
          <Sparkles className="h-6 w-6 shrink-0" aria-hidden />
          <span className="flex-1">
            <span className="block font-semibold">Írd le, mit ettél</span>
            <span className="block text-sm opacity-80">
              AI-rögzítés gépelve vagy diktálva – az adatbázisból számol
            </span>
          </span>
          <Mic className="h-5 w-5 opacity-80" aria-hidden />
        </button>
      )}
      {onLogTemplate && <TemplateList onLog={onLogTemplate} />}
      <div className="flex gap-1 rounded-2xl bg-black/5 p-1 dark:bg-white/5" role="tablist">
        {(
          [
            ['top', 'Top ételeim', TrendingUp],
            ['recent', 'Legutóbbiak', Clock],
            ['fav', 'Kedvencek', Heart],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-medium transition',
              tab === id ? 'bg-card shadow-sm' : 'text-muted',
            )}
          >
            <Icon className="h-4 w-4" aria-hidden /> {label}
          </button>
        ))}
      </div>
      <Card className="overflow-hidden p-0" data-testid="quick-list">
        {list.isLoading && <Skeleton className="m-4 h-10" />}
        {(list.isError || list.fetchStatus === 'paused') && !list.data && (
          <p className="p-4 text-sm text-muted">Offline módban ez a lista nem érhető el.</p>
        )}
        {list.data?.length === 0 && (
          <p className="p-4 text-sm text-muted">
            {tab === 'fav'
              ? 'Még nincs kedvenced – jelöld szívvel az adatlapon.'
              : 'Még nincs rögzített étel – keress rá, vagy használd az AI-rögzítést.'}
          </p>
        )}
        <ul className="divide-y divide-line">
          {list.data?.map((it) => (
            <FoodRow
              key={it.food.id}
              f={it.food}
              onClick={() => open(it.food, it.last)}
              onQuickAdd={onQuickAdd && (() => onQuickAdd(it.food, it.last))}
            />
          ))}
        </ul>
      </Card>
      {addToDb && (
        <Card className="space-y-3">
          <div className="flex items-start gap-3">
            <DatabaseZap className="mt-0.5 h-5 w-5 shrink-0 text-brand-700 dark:text-brand-300" aria-hidden />
            <div>
              <p className="font-medium">Hiányzik egy étel?</p>
              <p className="text-sm text-muted">
                Add hozzá – a tápérték-táblázat képről is beolvasható. Általános, vonalkód nélküli ételhez
                (pl. banán, natúr csirkemell) az AI is elkészíti. Mindenki megtalálja majd.
              </p>
            </div>
          </div>
          <Link
            to="/elelmiszer/uj"
            className="inline-flex items-center gap-1.5 rounded-full border border-line px-3.5 py-2 text-sm font-medium"
          >
            <Plus className="h-4 w-4" aria-hidden /> Új étel hozzáadása
          </Link>
          <AiFoodGenerator onCreated={(f) => open(f, null)} />
        </Card>
      )}
    </div>
  );
}

/** Név alapú AI-étel a „Hiányzik egy étel?” kártyán. Ha már van ilyen nevű (kis-/nagybetű, ékezet nélkül), azt nyitja meg. */
function AiFoodGenerator({ onCreated }: { onCreated: (f: FoodDto) => void }) {
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  if (!status.data?.configured) return null;
  async function submit() {
    setBusy(true);
    try {
      const r = await api<{ food: FoodDto; existing: boolean }>('/foods/generate', {
        body: { name: name.trim() },
      });
      toast(
        r.existing ? `Már van ilyen étel: ${r.food.name}` : `AI-étel létrehozva: ${r.food.name}`,
        'success',
      );
      setName('');
      void qc.invalidateQueries({ queryKey: ['search'] });
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
      onCreated(r.food);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="flex gap-2 border-t border-line pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length >= 2) void submit();
      }}
    >
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Étel neve, pl. Banán"
        aria-label="AI-étel neve"
        maxLength={80}
        className="h-11 min-w-0 flex-1 rounded-2xl border border-line bg-card px-4 text-[16px] focus:border-brand-500 focus:outline-none"
      />
      <Button
        type="submit"
        variant="secondary"
        icon={<Sparkles className="h-4 w-4 text-violet-600" />}
        loading={busy}
        disabled={name.trim().length < 2}
      >
        AI-étel
      </Button>
    </form>
  );
}
