import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BadgeCheck,
  Combine,
  Download,
  Pencil,
  Search as SearchIcon,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { SOURCE_LABELS, todayISO, type FoodSource, type FoodsExport } from '@kaloria/shared';
import { api, errorMessage } from '../../lib/api';
import { num } from '../../lib/format';
import { cn } from '../../lib/cn';
import { Alert, Badge, Button, Card, PageHeader, Sheet, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';
import { DuplicatesCard, ReportsCard } from './AdminFoodsExtras';
import { AiFoodWizard } from '../../components/AiFoodWizard';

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
  verified: boolean;
  owner: string | null;
  uses: number;
}
interface ListResp {
  items: AdminFood[];
  total: number;
  page: number;
  hasMore: boolean;
}
interface ImportResult {
  created: number;
  updated: number;
  failed: { index: number; name: string | null; error: string }[];
  failedCount: number;
}
type Scope = 'user' | 'ai' | 'all';
const SCOPES: [Scope, string][] = [
  ['user', 'Felhasználói'],
  ['ai', 'AI ételek'],
  ['all', 'Mind'],
];

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Admin → Ételadatbázis: böngészés, szerkesztés, törlés (soronként és tömegesen), összevonás,
 * ellenőrzöttnek jelölés, JSON export/import. Törlés után a lista marad, ahol volt.
 */
export function AdminFoodsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [scope, setScope] = useState<Scope>('user');
  const [pending, setPending] = useState(false);
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<Map<string, AdminFood>>(new Map());
  const [mergeOpen, setMergeOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<AdminFood[] | null>(null);
  const [genName, setGenName] = useState('');
  const [wizard, setWizard] = useState<string | null>(null);
  const [imported, setImported] = useState<ImportResult | null>(null);

  const list = useQuery({
    queryKey: ['admin', 'foods', dq, scope, pending, page],
    queryFn: () =>
      api<ListResp>(
        `/admin/foods?scope=${scope}&pending=${pending ? 1 : 0}&page=${page}&q=${encodeURIComponent(dq)}`,
      ),
    placeholderData: keepPreviousData,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin', 'foods'] });
    void qc.invalidateQueries({ queryKey: ['search'] });
    void qc.invalidateQueries({ queryKey: ['recent'] });
  };
  const onErr = (e: unknown) => toast(errorMessage(e), 'error');

  const merge = useMutation({
    mutationFn: (b: { targetId: string; sourceIds: string[] }) =>
      api<{ merged: number; entries: number }>('/admin/foods/merge', { body: b }),
    onSuccess: (r) => {
      toast(`${r.merged} tétel összevonva, ${r.entries} naplóbejegyzés áthelyezve.`, 'success');
      setSel(new Map());
      setMergeOpen(false);
      refresh();
    },
    onError: onErr,
  });
  const remove = useMutation({
    mutationFn: (ids: string[]) =>
      api<{ deleted: number; skipped: { id: string; name: string }[] }>('/admin/foods/delete', {
        body: { ids },
      }),
    onSuccess: (r, ids) => {
      setToDelete(null);
      setSel((m) => {
        const n = new Map(m);
        for (const id of ids) if (!r.skipped.some((x) => x.id === id)) n.delete(id);
        return n;
      });
      toast(
        r.skipped.length
          ? `${r.deleted} törölve; ${r.skipped.length} kimaradt, mert receptben szerepel (${r.skipped
              .slice(0, 3)
              .map((x) => x.name)
              .join(', ')}${r.skipped.length > 3 ? '…' : ''}).`
          : `${r.deleted} tétel törölve.`,
        r.skipped.length ? 'info' : 'success',
      );
      // ha az oldal kiürült, visszalépünk egyet – a fül és a szűrő marad
      if (list.data && r.deleted >= list.data.items.length && page > 0) setPage((p) => p - 1);
      refresh();
    },
    onError: onErr,
  });
  const markVerified = useMutation({
    mutationFn: (ids: string[]) =>
      api<{ updated: number }>('/admin/foods/update', { body: { ids, set: { verified: true } } }),
    onSuccess: (r) => {
      toast(`${r.updated} tétel ellenőrzöttnek jelölve.`);
      setSel(new Map());
      refresh();
    },
    onError: onErr,
  });
  const exportJson = useMutation({
    mutationFn: (ids?: string[]) =>
      api<FoodsExport>('/admin/foods/export', { body: ids ? { ids } : { scope, pending, q: dq } }),
    onSuccess: (r) => {
      download(`kaloria-etelek-${todayISO()}.json`, r);
      toast(`${r.items.length} tétel exportálva.`);
    },
    onError: onErr,
  });
  const importJson = useMutation({
    mutationFn: async (file: File) => {
      let body: unknown;
      try {
        body = JSON.parse(await file.text());
      } catch {
        throw new Error('A fájl nem érvényes JSON.');
      }
      return api<ImportResult>('/admin/foods/import', { body });
    },
    onSuccess: (r) => {
      setImported(r);
      refresh();
    },
    onError: onErr,
  });

  const toggle = (f: AdminFood) =>
    setSel((m) => {
      const n = new Map(m);
      if (n.has(f.id)) n.delete(f.id);
      else n.set(f.id, f);
      return n;
    });
  const selected = [...sel.values()];
  const pageItems = (list.data?.items ?? []).filter((f) => f.source !== 'recipe');
  const allOnPage = pageItems.length > 0 && pageItems.every((f) => sel.has(f.id));

  return (
    <div className="space-y-4 pb-24">
      <PageHeader
        title="Ételadatbázis"
        subtitle={list.data ? `${num(list.data.total)} tétel` : 'Szerkesztés, összevonás, import/export'}
        back="/admin"
      />

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          icon={<Download className="h-4 w-4" />}
          loading={exportJson.isPending && !selected.length}
          onClick={() => exportJson.mutate(undefined)}
        >
          Export (JSON)
        </Button>
        <Button
          variant="secondary"
          size="sm"
          icon={<Upload className="h-4 w-4" />}
          loading={importJson.isPending}
          onClick={() => fileRef.current?.click()}
        >
          Import (JSON)
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          data-testid="foods-import-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) importJson.mutate(f);
          }}
        />
      </div>
      <p className="px-1 text-xs text-muted">
        Az export a jelenlegi fül és keresés összes tételét menti. Importnál a meglévő azonosítójú tételek
        frissülnek, a többi új tételként kerül be.
      </p>

      <ReportsCard />
      <DuplicatesCard onMerged={refresh} />

      {scope === 'ai' && (
        <Card className="space-y-3">
          <div>
            <p className="font-medium">AI-étel generálása név alapján</p>
            <p className="text-sm text-muted">
              Vonalkód nélküli, általános ételekhez (pl. banán, csirkemell). Az AI előbb rákérdez az
              elkészítés módjára, méretre stb.; az újat közös, nem ellenőrzött AI-ételként menti.
            </p>
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (genName.trim().length >= 2) setWizard(genName.trim());
            }}
          >
            <input
              value={genName}
              onChange={(e) => setGenName(e.target.value)}
              placeholder="Pl. Banán"
              aria-label="Étel neve"
              maxLength={80}
              className="h-11 min-w-0 flex-1 rounded-2xl border border-line bg-card px-4 text-[16px] focus:border-brand-500 focus:outline-none"
            />
            <Button
              type="submit"
              icon={<Sparkles className="h-4 w-4" />}
              disabled={genName.trim().length < 2}
            >
              Generálás
            </Button>
          </form>
          <AiFoodWizard
            name={wizard}
            onClose={() => setWizard(null)}
            onCreated={(f, existing) => {
              setWizard(null);
              setGenName('');
              toast(existing ? `Már van ilyen: ${f.name}` : `AI-étel létrehozva: ${f.name}`, 'success');
              void qc.invalidateQueries({ queryKey: ['admin', 'foods'] });
            }}
          />
        </Card>
      )}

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
            {SCOPES.map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={scope === id}
                onClick={() => {
                  setScope(id);
                  setPage(0);
                  setSel(new Map());
                }}
                className={cn(
                  'flex-1 rounded-xl px-1 py-1.5 font-medium',
                  scope === id ? 'bg-card shadow-sm' : 'text-muted',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="h-5 w-5 accent-brand-600"
              checked={pending}
              onChange={(e) => {
                setPending(e.target.checked);
                setPage(0);
                setSel(new Map());
              }}
            />
            Csak az ellenőrzésre várók
          </label>
          <label className="flex items-center gap-3 text-sm text-muted">
            <input
              type="checkbox"
              className="h-5 w-5 accent-brand-600"
              checked={allOnPage}
              disabled={pageItems.length === 0}
              onChange={() =>
                setSel((m) => {
                  const n = new Map(m);
                  for (const f of pageItems) {
                    if (allOnPage) n.delete(f.id);
                    else n.set(f.id, f);
                  }
                  return n;
                })
              }
            />
            Az oldal összes tételének kijelölése
          </label>
        </div>

        {list.isLoading && <Skeleton className="mx-4 h-24" />}
        <ul className="divide-y divide-line border-t border-line">
          {list.data?.items.map((f) => (
            <li key={f.id} className="flex items-center gap-2 py-2.5 pl-4 pr-2">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-brand-600"
                checked={sel.has(f.id)}
                onChange={() => toggle(f)}
                aria-label={`${f.name} kijelölése`}
                disabled={f.source === 'recipe'}
              />
              <div className="ml-1 min-w-0 flex-1">
                <p className="truncate font-medium">
                  {f.name}
                  {f.brand && <span className="font-normal text-muted"> · {f.brand}</span>}
                </p>
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted tabular-nums">
                  {f.verified ? (
                    <span className="inline-flex items-center gap-0.5 text-brand-700 dark:text-brand-300">
                      <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> ellenőrzött
                    </span>
                  ) : null}
                  <span>{SOURCE_LABELS[f.source].label}</span>
                  <span>
                    {num(f.kcal)} kcal/100 {f.basis}
                  </span>
                  {f.barcode && <span className="font-mono">{f.barcode}</span>}
                  {f.owner && <span>@{f.owner}</span>}
                  <span>{f.uses} naplóban</span>
                </p>
              </div>
              <Link
                to={`/elelmiszer/${f.id}/szerkesztes?vissza=${encodeURIComponent('/admin/etelek')}`}
                className="rounded-full p-2 text-muted hover:bg-black/5 dark:hover:bg-white/10"
                aria-label={`${f.name} szerkesztése`}
              >
                <Pencil className="h-4 w-4" />
              </Link>
              <button
                className="rounded-full p-2 text-red-600 hover:bg-red-50 disabled:opacity-30 dark:hover:bg-red-950/40"
                aria-label={`${f.name} törlése`}
                disabled={f.source === 'recipe'}
                title={f.source === 'recipe' ? 'A recepttel együtt törölhető' : undefined}
                onClick={() => setToDelete([f])}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
          {list.data?.items.length === 0 && <li className="px-4 py-4 text-sm text-muted">Nincs találat.</li>}
        </ul>
        {list.data && (page > 0 || list.data.hasMore) && (
          <div className="flex items-center justify-between px-4">
            <Button variant="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              Előző
            </Button>
            <span className="text-sm text-muted">{page + 1}. oldal</span>
            <Button variant="ghost" disabled={!list.data.hasMore} onClick={() => setPage((p) => p + 1)}>
              Következő
            </Button>
          </div>
        )}
        <div className="pb-1" />
      </Card>

      {selected.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-50 px-4">
          <Card
            className="mx-auto flex max-w-xl flex-wrap items-center gap-2 p-3 shadow-lg"
            data-testid="bulk-bar"
          >
            <span className="flex-1 text-sm font-medium">{selected.length} kijelölve</span>
            <button
              className="rounded-full p-2 text-muted hover:bg-black/5"
              aria-label="Kijelölés megszüntetése"
              onClick={() => setSel(new Map())}
            >
              <X className="h-4 w-4" />
            </button>
            <Button
              size="sm"
              variant="secondary"
              icon={<Download className="h-4 w-4" />}
              loading={exportJson.isPending}
              onClick={() => exportJson.mutate(selected.map((f) => f.id))}
              aria-label="Kijelöltek exportja"
            />
            <Button
              size="sm"
              variant="secondary"
              icon={<BadgeCheck className="h-4 w-4" />}
              loading={markVerified.isPending}
              disabled={selected.every((f) => f.verified)}
              onClick={() => markVerified.mutate(selected.map((f) => f.id))}
            >
              Ellenőrzött
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<Combine className="h-4 w-4" />}
              disabled={selected.length < 2}
              onClick={() => {
                setTarget(
                  [...selected].sort((a, b) => Number(b.verified) - Number(a.verified) || b.uses - a.uses)[0]!
                    .id,
                );
                setMergeOpen(true);
              }}
            >
              Összevonás
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon={<Trash2 className="h-4 w-4" />}
              onClick={() => setToDelete(selected)}
            >
              Törlés
            </Button>
          </Card>
        </div>
      )}

      <Sheet
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        title={toDelete?.length === 1 ? 'Élelmiszer törlése' : `${toDelete?.length ?? 0} élelmiszer törlése`}
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setToDelete(null)}>
              Mégse
            </Button>
            <Button
              variant="danger"
              block
              loading={remove.isPending}
              onClick={() => toDelete && remove.mutate(toDelete.map((f) => f.id))}
            >
              Végleges törlés
            </Button>
          </div>
        }
      >
        <div className="space-y-2 text-sm">
          {toDelete?.length === 1 ? (
            <p>
              <strong>{toDelete[0]!.name}</strong> törlődik az adatbázisból.
            </p>
          ) : (
            <p>A kijelölt {toDelete?.length} tétel törlődik az adatbázisból.</p>
          )}
          <p className="text-muted">
            A naplóbejegyzések megmaradnak (a tápérték a bejegyzésben van eltárolva). A receptben szereplő
            tételek kimaradnak. Ez nem vonható vissza.
          </p>
        </div>
      </Sheet>

      <Sheet open={!!imported} onClose={() => setImported(null)} title="Import eredménye">
        {imported && (
          <div className="space-y-3 text-sm" data-testid="import-result">
            <div className="flex flex-wrap gap-2">
              <Badge tone="brand">{imported.created} új</Badge>
              <Badge tone="blue">{imported.updated} frissítve</Badge>
              {imported.failedCount > 0 && <Badge tone="red">{imported.failedCount} hibás</Badge>}
            </div>
            {imported.failed.length > 0 && (
              <Alert tone="warn">
                <ul className="space-y-1">
                  {imported.failed.map((f) => (
                    <li key={f.index}>
                      <strong>
                        {f.index + 1}. {f.name ?? 'névtelen'}:
                      </strong>{' '}
                      {f.error}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
          </div>
        )}
      </Sheet>

      <Sheet
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title="Összevonás"
        footer={
          <Button
            block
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
    </div>
  );
}
