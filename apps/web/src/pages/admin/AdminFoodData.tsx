import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseZap, Square } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { num, relative } from '../../lib/format';
import { Alert, Button, Card, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';

interface ImportState {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  total: number | null;
  max: number;
  pages: number;
  imported: number;
  skipped: number;
  error: string | null;
  cancelled: boolean;
}
type View = ImportState & { last: ImportState | null };

const LIMITS = [2000, 5000, 20000];

/** Open Food Facts: Magyarországon kapható termékek letöltése a saját adatbázisba. */
export function AdminFoodDataSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['admin', 'off-import'],
    queryFn: () => api<View>('/admin/off-import'),
    // futás közben 3 mp-enként frissül
    refetchInterval: (query) => (query.state.data?.running ? 3000 : false),
  });
  const start = useMutation({
    mutationFn: (max: number) => api<View>('/admin/off-import', { body: { max } }),
    onSuccess: (d) => qc.setQueryData(['admin', 'off-import'], d),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const stop = useMutation({
    mutationFn: () => api<View>('/admin/off-import', { method: 'DELETE' }),
    onSuccess: (d) => qc.setQueryData(['admin', 'off-import'], d),
  });

  if (!q.data) return <Skeleton className="h-32" />;
  const d = q.data;
  const last = d.running ? null : d.last;
  const pct =
    d.running && d.total ? Math.min(((d.imported + d.skipped) / Math.min(d.total, d.max)) * 100, 100) : 0;

  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="rounded-2xl bg-brand-100 p-2.5 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300">
          <DatabaseZap className="h-5 w-5" aria-hidden />
        </div>
        <div className="flex-1">
          <p className="font-medium">Magyar termékek (Open Food Facts)</p>
          <p className="text-sm text-muted">
            A Magyarországon kapható termékek letöltése népszerűség szerint, így a keresés és a „Csak magyar”
            szűrő gyorsabb és offline is működik. Az OFF korlátja miatt ~1 000 termék/perc.
          </p>
        </div>
      </div>

      {d.running ? (
        <div className="space-y-2" aria-live="polite">
          <div className="h-2 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-brand-500 transition-[width] duration-500"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="text-sm tabular-nums text-muted">
            {num(d.imported)} termék betöltve{d.total ? ` · ${num(Math.min(d.total, d.max))} közül` : ''} ·{' '}
            {num(d.pages)}. oldal
          </p>
          <Button variant="secondary" icon={<Square className="h-4 w-4" />} onClick={() => stop.mutate()}>
            Leállítás
          </Button>
        </div>
      ) : (
        <>
          {last && (
            <p className="text-sm text-muted" data-testid="off-import-last">
              Utoljára {relative(last.finishedAt ? new Date(last.finishedAt) : null)}: {num(last.imported)}{' '}
              termék
              {last.total ? ` (az OFF-ban ${num(last.total)} magyar termék van)` : ''}
              {last.cancelled ? ' – leállítva' : ''}.
            </p>
          )}
          {last?.error && (
            <Alert tone="warn" title="Az import megszakadt">
              {last.error}
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            {LIMITS.map((n) => (
              <Button key={n} variant="secondary" loading={start.isPending} onClick={() => start.mutate(n)}>
                {num(n)} termék
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted">
            Adatforrás: Open Food Facts (ODbL). Az import a meglévő tételeket frissíti, nem duplikál.
          </p>
        </>
      )}
    </Card>
  );
}
