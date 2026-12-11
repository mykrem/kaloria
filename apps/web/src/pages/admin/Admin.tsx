import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, Plus, Shield, Trash2, UserX } from 'lucide-react';
import type { RegistrationMode } from '@kaloria/shared';
import { api, errorMessage } from '../../lib/api';
import { date, relative } from '../../lib/format';
import { Alert, Badge, Button, Card, Field, PageHeader, Section, Sheet, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';
import { useMe } from '../../auth/useAuth';
import { cn } from '../../lib/cn';
import { AdminAiSection } from './AdminAi';
import { AdminSystemSection } from './AdminSystem';
import { AdminFoodDataSection } from './AdminFoodData';
import { AdminUpdateSection } from './AdminUpdate';
import { AdminFoodsSection } from './AdminFoods';

interface Invite {
  id: string;
  hint: string;
  note: string | null;
  maxUses: number;
  uses: number;
  expiresAt: number | null;
  createdAt: number;
  active: boolean;
}
interface AdminUser {
  id: string;
  username: string;
  displayName: string | null;
  role: 'admin' | 'user';
  disabled: boolean;
  aiDailyLimit: number | null;
  createdAt: number;
  passkeys: number;
}

const MODES: { id: RegistrationMode; label: string; desc: string }[] = [
  { id: 'invite', label: 'Meghívóval', desc: 'Csak érvényes meghívókóddal' },
  { id: 'open', label: 'Nyitott', desc: 'Bárki regisztrálhat' },
  { id: 'closed', label: 'Zárt', desc: 'Senki nem regisztrálhat' },
];

export function AdminPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const reg = useQuery({
    queryKey: ['admin', 'registration'],
    queryFn: () => api<{ mode: RegistrationMode }>('/admin/registration'),
  });
  const inv = useQuery({
    queryKey: ['admin', 'invites'],
    queryFn: () => api<{ invites: Invite[] }>('/admin/invites').then((r) => r.invites),
  });
  const users = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => api<{ users: AdminUser[] }>('/admin/users').then((r) => r.users),
  });
  const [newInvite, setNewInvite] = useState(false);
  const [note, setNote] = useState('');
  const [maxUses, setMaxUses] = useState('1');
  const [created, setCreated] = useState<string | null>(null);
  const [delUser, setDelUser] = useState<AdminUser | null>(null);

  const onErr = (e: unknown) => toast(errorMessage(e), 'error');

  const setMode = useMutation({
    mutationFn: (mode: RegistrationMode) => api('/admin/registration', { method: 'PUT', body: { mode } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'registration'] }),
    onError: onErr,
  });
  const createInvite = useMutation({
    mutationFn: () =>
      api<{ code: string; invites: Invite[] }>('/admin/invites', {
        body: { note: note.trim() || undefined, maxUses: Math.max(1, Number(maxUses) || 1) },
      }),
    onSuccess: (r) => {
      qc.setQueryData(['admin', 'invites'], r.invites);
      setCreated(r.code);
      setNote('');
    },
    onError: onErr,
  });
  const delInvite = useMutation({
    mutationFn: (id: string) => api<{ invites: Invite[] }>(`/admin/invites/${id}`, { method: 'DELETE' }),
    onSuccess: (r) => qc.setQueryData(['admin', 'invites'], r.invites),
    onError: onErr,
  });
  const patchUser = useMutation({
    mutationFn: ({ id, ...body }: { id: string; role?: string; disabled?: boolean }) =>
      api<{ users: AdminUser[] }>(`/admin/users/${id}`, { method: 'PATCH', body }),
    onSuccess: (r) => qc.setQueryData(['admin', 'users'], r.users),
    onError: onErr,
  });
  const removeUser = useMutation({
    mutationFn: (id: string) => api<{ users: AdminUser[] }>(`/admin/users/${id}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      qc.setQueryData(['admin', 'users'], r.users);
      setDelUser(null);
      toast('Felhasználó törölve');
    },
    onError: onErr,
  });

  const inviteLink = (code: string) => `${location.origin}/regisztracio?meghivo=${encodeURIComponent(code)}`;

  return (
    <div className="space-y-7">
      <PageHeader title="Adminisztráció" subtitle="Felhasználók, regisztráció és meghívók" />

      <Section title="Regisztráció">
        <Card className="grid grid-cols-3 gap-2 p-2" role="radiogroup" aria-label="Regisztrációs mód">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={reg.data?.mode === m.id}
              onClick={() => setMode.mutate(m.id)}
              className={cn(
                'rounded-xl p-3 text-left transition',
                reg.data?.mode === m.id
                  ? 'bg-brand-900 text-white dark:bg-brand-400 dark:text-brand-900'
                  : 'hover:bg-black/5 dark:hover:bg-white/5',
              )}
            >
              <span className="block text-sm font-semibold">{m.label}</span>
              <span className="block text-xs opacity-75">{m.desc}</span>
            </button>
          ))}
        </Card>
      </Section>

      <Section
        title="Meghívókódok"
        action={
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => setNewInvite(true)}
          >
            Új meghívó
          </Button>
        }
      >
        <Card className="divide-y divide-line p-0">
          {inv.isLoading && <Skeleton className="m-4 h-10" />}
          {inv.data?.length === 0 && <p className="p-4 text-sm text-muted">Még nincs meghívókód.</p>}
          {inv.data?.map((i) => (
            <div key={i.id} className="flex items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-mono text-sm">
                  {i.hint}-••••-••••
                  {i.active ? <Badge tone="brand">aktív</Badge> : <Badge>lejárt</Badge>}
                </p>
                <p className="text-sm text-muted">
                  {i.note ? `${i.note} · ` : ''}
                  {i.uses}/{i.maxUses} felhasználva
                  {i.expiresAt ? ` · lejár: ${date(i.expiresAt)}` : ''}
                </p>
              </div>
              <button
                className="rounded-xl p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                aria-label="Meghívó törlése"
                onClick={() => delInvite.mutate(i.id)}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </Card>
      </Section>

      <Section title="Frissítés">
        <AdminUpdateSection />
      </Section>

      <Section title="Rendszer és mentések">
        <AdminSystemSection />
      </Section>

      <Section title="Élelmiszer-adatbázis">
        <AdminFoodDataSection />
      </Section>

      <Section title="Ételek szerkesztése és összevonása">
        <AdminFoodsSection />
      </Section>

      <Section title="AI (Groq)">
        <AdminAiSection />
      </Section>

      <Section title="Felhasználók">
        <Card className="divide-y divide-line p-0">
          {users.isLoading && <Skeleton className="m-4 h-10" />}
          {users.data?.map((u) => {
            const self = u.id === me.data?.id;
            return (
              <div key={u.id} className="flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {u.displayName || u.username}
                    {u.role === 'admin' && <Badge tone="brand">admin</Badge>}
                    {u.disabled && <Badge tone="red">letiltva</Badge>}
                    {self && <Badge>te</Badge>}
                  </p>
                  <p className="text-sm text-muted">
                    @{u.username} · {u.passkeys} passkey · regisztrált {relative(u.createdAt)}
                  </p>
                </div>
                {!self && (
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Shield className="h-4 w-4" />}
                      onClick={() =>
                        patchUser.mutate({ id: u.id, role: u.role === 'admin' ? 'user' : 'admin' })
                      }
                    >
                      {u.role === 'admin' ? 'Admin jog el' : 'Adminná'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<UserX className="h-4 w-4" />}
                      onClick={() => patchUser.mutate({ id: u.id, disabled: !u.disabled })}
                    >
                      {u.disabled ? 'Engedélyez' : 'Letilt'}
                    </Button>
                    <button
                      className="rounded-xl p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                      aria-label={`${u.username} törlése`}
                      onClick={() => setDelUser(u)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      </Section>

      <Sheet
        open={newInvite}
        onClose={() => {
          setNewInvite(false);
          setCreated(null);
        }}
        title={created ? 'Meghívó elkészült' : 'Új meghívó'}
        footer={
          created ? (
            <Button
              block
              icon={<Link2 className="h-4 w-4" />}
              onClick={() =>
                navigator.clipboard.writeText(inviteLink(created)).then(() => toast('Link másolva'))
              }
            >
              Meghívó link másolása
            </Button>
          ) : (
            <Button block loading={createInvite.isPending} onClick={() => createInvite.mutate()}>
              Létrehozás
            </Button>
          )
        }
      >
        {created ? (
          <div className="space-y-3">
            <Alert tone="warn">A kódot csak most látod – küldd el a meghívottnak.</Alert>
            <button
              className="flex w-full items-center justify-between rounded-2xl border border-line bg-surface p-4 font-mono text-lg tracking-wider"
              onClick={() => navigator.clipboard.writeText(created).then(() => toast('Kód másolva'))}
            >
              {created} <Copy className="h-4 w-4 text-muted" aria-label="Másolás" />
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <Field
              label="Megjegyzés (kinek szól)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={80}
            />
            <Field
              label="Felhasználások száma"
              inputMode="numeric"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ''))}
              hint="A meghívó 14 nap múlva lejár."
            />
          </div>
        )}
      </Sheet>

      <Sheet
        open={!!delUser}
        onClose={() => setDelUser(null)}
        title="Felhasználó törlése"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setDelUser(null)}>
              Mégse
            </Button>
            <Button
              variant="danger"
              block
              loading={removeUser.isPending}
              onClick={() => delUser && removeUser.mutate(delUser.id)}
            >
              Végleges törlés
            </Button>
          </div>
        }
      >
        <p>
          <strong>@{delUser?.username}</strong> fiókja és minden adata (napló, mérések, receptek) véglegesen
          törlődik. Ez nem vonható vissza.
        </p>
      </Sheet>
    </div>
  );
}
