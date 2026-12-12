import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiStatus } from '@kaloria/shared';
import { api, errorMessage } from '../../lib/api';
import { num } from '../../lib/format';
import { Alert, Button, Card, Field } from '../../components/ui';
import { useToast } from '../../components/toast';

/** Felhasználói AI-beállítások: napi keret (ha van), saját Groq-kulcs. */
export function aiSettingsVisible(st: AiStatus | undefined) {
  // 0 = korlátlan: nincs mit számolni; saját kulcs nélkül nincs mit beállítani
  return Boolean(st && (st.allowUserKeys || (st.configured && !st.ownKey && st.limit > 0)));
}

export function AiSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });
  const own = useQuery({
    queryKey: ['ai', 'ownkey'],
    queryFn: () => api<{ hasOwnKey: boolean; masked: string | null }>('/account/ai-key'),
  });
  const [key, setKey] = useState('');
  const [err, setErr] = useState<string | null>(null);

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
      {st && (st.ownKey || !st.configured || st.limit > 0) && (
        <p className="text-sm text-muted" data-testid="ai-usage">
          {!st.configured
            ? 'Az AI-funkciók nincsenek beállítva.'
            : st.ownKey
              ? 'Saját Groq-kulcsot használsz – nincs napi limit.'
              : `Ma ${num(st.usedToday)} / ${num(st.limit)} AI-elemzést használtál.`}
        </p>
      )}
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
            hint={
              st.limit > 0
                ? 'A saját kulccsal végzett elemzésekre nem vonatkozik a napi limit.'
                : 'A saját kulccsal a te Groq-fiókod költségére elemzel.'
            }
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
