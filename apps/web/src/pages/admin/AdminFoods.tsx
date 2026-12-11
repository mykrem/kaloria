import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Combine, Pencil, Search as SearchIcon, X } from 'lucide-react';
import { SOURCE_LABELS, type FoodSource } from '@kaloria/shared';
import { api, errorMessage } from '../../lib/api';
import { num } from '../../lib/format';
import { cn } from '../../lib/cn';
import { Button, Card, Sheet, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';

interface AdminFood {
  id: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  source: FoodSource;
  basis: 'g' | 'ml';
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  shared: boolean;
  owner: string | null;
  uses: number;
}
interface ListResp {
  items: AdminFood[];
  total: number;
  page: number;
  hasMore: boolean;
}

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

/** Admin: a helyi élelmiszer-adatbázis szerkesztése és a duplikátumok összevonása. */
export function AdminFoodsSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [scope, setScope] = useState<'user' | 'all'>('user');
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<Map<string, AdminFood>>(new Map());
  const [mergeOpen, setMergeOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['admin', 'foods', dq, scope, page],
    queryFn: () => api<ListResp>(`/admin/foods?scope=${scope}&page=${page}&q=${encodeURIComponent(dq)}`),
    placeholderData: keepPreviousData,
  });

  const merge = useMutation({
    mutationFn: (b: { targetId: string; sourceIds: string[] }) =>
      api<{ merged: number; entries: number }>('/admin/foods/merge', { body: b }),
    onSuccess: (r) => {
      toast(`${r.merged} tétel összevonva, ${r.entries} naplóbejegyzés áthelyezve.`, 'success');
      setSel(new Map());
      setMergeOpen(false);
      void qc.invalidateQueries({ queryKey: ['admin', 'foods'] });
      void qc.invalidateQueries({ queryKey: ['recent'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const toggle = (f: AdminFood) =>
    setSel((m) => {
      const n = new Map(m);
      if (n.has(f.id)) n.delete(f.id);
      else n.set(f.id, f);
      return n;
    });
  const selected = [...sel.values()];

  return (
    <Card className="space-y-3 p-0" data-testid="admin-foods">
      <div className="space-y-2 px-4 pt-4">
        <label className="relative block">
          <span className="sr-only">Élelmiszer keresése</span>
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder="Név vagy vonalkód…"
            className="h-11 w-full rounded-2xl border border-line bg-card pl-10 pr-3 text-[16px] focus:border-brand-500 focus:outline-none"
          />
        </label>
        <div
          className="flex items-center gap-1 rounded-2xl bg-black/5 p-1 text-sm dark:bg-white/5"
          role="tablist"
        >
          {(
            [
              ['user', 'Felhasználói tételek'],
              ['all', 'Teljes adatbázis'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={scope === id}
              onClick={() => {
                setScope(id);
                setPage(0);
              }}
              className={cn(
                'flex-1 rounded-xl py-1.5 font-medium',
                scope === id ? 'bg-card shadow-sm' : 'text-muted',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted">
          {list.data ? `${list.data.total} tétel` : ' '} · Jelölj ki legalább kettőt az összevonáshoz; a
          ceruzával szerkesztheted.
        </p>
      </div>

      {list.isLoading && <Skeleton className="mx-4 h-24" />}
      <ul className="divide-y divide-line border-t border-line">
        {list.data?.items.map((f) => (
          <li key={f.id} className="flex items-center gap-3 px-4 py-2.5">
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0 accent-brand-600"
              checked={sel.has(f.id)}
              onChange={() => toggle(f)}
              aria-label={`${f.name} kijelölése`}
              disabled={f.source === 'recipe'}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">
                {f.name}
                {f.brand && <span className="font-normal text-muted"> · {f.brand}</span>}
              </p>
              <p className="flex flex-wrap gap-x-2 text-xs text-muted tabular-nums">
                <span>{SOURCE_LABELS[f.source].label}</span>
                <span>
                  {num(f.kcal)} kcal/100 {f.basis}
                </span>
                {f.barcode && <span className="font-mono">{f.barcode}</span>}
                {f.owner && <span>@{f.owner}</span>}
                <span>{f.uses} naplóban</span>
                {!f.shared && <span>privát</span>}
              </p>
            </div>
            <Link
              to={`/elelmiszer/${f.id}/szerkesztes`}
              className="rounded-full p-2 text-muted hover:bg-black/5 dark:hover:bg-white/10"
              aria-label={`${f.name} szerkesztése`}
            >
              <Pencil className="h-4 w-4" />
            </Link>
          </li>
        ))}
        {list.data?.items.length === 0 && <li className="px-4 py-4 text-sm text-muted">Nincs találat.</li>}
      </ul>
      {list.data && (page > 0 || list.data.hasMore) && (
        <div className="flex justify-between px-4">
          <Button variant="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Előző
          </Button>
          <Button variant="ghost" disabled={!list.data.hasMore} onClick={() => setPage((p) => p + 1)}>
            Következő
          </Button>
        </div>
      )}

      {selected.length > 0 && (
        <div className="flex items-center gap-2 border-t border-line px-4 py-3">
          <span className="flex-1 text-sm">{selected.length} kijelölve</span>
          <Button variant="ghost" icon={<X className="h-4 w-4" />} onClick={() => setSel(new Map())}>
            Törlés
          </Button>
          <Button
            icon={<Combine className="h-4 w-4" />}
            disabled={selected.length < 2}
            onClick={() => {
              setTarget([...selected].sort((a, b) => b.uses - a.uses)[0]!.id);
              setMergeOpen(true);
            }}
          >
            Összevonás
          </Button>
        </div>
      )}
      <div className="pb-1" />

      <Sheet
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title="Összevonás"
        footer={
          <Button
            className="w-full"
            loading={merge.isPending}
            disabled={!target}
            onClick={() =>
              merge.mutate({
                targetId: target!,
                sourceIds: selected.filter((f) => f.id !== target).map((f) => f.id),
              })
            }
          >
            {selected.length} tétel összevonása
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Melyik maradjon meg? A többi törlődik; a naplóbejegyzéseik, receptjeik, kedvenceik és
            mértékegységeik erre kerülnek át. Ez nem vonható vissza.
          </p>
          <fieldset className="space-y-2">
            <legend className="sr-only">Megmaradó tétel</legend>
            {selected.map((f) => (
              <label
                key={f.id}
                className={cn(
                  'flex items-start gap-3 rounded-2xl border p-3',
                  target === f.id ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : 'border-line',
                )}
              >
                <input
                  type="radio"
                  name="merge-target"
                  className="mt-1 h-4 w-4 accent-brand-600"
                  checked={target === f.id}
                  onChange={() => setTarget(f.id)}
                />
                <span className="min-w-0 text-sm">
                  <span className="block font-medium">{f.name}</span>
                  <span className="block text-muted tabular-nums">
                    {SOURCE_LABELS[f.source].label} · {num(f.kcal)} kcal · Fehérje {num(f.protein, 1)} g ·
                    Szénhidrát {num(f.carbs, 1)} g · Zsír {num(f.fat, 1)} g · {f.uses} naplóban
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      </Sheet>
    </Card>
  );
}
