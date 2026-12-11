import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiStatus } from '@kaloria/shared';
import { api, errorMessage } from '../../lib/api';
import { num } from '../../lib/format';
import { Alert, Button, Card, Field } from '../../components/ui';
import { useToast } from '../../components/toast';
import { useSetMe, useMe } from '../../auth/useAuth';

/** Felhasználói AI-beállítások: képek tárolása, saját Groq-kulcs. */
export function AiSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const setMe = useSetMe();
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });
  const own = useQuery({
    queryKey: ['ai', 'ownkey'],
    queryFn: () => api<{ hasOwnKey: boolean; masked: string | null }>('/account/ai-key'),
  });
  const [key, setKey] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const store = useMutation({
    mutationFn: (v: boolean) =>
      api('/account/settings', { method: 'PUT', body: { storeImages: v } }).then(() => v),
    onSuccess: (v) => {
      if (me.data) setMe({ ...me.data, storeImages: v });
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const saveKey = useMutation({
    mutationFn: (k: string | null) => api('/account/ai-key', { method: 'PUT', body: { key: k } }),
    onSuccess: () => {
      setKey('');
      setErr(null);
      void qc.invalidateQueries({ queryKey: ['ai'] });
      toast('Kulcs frissítve');
    },
    onError: (e) => setErr(errorMessage(e)),
  });

  const st = status.data;
  return (
    <Card className="space-y-4">
      {st && (
        <p className="text-sm text-muted">
          {!st.configured
            ? 'Az AI-funkciók nincsenek beállítva.'
            : st.ownKey
              ? 'Saját Groq-kulcsot használsz – nincs napi limit.'
              : `Ma ${num(st.usedToday)} / ${num(st.limit)} AI-elemzést használtál.`}
        </p>
      )}
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 h-5 w-5 accent-brand-600"
          checked={me.data?.storeImages ?? false}
          onChange={(e) => store.mutate(e.target.checked)}
        />
        <span>
          <span className="block font-medium">Képek megőrzése</span>
          <span className="block text-muted">
            Alapból az elemzett fotókat nem tároljuk. Bekapcsolva metaadatok nélkül a szerveren maradnak.
          </span>
        </span>
      </label>
      {st?.allowUserKeys && (
        <div className="space-y-2">
          <Field
            label={
              own.data?.hasOwnKey
                ? `Saját Groq-kulcs (${own.data.masked})`
                : 'Saját Groq-kulcs (nem kötelező)'
            }
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            hint="A saját kulccsal végzett elemzésekre nem vonatkozik a napi limit."
          />
          {err && <Alert tone="error">{err}</Alert>}
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={key.trim().length < 20}
              loading={saveKey.isPending}
              onClick={() => saveKey.mutate(key.trim())}
            >
              Mentés
            </Button>
            {own.data?.hasOwnKey && (
              <Button size="sm" variant="ghost" onClick={() => saveKey.mutate(null)}>
                Kulcs törlése
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
