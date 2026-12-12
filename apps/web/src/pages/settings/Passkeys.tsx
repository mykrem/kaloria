import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud, Fingerprint, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import type { PasskeyInfo } from '@kaloria/shared';
import { api, errorMessage, ApiError } from '../../lib/api';
import { relative, dateTime } from '../../lib/format';
import { addPasskey, passkeyError } from '../../auth/passkey';
import { Alert, Badge, Button, Card, Field, PageHeader, Sheet, Skeleton } from '../../components/ui';
import { RecoveryCodes } from '../../components/RecoveryCodes';
import { useToast } from '../../components/toast';
import { useMe } from '../../auth/useAuth';

export function PasskeysPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const q = useQuery({
    queryKey: ['passkeys'],
    queryFn: () => api<{ passkeys: PasskeyInfo[] }>('/passkeys').then((r) => r.passkeys),
  });
  const codes = useQuery({
    queryKey: ['recovery-codes'],
    queryFn: () => api<{ total: number; remaining: number }>('/account/recovery-codes'),
  });
  const [rename, setRename] = useState<PasskeyInfo | null>(null);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [freshCodes, setFreshCodes] = useState<string[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PasskeyInfo | null>(null);

  const set = (list: PasskeyInfo[]) => qc.setQueryData(['passkeys'], list);

  const del = useMutation({
    mutationFn: (id: string) =>
      api<{ passkeys: PasskeyInfo[] }>(`/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      set(r.passkeys);
      setConfirmDelete(null);
      toast('Passkey törölve');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const ren = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api<{ passkeys: PasskeyInfo[] }>(`/passkeys/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { name },
      }),
    onSuccess: (r) => {
      set(r.passkeys);
      setRename(null);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const regen = useMutation({
    mutationFn: () => api<{ recoveryCodes: string[] }>('/account/recovery-codes', { body: {} }),
    onSuccess: (r) => {
      setFreshCodes(r.recoveryCodes);
      void qc.invalidateQueries({ queryKey: ['recovery-codes'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (freshCodes) {
    return (
      <RecoveryCodes
        codes={freshCodes}
        username={me.data?.username ?? ''}
        onDone={() => setFreshCodes(null)}
      />
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        back="/profil"
        title="Passkey-ek"
        subtitle="Az eszközök, amelyekkel be tudsz lépni"
        action={
          <Button
            size="sm"
            icon={<Plus className="h-4 w-4" />}
            loading={adding}
            onClick={async () => {
              setAdding(true);
              try {
                await addPasskey();
                await qc.invalidateQueries({ queryKey: ['passkeys'] });
                toast('Új passkey hozzáadva');
              } catch (e) {
                toast(e instanceof ApiError ? e.message : passkeyError(e), 'error');
              } finally {
                setAdding(false);
              }
            }}
          >
            Új passkey
          </Button>
        }
      />

      <Card className="divide-y divide-line p-0">
        {q.isLoading &&
          [0, 1].map((i) => (
            <div key={i} className="flex items-center gap-3 p-4">
              <Skeleton className="h-10 w-10" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        {q.data?.map((p) => (
          <div key={p.id} className="flex items-center gap-3 p-4">
            <div className="rounded-2xl bg-brand-100 p-2.5 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300">
              <Fingerprint className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <span className="truncate">{p.name}</span>
                {p.backedUp && (
                  <Badge
                    tone="blue"
                    title="Szinkronizált passkey (pl. iCloud Kulcskarika, Google Jelszókezelő)"
                  >
                    <Cloud className="h-3 w-3" /> szinkronizált
                  </Badge>
                )}
              </p>
              <p className="text-sm text-muted" title={p.lastUsedAt ? dateTime(p.lastUsedAt) : undefined}>
                Utoljára használva: {relative(p.lastUsedAt)} · hozzáadva {relative(p.createdAt)}
              </p>
            </div>
            <button
              className="rounded-xl p-2 text-muted hover:bg-black/5 dark:hover:bg-white/10"
              aria-label={`${p.name} átnevezése`}
              onClick={() => {
                setRename(p);
                setNewName(p.name);
              }}
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              className="rounded-xl p-2 text-red-600 hover:bg-red-50 disabled:opacity-30 dark:hover:bg-red-950/40"
              aria-label={`${p.name} törlése`}
              disabled={(q.data?.length ?? 0) <= 1}
              title={(q.data?.length ?? 0) <= 1 ? 'Az utolsó passkey nem törölhető' : undefined}
              onClick={() => setConfirmDelete(p)}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center gap-3">
          <KeyRound className="h-5 w-5 text-amber-600" aria-hidden />
          <div className="flex-1">
            <p className="font-medium">Helyreállító kódok</p>
            <p className="text-sm text-muted">
              {codes.data ? `${codes.data.remaining} / ${codes.data.total} felhasználatlan` : '…'}
            </p>
          </div>
          <Button size="sm" variant="secondary" loading={regen.isPending} onClick={() => regen.mutate()}>
            Új kódok
          </Button>
        </div>
        {codes.data && codes.data.remaining <= 3 && (
          <Alert tone="warn">Kevés kód maradt. Generálj újakat – a régiek ezzel érvénytelenné válnak.</Alert>
        )}
      </Card>

      <Sheet
        open={!!rename}
        onClose={() => setRename(null)}
        title="Passkey átnevezése"
        footer={
          <Button
            block
            loading={ren.isPending}
            disabled={!newName.trim()}
            onClick={() => rename && ren.mutate({ id: rename.id, name: newName.trim() })}
          >
            Mentés
          </Button>
        }
      >
        <Field
          label="Név"
          value={newName}
          maxLength={60}
          onChange={(e) => setNewName(e.target.value)}
          autoFocus
        />
      </Sheet>

      <Sheet
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title="Passkey törlése"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setConfirmDelete(null)}>
              Mégse
            </Button>
            <Button
              variant="danger"
              block
              loading={del.isPending}
              onClick={() => confirmDelete && del.mutate(confirmDelete.id)}
            >
              Törlés
            </Button>
          </div>
        }
      >
        <p>
          Biztosan törlöd a(z) <strong>{confirmDelete?.name}</strong> passkey-t? Ezzel az eszközzel többé nem
          tudsz belépni. (Az eszközön tárolt passkey-t a jelszókezelődből külön törölheted.)
        </p>
      </Sheet>
    </div>
  );
}
