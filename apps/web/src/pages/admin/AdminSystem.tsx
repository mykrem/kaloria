import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Download } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { dateTime, num, relative } from '../../lib/format';
import { Button, Card, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';

interface Backup {
  name: string;
  bytes: number;
  createdAt: number;
}
interface SystemInfo {
  version: string;
  node: string;
  uptimeSec: number;
  memory: { rss: number; heapUsed: number };
  dbBytes: number;
  dbKind?: 'postgres' | 'pglite';
  counts: { users: number; entries: number; foods: number };
  backup: { hour: number; retentionDays: number; last: Backup | null; count: number };
}

const mb = (b: number) => `${num(b / 1024 / 1024, 1)} MB`;
const uptime = (s: number) =>
  s > 86400
    ? `${Math.floor(s / 86400)} nap`
    : s > 3600
      ? `${Math.floor(s / 3600)} óra`
      : `${Math.floor(s / 60)} perc`;

export function AdminSystemSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const sys = useQuery({ queryKey: ['admin', 'system'], queryFn: () => api<SystemInfo>('/admin/system') });
  const list = useQuery({
    queryKey: ['admin', 'backups'],
    queryFn: () => api<{ backups: Backup[] }>('/admin/backups').then((r) => r.backups),
  });
  const create = useMutation({
    mutationFn: () => api<{ backups: Backup[] }>('/admin/backups', { body: {} }),
    onSuccess: (r) => {
      qc.setQueryData(['admin', 'backups'], r.backups);
      void qc.invalidateQueries({ queryKey: ['admin', 'system'] });
      toast('Mentés elkészült');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!sys.data) return <Skeleton className="h-40" />;
  const s = sys.data;
  return (
    <div className="space-y-3">
      <Card className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        {[
          ['Verzió', s.version],
          ['Futásidő', uptime(s.uptimeSec)],
          ['Memória (RSS)', mb(s.memory.rss)],
          [s.dbKind === 'pglite' ? 'Adatbázis (beágyazott)' : 'Adatbázis (PostgreSQL)', mb(s.dbBytes)],
          ['Felhasználók', num(s.counts.users)],
          ['Bejegyzések', num(s.counts.entries)],
        ].map(([k, v]) => (
          <div key={k}>
            <p className="text-xs text-muted">{k}</p>
            <p className="font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </Card>
      <Card className="space-y-3 p-0 pb-3">
        <div className="flex items-center justify-between gap-2 px-4 pt-3.5">
          <div>
            <p className="font-medium">Adatbázis-mentések</p>
            <p className="text-xs text-muted">
              Naponta {s.backup.hour}:00-kor, {s.backup.retentionDays} napig megőrizve
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            icon={<Archive className="h-4 w-4" />}
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            Mentés most
          </Button>
        </div>
        {list.data?.length === 0 && <p className="px-4 text-sm text-muted">Még nincs mentés.</p>}
        <ul className="divide-y divide-line">
          {list.data?.slice(0, 20).map((b) => (
            <li key={b.name} className="flex items-center gap-3 px-4 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{dateTime(new Date(b.createdAt))}</span>
                <span className="text-xs text-muted">
                  {relative(b.createdAt)} · {mb(b.bytes)}
                </span>
              </span>
              <a
                href={`/api/admin/backups/${encodeURIComponent(b.name)}`}
                download
                className="rounded-xl p-2 text-muted hover:bg-black/5 hover:text-ink"
                aria-label={`${b.name} letöltése`}
              >
                <Download className="h-4 w-4" />
              </a>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
