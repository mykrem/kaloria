import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, PlugZap } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { num, parseNum } from '../../lib/format';
import { Alert, Badge, Button, Card, Field, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';

interface AiAdmin {
  configured: boolean;
  source: 'settings' | 'env' | null;
  masked: string | null;
  envKey: boolean;
  visionModel: string;
  textModel: string;
  visionModelOverride: string | null;
  textModelOverride: string | null;
  aiDailyLimit: number;
  aiPriceInput: number;
  aiPriceOutput: number;
  aiPriceVisionInput: number;
  aiPriceVisionOutput: number;
  allowUserKeys: boolean;
}
interface Usage {
  month: string;
  users: {
    userId: string | null;
    username: string | null;
    calls: number;
    failed: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    ownKeyCalls: number;
  }[];
  total: { calls: number; inputTokens: number; outputTokens: number; costUsd: number };
}

const usd = (v: number) =>
  new Intl.NumberFormat('hu-HU', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(v);

export function AdminAiSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'ai'], queryFn: () => api<AiAdmin>('/admin/ai') });
  const usage = useQuery({
    queryKey: ['admin', 'ai', 'usage'],
    queryFn: () => api<Usage>('/admin/ai/usage'),
  });
  const [key, setKey] = useState('');
  const [form, setForm] = useState({ vision: '', text: '', limit: '', pin: '', pout: '', vin: '', vout: '' });
  const [allowUser, setAllowUser] = useState(true);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    const d = q.data;
    if (!d) return;
    setForm({
      vision: d.visionModelOverride ?? '',
      text: d.textModelOverride ?? '',
      limit: String(d.aiDailyLimit),
      pin: String(d.aiPriceInput).replace('.', ','),
      pout: String(d.aiPriceOutput).replace('.', ','),
      vin: String(d.aiPriceVisionInput).replace('.', ','),
      vout: String(d.aiPriceVisionOutput).replace('.', ','),
    });
    setAllowUser(d.allowUserKeys);
  }, [q.data]);

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<AiAdmin>('/admin/ai', { method: 'PUT', body }),
    onSuccess: (d) => {
      qc.setQueryData(['admin', 'ai'], d);
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
      setKey('');
      toast('AI-beállítások mentve');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const runTest = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; message: string }>('/admin/ai/test', {
        body: key.trim() ? { key: key.trim() } : {},
      }),
    onSuccess: setTest,
    onError: (e) => setTest({ ok: false, message: errorMessage(e) }),
  });

  if (q.isLoading || !q.data) return <Skeleton className="h-64" />;
  const d = q.data;

  return (
    <div className="space-y-3">
      <Card className="space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-brand-600" aria-hidden />
          <p className="flex-1 font-medium">Groq API-kulcs</p>
          {d.configured ? (
            <Badge tone="brand">
              {d.source === 'env' ? 'környezeti változóból' : 'beállítva'} · {d.masked}
            </Badge>
          ) : (
            <Badge>nincs</Badge>
          )}
        </div>
        <Field
          label={d.configured ? 'Új kulcs (felülírja a jelenlegit)' : 'API-kulcs'}
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          hint="Titkosítva (AES-256-GCM) tárolódik a szerveren; a böngészőbe soha nem kerül vissza."
        />
        {test && <Alert tone={test.ok ? 'success' : 'error'}>{test.message}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            icon={<PlugZap className="h-4 w-4" />}
            loading={runTest.isPending}
            disabled={!key.trim() && !d.configured}
            onClick={() => runTest.mutate()}
          >
            Kapcsolat tesztelése
          </Button>
          <Button
            disabled={key.trim().length < 20}
            loading={save.isPending}
            onClick={() => save.mutate({ key: key.trim() })}
          >
            Kulcs mentése
          </Button>
          {d.source === 'settings' && (
            <Button variant="ghost" onClick={() => save.mutate({ key: null })}>
              Törlés{d.envKey ? ' (vissza az env-kulcsra)' : ''}
            </Button>
          )}
        </div>
      </Card>

      <Card className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Vision modell"
            placeholder={d.visionModel}
            value={form.vision}
            onChange={(e) => setForm({ ...form, vision: e.target.value })}
          />
          <Field
            label="Szöveges modell"
            placeholder={d.textModel}
            value={form.text}
            onChange={(e) => setForm({ ...form, text: e.target.value })}
          />
          <Field
            label="Napi limit / fő"
            inputMode="numeric"
            suffix="hívás"
            hint="0 = korlátlan (a felhasználók nem látnak számlálót)"
            value={form.limit}
            onChange={(e) => setForm({ ...form, limit: e.target.value })}
          />
          <div />
          <Field
            label="Szöveges ár: bemenet"
            inputMode="decimal"
            suffix="$/1M"
            value={form.pin}
            onChange={(e) => setForm({ ...form, pin: e.target.value })}
          />
          <Field
            label="Szöveges ár: kimenet"
            inputMode="decimal"
            suffix="$/1M"
            value={form.pout}
            onChange={(e) => setForm({ ...form, pout: e.target.value })}
          />
          <Field
            label="Vision ár: bemenet"
            inputMode="decimal"
            suffix="$/1M"
            value={form.vin}
            onChange={(e) => setForm({ ...form, vin: e.target.value })}
          />
          <Field
            label="Vision ár: kimenet"
            inputMode="decimal"
            suffix="$/1M"
            value={form.vout}
            onChange={(e) => setForm({ ...form, vout: e.target.value })}
          />
        </div>
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="h-5 w-5 accent-brand-600"
            checked={allowUser}
            onChange={(e) => setAllowUser(e.target.checked)}
          />
          A felhasználók megadhatnak saját Groq-kulcsot (arra nem vonatkozik a napi limit)
        </label>
        <Button
          block
          loading={save.isPending}
          onClick={() =>
            save.mutate({
              visionModel: form.vision.trim() || null,
              textModel: form.text.trim() || null,
              aiDailyLimit: parseNum(form.limit) ?? d.aiDailyLimit,
              aiPriceInput: parseNum(form.pin) ?? d.aiPriceInput,
              aiPriceOutput: parseNum(form.pout) ?? d.aiPriceOutput,
              aiPriceVisionInput: parseNum(form.vin) ?? d.aiPriceVisionInput,
              aiPriceVisionOutput: parseNum(form.vout) ?? d.aiPriceVisionOutput,
              allowUserKeys: allowUser,
            })
          }
        >
          Beállítások mentése
        </Button>
      </Card>

      {usage.data && (
        <Card className="space-y-2 p-0">
          <div className="flex items-baseline justify-between px-4 pt-3.5">
            <p className="font-medium">Felhasználás – {usage.data.month}</p>
            <p className="text-sm tabular-nums text-muted">
              {num(usage.data.total.calls)} hívás · ≈ {usd(usage.data.total.costUsd)}
            </p>
          </div>
          {usage.data.users.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted">Ebben a hónapban még nem volt AI-hívás.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-1 font-medium">Felhasználó</th>
                  <th className="px-2 py-1 text-right font-medium">Hívás</th>
                  <th className="px-2 py-1 text-right font-medium">Token</th>
                  <th className="px-4 py-1 text-right font-medium">Költség</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line border-t border-line">
                {usage.data.users.map((u) => (
                  <tr key={u.userId ?? 'rendszer'}>
                    <td className="px-4 py-2">
                      {u.username ?? <span className="text-muted">rendszer (fordítás)</span>}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {num(u.calls)}
                      {u.failed > 0 && <span className="text-red-600"> ({num(u.failed)} hiba)</span>}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {num((u.inputTokens + u.outputTokens) / 1000, 1)}k
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{usd(u.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="px-4 pb-3 text-xs text-muted">
            Becslés a megadott tokenárak alapján; a saját kulcsos hívások díját a Groq a felhasználónak
            számlázza.
          </p>
        </Card>
      )}
    </div>
  );
}
