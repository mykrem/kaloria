import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cn } from '../lib/cn';
import { BadgeCheck, Barcode, Loader2, Plus, Search as SearchIcon, Sparkles, WifiOff } from 'lucide-react';
import { needsVerification, SOURCE_LABELS, type FoodDto, type SearchResult } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { Alert, Button, Card, EmptyState, PageHeader, Skeleton, STICKY_TOP } from '../components/ui';
import { defaultPortion, FoodRow } from '../components/FoodRow';
import { VerifyPrompt } from '../components/VerifyPrompt';
import { QuickLists } from '../components/QuickLists';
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

/**
 * Keresés: azonnali helyi találatok, majd a külső források (OFF, USDA) eredményei.
 * Az `onAdd` a fő művelet (naplóba / receptbe); a sorok „+” gombja az alapmennyiséggel azonnal hozzáad.
 * A külső, még nem ellenőrzött tételnél előbb az ellenőrzést kínáljuk fel.
 */
export function SearchPage({
  onAdd,
  title = 'Keresés',
  subtitle = 'Saját adatbázis, Open Food Facts és USDA',
  header,
  emptyContent,
  requireVerified = false,
}: {
  onAdd?: (p: AddPayload) => Promise<void>;
  title?: string;
  subtitle?: string;
  header?: React.ReactNode;
  /** a külső találat csak ellenőrzés után használható (recept összetevője) */
  requireVerified?: boolean;
  /** üres keresőmezőnél (pl. legutóbbiak, kedvencek) */
  emptyContent?: (
    open: (f: FoodDto, last?: { amount: number; unit: string } | null) => void,
    quick?: (f: FoodDto, last?: { amount: number; unit: string } | null) => void,
  ) => React.ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDebounced(q.trim(), 350);
  const [scan, setScan] = useState(false);
  const [selected, setSelected] = useState<FoodDto | null>(null);
  const [initial, setInitial] = useState<{ amount: number; unit: string } | null>(null);
  const [barcodeBusy, setBarcodeBusy] = useState(false);
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const qc = useQueryClient();

  /** név alapú AI-étel (általános, vonalkód nélküli ételekhez); a helyi találatot választja, ha van */
  async function generate(name: string) {
    setGenerating(true);
    try {
      const r = await api<{ food: FoodDto; existing: boolean }>('/foods/generate', { body: { name } });
      if (!r.existing) toast(`AI-étel létrehozva: ${r.food.name}`, 'success');
      void qc.invalidateQueries({ queryKey: ['search'] });
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
      setInitial(null);
      setSelected(r.food);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setGenerating(false);
    }
  }

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (dq) next.set('q', dq);
    else next.delete('q');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq]);

  // „Ellenőrzött tápértékek”: csak a felhasználói tételek; a választás megmarad (localStorage)
  const [verifiedOnly, setVerifiedOnly] = useState(
    () => localStorage.getItem('kaloria.verifiedOnly') === '1',
  );
  const toggleVerified = () =>
    setVerifiedOnly((v) => {
      localStorage.setItem('kaloria.verifiedOnly', v ? '0' : '1');
      return !v;
    });
  const vParam = verifiedOnly ? '&verified=1' : '';

  const local = useQuery({
    queryKey: ['search', dq, 'local', verifiedOnly],
    queryFn: ({ signal }) =>
      api<SearchResult>(`/foods/search?q=${encodeURIComponent(dq)}&external=0${vParam}`, { signal }),
    enabled: dq.length > 0,
    placeholderData: (prev) => prev,
  });
  const full = useQuery({
    queryKey: ['search', dq, 'full', verifiedOnly],
    queryFn: ({ signal }) =>
      api<SearchResult>(`/foods/search?q=${encodeURIComponent(dq)}${vParam}`, { signal }),
    enabled: dq.length >= 3 && !verifiedOnly,
    staleTime: 5 * 60_000,
  });

  // külső tétel: előbb ellenőrzés; `quick` = a „+” gombról jött (ellenőrzés nélkül azonnal hozzáad)
  const [verify, setVerify] = useState<{ food: FoodDto; quick: boolean } | null>(null);
  const open = (f: FoodDto, last?: { amount: number; unit: string } | null) => {
    if (needsVerification(f)) return setVerify({ food: f, quick: false });
    setInitial(last ?? null);
    setSelected(f);
  };
  const quickAdd = onAdd
    ? (f: FoodDto, last?: { amount: number; unit: string } | null, skipVerify = false) => {
        if (!skipVerify && needsVerification(f)) return setVerify({ food: f, quick: true });
        const p = last ?? defaultPortion(f);
        onAdd({ food: f, amount: p.amount, unit: p.unit, qty: 0, quick: true }).catch((e: unknown) =>
          toast(errorMessage(e), 'error'),
        );
      }
    : undefined;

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
      if (r.food) open(r.food);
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
            aria-checked={verifiedOnly}
            data-testid="verified-filter"
            onClick={toggleVerified}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors',
              verifiedOnly
                ? 'border-brand-600 bg-brand-600 text-white dark:border-brand-400 dark:bg-brand-400 dark:text-brand-950'
                : 'border-line bg-card text-muted',
            )}
          >
            <BadgeCheck className="h-4 w-4" aria-hidden />
            Ellenőrzött tápértékek
          </button>
          {verifiedOnly && (
            <span className="text-xs text-muted">Csak a felhasználók által felvitt ételek</span>
          )}
        </div>
      </div>

      {notFoundCode && (
        <Card className="space-y-3">
          <p className="font-medium">Nincs adat a(z) {notFoundCode} vonalkódhoz.</p>
          <p className="text-sm text-muted">
            Vedd fel: a tápérték-táblázat képről is beolvasható, és utána mindenki megtalálja.
          </p>
          <Button
            variant="secondary"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => nav(`/elelmiszer/uj?vonalkod=${notFoundCode}`)}
          >
            Új étel hozzáadása
          </Button>
        </Card>
      )}

      {!dq &&
        !notFoundCode &&
        (emptyContent ? (
          emptyContent(open, quickAdd)
        ) : (
          <QuickLists open={open} onQuickAdd={quickAdd} onAi={() => nav('/rogzites')} addToDb />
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
                    onClick={() => open(f)}
                    onQuickAdd={quickAdd && (() => quickAdd(f))}
                  />
                ))}
              </ul>
            </Card>
          ) : (
            !full.isFetching && (
              <EmptyState icon={<SearchIcon className="h-6 w-6" />} title="Nincs találat">
                Próbáld más szóval, kérj AI-ételt, vagy vidd fel az ételt.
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
              <Plus className="h-4 w-4" /> Új étel: „{dq}”
            </Link>
            <button
              type="button"
              disabled={generating}
              onClick={() => void generate(dq)}
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-2 text-sm font-medium disabled:opacity-60"
            >
              {generating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 text-violet-600" />
              )}
              AI-étel: „{dq}”
            </button>
          </div>
        </>
      )}

      <VerifyPrompt
        food={verify?.food ?? null}
        skipLabel={verify?.quick ? 'Hozzáadás ellenőrzés nélkül' : 'Megnyitás ellenőrzés nélkül'}
        onClose={() => setVerify(null)}
        onVerify={(f) => {
          setVerify(null);
          const back = `${location.pathname}${location.search}`;
          nav(`/elelmiszer/ellenorzes/${f.id}?vissza=${encodeURIComponent(back)}`);
        }}
        onSkip={
          requireVerified
            ? undefined
            : (f) => {
                const quick = verify?.quick;
                setVerify(null);
                if (quick && quickAdd) quickAdd(f, null, true);
                else {
                  setInitial(null);
                  setSelected(f);
                }
              }
        }
      />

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
