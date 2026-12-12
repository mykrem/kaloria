import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CloudDownload, RefreshCw, Terminal } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { date, relative } from '../../lib/format';
import { Alert, Button, Card, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';
import { useConfirm } from '../../components/confirm';

interface Release {
  version: string;
  name: string;
  notes: string;
  url: string;
  publishedAt: string | null;
}
interface AgentStatus {
  state: 'queued' | 'running' | 'success' | 'failed' | 'rolled_back' | 'up_to_date';
  from?: string | null;
  to?: string | null;
  message?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}
interface UpdateView {
  current: string;
  latest: Release | null;
  checkedAt: number;
  error: string | null;
  updateAvailable: boolean;
  agent: { installed: boolean };
  status: AgentStatus | null;
  log: string[];
}

const STATE_LABEL: Record<AgentStatus['state'], string> = {
  queued: 'Várakozik',
  running: 'Folyamatban',
  success: 'Sikeres',
  failed: 'Sikertelen',
  rolled_back: 'Visszaállítva',
  up_to_date: 'Naprakész',
};

/** A kiadási jegyzet egyszerű szövegként (nem renderelünk markdown-t/HTML-t). */
const plainNotes = (md: string) =>
  md
    .replace(/\r/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();

/** Frissítés az admin felületről: GitHub-kiadás ellenőrzése, indítás a hoston futó ügynökkel. */
export function AdminUpdateSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  // a kért célverzió: amíg el nem érjük, sűrűn kérdezünk (az app közben újraindul)
  const [target, setTarget] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const q = useQuery({
    queryKey: ['admin', 'update'],
    queryFn: () => api<UpdateView>('/admin/update'),
    refetchInterval: (query) => {
      const s = query.state.data?.status?.state;
      return target || s === 'running' || s === 'queued' ? 3000 : false;
    },
    retry: target ? true : 1,
    retryDelay: 3000,
  });
  const check = useMutation({
    mutationFn: () => api<UpdateView>('/admin/update/check', { body: {} }),
    onSuccess: (d) => {
      qc.setQueryData(['admin', 'update'], d);
      toast(
        d.updateAvailable ? `Új verzió érhető el: ${d.latest!.version}` : 'A legfrissebb verzió fut.',
        'info',
      );
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const start = useMutation({
    mutationFn: (version: string) => api<UpdateView>('/admin/update', { body: { version } }),
    onSuccess: (d, version) => {
      qc.setQueryData(['admin', 'update'], d);
      setTarget(version);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  // cél elérve → újratöltés (az új kliens is betöltődik); hiba/visszaállás → leállunk
  const done = useRef(false);
  const d = q.data;
  useEffect(() => {
    if (!d || !target || done.current) return;
    if (d.current === target) {
      done.current = true;
      toast(`Frissítve: ${target}. Az oldal újratöltődik…`, 'success');
      setTimeout(() => window.location.reload(), 1500);
    } else if (d.status && ['failed', 'rolled_back', 'up_to_date'].includes(d.status.state)) {
      setTarget(null);
      setShowLog(true);
    }
  }, [d, target, toast]);

  if (!d) return <Skeleton className="h-32" />;
  const st = d.status;
  const busy = Boolean(target) || st?.state === 'running' || st?.state === 'queued';

  return (
    <Card className="space-y-3" data-testid="update-card">
      <div className="flex items-start gap-3">
        <div className="rounded-2xl bg-brand-100 p-2.5 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300">
          {d.updateAvailable ? (
            <CloudDownload className="h-5 w-5" aria-hidden />
          ) : (
            <CheckCircle2 className="h-5 w-5" aria-hidden />
          )}
        </div>
        <div className="flex-1">
          <p className="font-medium">
            {busy
              ? `Frissítés folyamatban${target ? ` → ${target}` : ''}…`
              : d.updateAvailable
                ? `Új verzió érhető el: ${d.latest!.version}`
                : 'A legfrissebb verzió fut'}
          </p>
          <p className="text-sm text-muted">
            Jelenlegi: {d.current}
            {d.latest && ` · legutóbbi kiadás: ${d.latest.version}`}
            {d.latest?.publishedAt && ` (${date(new Date(d.latest.publishedAt))})`} · ellenőrizve{' '}
            {relative(d.checkedAt)}
          </p>
        </div>
      </div>

      {d.error && <Alert tone="warn">{d.error}</Alert>}

      {busy && (
        <div className="space-y-2" aria-live="polite">
          <div className="h-2 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
            <div className="h-full w-1/3 animate-[indeterminate_1.4s_ease-in-out_infinite] rounded-full bg-brand-500" />
          </div>
          <p className="text-sm text-muted">
            {st?.message ?? 'A kérés elküldve a szervernek…'} Az app közben újraindul, ez 1–3 perc.
          </p>
        </div>
      )}

      {!busy && st && st.state !== 'success' && st.state !== 'up_to_date' && st.finishedAt && (
        <Alert tone={st.state === 'rolled_back' ? 'warn' : 'error'} title={STATE_LABEL[st.state]}>
          {st.message}
        </Alert>
      )}
      {!busy && st?.state === 'success' && st.finishedAt && (
        <p className="text-sm text-muted">
          Utolsó frissítés: {st.from ?? '?'} → {st.to ?? '?'}, {relative(new Date(st.finishedAt))}.
        </p>
      )}

      {d.updateAvailable && d.latest && !busy && (
        <details className="rounded-2xl bg-black/[.03] p-3 text-sm dark:bg-white/5">
          <summary className="cursor-pointer font-medium">Változások ({d.latest.name})</summary>
          <p className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-muted">
            {plainNotes(d.latest.notes)}
          </p>
        </details>
      )}

      {d.updateAvailable && !d.agent.installed && !busy && (
        <Alert tone="info" title="A frissítő ügynök nincs telepítve">
          Futtasd újra a telepítőt (engedélyezd az „admin felületről frissítés” lehetőséget), vagy frissíts
          kézzel: <code className="font-mono text-xs">sudo /opt/kaloria/scripts/update.sh</code>
        </Alert>
      )}

      <div className="flex flex-wrap gap-2">
        {d.updateAvailable && d.agent.installed && (
          <Button
            icon={<CloudDownload className="h-4 w-4" />}
            loading={start.isPending || busy}
            disabled={busy}
            onClick={async () => {
              if (
                await confirm({
                  title: `Frissítés: ${d.latest!.version}`,
                  message: 'Frissíted a Kalóriát az új verzióra? Előtte automatikus mentés készül.',
                  confirmLabel: 'Frissítés most',
                })
              )
                start.mutate(d.latest!.version);
            }}
          >
            Frissítés most
          </Button>
        )}
        <Button
          variant="secondary"
          icon={<RefreshCw className="h-4 w-4" />}
          loading={check.isPending}
          disabled={busy}
          onClick={() => check.mutate()}
        >
          Ellenőrzés most
        </Button>
        {d.log.length > 0 && (
          <Button
            variant="ghost"
            icon={<Terminal className="h-4 w-4" />}
            onClick={() => setShowLog((v) => !v)}
          >
            {showLog ? 'Napló elrejtése' : 'Napló'}
          </Button>
        )}
      </div>
      {showLog && d.log.length > 0 && <UpdateLog lines={d.log} />}
    </Card>
  );
}

/** A frissítési napló: kitölti a képernyő szabad részét (az alsó menüsorig), és a végére görget. */
function UpdateLog({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const MIN = 240;
    const fit = () => {
      // először a látható terület aljáig nyújtjuk, aztán levonjuk, amennyivel az oldal így túlnyúlik
      // (a kártya és az oldal alsó belső margója, az alsó menüsor helye)
      const scroller = document.scrollingElement ?? document.documentElement;
      const top = el.getBoundingClientRect().top + scroller.scrollTop;
      el.style.height = `${Math.max(MIN, Math.floor(window.innerHeight - top))}px`;
      const over = scroller.scrollHeight - window.innerHeight;
      const h = Math.max(MIN, Math.floor(el.offsetHeight - Math.max(0, over)));
      el.style.height = `${h}px`;
      return h > MIN;
    };
    // kevés hely: legalább 240 px, és odagörgetünk
    if (!fit()) el.scrollIntoView({ block: 'end', behavior: 'smooth' });
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <pre
      ref={ref}
      data-testid="update-log"
      className="overflow-auto rounded-2xl bg-black/[.04] p-3 font-mono text-xs leading-relaxed dark:bg-white/5"
    >
      {lines.join('\n')}
    </pre>
  );
}
