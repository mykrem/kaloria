import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { cn } from '../lib/cn';
import { Barcode, Loader2, Plus, ScanLine, Search as SearchIcon, WifiOff } from 'lucide-react';
import { SOURCE_LABELS, type FoodDto, type SearchResult } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { num } from '../lib/format';
import { Alert, Button, Card, EmptyState, PageHeader, Skeleton, STICKY_TOP } from '../components/ui';
import { MacroLine, SourceBadge } from '../components/food';
import { FoodSheet, type AddPayload } from '../components/FoodSheet';
import { BarcodeScanner } from '../components/BarcodeScanner';
import { useToast } from '../components/toast';

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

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

/**
 * Keresés: azonnali helyi találatok, majd a külső források (OFF, USDA) eredményei.
 * Az `onAdd` (pl. naplóba vétel) a 4. mérföldkőben kerül bekötésre.
 */
export function SearchPage({
  onAdd,
  title = 'Keresés',
  subtitle = 'Saját adatbázis, Open Food Facts és USDA',
  header,
  emptyContent,
}: {
  onAdd?: (p: AddPayload) => Promise<void>;
  title?: string;
  subtitle?: string;
  header?: React.ReactNode;
  /** üres keresőmezőnél (pl. legutóbbiak, kedvencek) */
  emptyContent?: (
    open: (f: FoodDto, last?: { amount: number; unit: string } | null) => void,
  ) => React.ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDebounced(q.trim(), 350);
  const [scan, setScan] = useState(false);
  const [selected, setSelected] = useState<FoodDto | null>(null);
  const [initial, setInitial] = useState<{ amount: number; unit: string } | null>(null);
  const [barcodeBusy, setBarcodeBusy] = useState(false);
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (dq) next.set('q', dq);
    else next.delete('q');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq]);

  // „Csak magyar”: a választás megmarad (localStorage)
  const [huOnly, setHuOnly] = useState(() => localStorage.getItem('kaloria.huOnly') === '1');
  const toggleHu = () =>
    setHuOnly((v) => {
      localStorage.setItem('kaloria.huOnly', v ? '0' : '1');
      return !v;
    });
  const huParam = huOnly ? '&hu=1' : '';

  const local = useQuery({
    queryKey: ['search', dq, 'local', huOnly],
    queryFn: ({ signal }) =>
      api<SearchResult>(`/foods/search?q=${encodeURIComponent(dq)}&external=0${huParam}`, { signal }),
    enabled: dq.length > 0,
    placeholderData: (prev) => prev,
  });
  const full = useQuery({
    queryKey: ['search', dq, 'full', huOnly],
    queryFn: ({ signal }) =>
      api<SearchResult>(`/foods/search?q=${encodeURIComponent(dq)}${huParam}`, { signal }),
    enabled: dq.length >= 3,
    staleTime: 5 * 60_000,
  });

  const result = full.data ?? local.data;
  const externalErrors = full.data?.sources.filter((s) => s.error) ?? [];

  // ?mutat=<id> – pl. mentés után azonnal megnyitjuk
  const showId = params.get('mutat');
  useEffect(() => {
    if (!showId) return;
    api<{ food: FoodDto }>(`/foods/${showId}`)
      .then((r) => setSelected(r.food))
      .catch(() => undefined);
  }, [showId]);

  const grouped = useMemo(() => result?.items ?? [], [result]);

  async function onBarcode(code: string) {
    setScan(false);
    setBarcodeBusy(true);
    setNotFoundCode(null);
    try {
      const r = await api<{ food: FoodDto | null; message?: string }>(`/foods/barcode/${code}`);
      if (r.food) setSelected(r.food);
      else {
        setNotFoundCode(code);
        if (r.message) toast(r.message, 'info');
      }
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBarcodeBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* itt a keresősáv a rögzített felső sor */}
      <PageHeader title={title} subtitle={subtitle} sticky={false} />
      {header}

      <div className={cn(STICKY_TOP, 'pb-2 pt-2')}>
        <div className="flex gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Étel vagy termék keresése</span>
            <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="pl. trappista sajt, alma, zabpehely…"
              className="h-12 w-full rounded-2xl border border-line bg-card pl-12 pr-4 text-[16px] focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15"
              autoFocus={!params.get('mutat')}
              enterKeyHint="search"
            />
          </label>
          <Button
            variant="secondary"
            className="h-12 w-12 px-0"
            aria-label="Vonalkód beolvasása"
            onClick={() => setScan(true)}
            loading={barcodeBusy}
            icon={!barcodeBusy && <Barcode className="h-5 w-5" />}
          />
        </div>
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={huOnly}
            data-testid="hu-filter"
            onClick={toggleHu}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors',
              huOnly
                ? 'border-brand-600 bg-brand-600 text-white dark:border-brand-400 dark:bg-brand-400 dark:text-brand-950'
                : 'border-line bg-card text-muted',
            )}
          >
            <span aria-hidden className="flex h-3 w-4 flex-col overflow-hidden rounded-[2px]">
              <span className="flex-1 bg-[#ce2939]" />
              <span className="flex-1 bg-white" />
              <span className="flex-1 bg-[#477050]" />
            </span>
            Csak magyar
          </button>
          {huOnly && <span className="text-xs text-muted">Hazai termékek és saját ételek</span>}
        </div>
      </div>

      {notFoundCode && (
        <Card className="space-y-3">
          <p className="font-medium">Nincs adat a(z) {notFoundCode} vonalkódhoz.</p>
          <p className="text-sm text-muted">Olvasd be a csomagolás tápértékcímkéjét, vagy vidd fel kézzel.</p>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              icon={<ScanLine className="h-4 w-4" />}
              onClick={() => nav(`/rogzites?mod=cimke&vonalkod=${notFoundCode}`)}
            >
              Címke beolvasása
            </Button>
            <Button
              variant="secondary"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => nav(`/elelmiszer/uj?vonalkod=${notFoundCode}`)}
            >
              Kézi felvitel
            </Button>
          </div>
        </Card>
      )}

      {!dq &&
        !notFoundCode &&
        (emptyContent ? (
          emptyContent((f, last) => {
            setInitial(last ?? null);
            setSelected(f);
          })
        ) : (
          <EmptyState icon={<SearchIcon className="h-6 w-6" />} title="Mit ettél?">
            Írd be az étel nevét, vagy olvasd be a vonalkódot.
          </EmptyState>
        ))}

      {dq && local.isLoading && (
        <Card className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </Card>
      )}

      {local.error && <Alert tone="error">{errorMessage(local.error)}</Alert>}

      {dq && result && (
        <>
          {grouped.length > 0 ? (
            <Card className="overflow-hidden p-0">
              <ul className="divide-y divide-line">
                {grouped.map((f) => (
                  <FoodRow
                    key={f.id}
                    f={f}
                    onClick={() => {
                      setInitial(null);
                      setSelected(f);
                    }}
                  />
                ))}
              </ul>
            </Card>
          ) : (
            !full.isFetching && (
              <EmptyState icon={<SearchIcon className="h-6 w-6" />} title="Nincs találat">
                Próbáld más szóval, olvasd be a címkét, vagy vidd fel kézzel.
              </EmptyState>
            )
          )}
          {full.isFetching && (
            <p className="flex items-center justify-center gap-2 text-sm text-muted" role="status">
              <Loader2 className="h-4 w-4 animate-spin" /> Keresés a külső adatbázisokban…
            </p>
          )}
          {externalErrors.length > 0 && (
            <p className="flex items-center gap-2 px-1 text-xs text-muted">
              <WifiOff className="h-3.5 w-3.5" />
              Nem elérhető: {externalErrors.map((s) => SOURCE_LABELS[s.source].label).join(', ')}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-2">
            <Link
              to={`/elelmiszer/uj?nev=${encodeURIComponent(dq)}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-2 text-sm font-medium"
            >
              <Plus className="h-4 w-4" /> Új élelmiszer: „{dq}”
            </Link>
            <Link
              to="/rogzites?mod=cimke"
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-2 text-sm font-medium"
            >
              <ScanLine className="h-4 w-4" /> Címke beolvasása
            </Link>
          </div>
        </>
      )}

      {scan && <BarcodeScanner onDetected={onBarcode} onClose={() => setScan(false)} />}

      <FoodSheet
        food={selected}
        initialAmount={initial?.amount}
        initialUnit={initial?.unit}
        onClose={() => {
          setSelected(null);
          setInitial(null);
          if (showId) {
            const next = new URLSearchParams(params);
            next.delete('mutat');
            setParams(next, { replace: true });
          }
        }}
        onAdd={
          onAdd &&
          (async (p) => {
            await onAdd(p);
            setSelected(null);
          })
        }
      />
    </div>
  );
}
