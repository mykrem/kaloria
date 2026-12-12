import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { FileJson, FileSpreadsheet, Trash2, Upload } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { Alert, Button, Card, Field, PageHeader, Section, Sheet } from '../../components/ui';
import { useToast } from '../../components/toast';
import { useMe, useSetMe } from '../../auth/useAuth';
import { clearOutbox } from '../../lib/outbox';
import { num } from '../../lib/format';

/** A böngésző letölti a fájlt (a munkamenet-süti miatt same-origin link). */
function download(path: string) {
  const a = document.createElement('a');
  a.href = `/api${path}`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function DataPage() {
  const me = useMe();
  const setMe = useSetMe();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<Record<string, number> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [del, setDel] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function onImport(f: File) {
    setErr(null);
    setResult(null);
    setImporting(true);
    try {
      if (f.size > 10 * 1024 * 1024) throw new Error('A fájl túl nagy (max. 10 MB).');
      let data: unknown;
      try {
        data = JSON.parse(await f.text());
      } catch {
        throw new Error('A fájl nem érvényes JSON. Csak a Kalória JSON-exportja tölthető vissza.');
      }
      const r = await api<{ imported: Record<string, number> }>('/account/import', { body: data });
      setResult(r.imported);
      await qc.invalidateQueries();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setImporting(false);
    }
  }

  const LABELS: Record<string, string> = {
    entries: 'naplóbejegyzés',
    foods: 'étel',
    recipes: 'recept',
    water: 'vízbevitel',
    body: 'mérés',
    goals: 'cél',
    meals: 'étkezés',
    favorites: 'kedvenc',
  };

  return (
    <div className="space-y-5">
      <PageHeader back="/profil" title="Adataim" subtitle="Export, import és a fiók törlése" />

      <Section title="Export">
        <Card className="space-y-2">
          <Button
            block
            variant="secondary"
            icon={<FileSpreadsheet className="h-4 w-4" />}
            onClick={() => download('/account/export?format=csv')}
          >
            Napló letöltése (CSV, Excelhez)
          </Button>
          <Button
            block
            variant="secondary"
            icon={<FileJson className="h-4 w-4" />}
            onClick={() => download('/account/export?format=json')}
          >
            Teljes export (JSON)
          </Button>
          <p className="text-xs text-muted">
            A JSON-export minden adatodat tartalmazza (napló, saját ételek, receptek, célok, mérések), és
            visszatölthető – akár másik Kalória-szerveren is.
          </p>
        </Card>
      </Section>

      <Section title="Import">
        <Card className="space-y-3">
          <p className="text-sm text-muted">
            Korábbi JSON-export visszatöltése. A meglévő bejegyzéseket nem írja felül és nem duplikálja.
          </p>
          {err && <Alert tone="error">{err}</Alert>}
          {result && (
            <Alert tone="success" title="Import kész">
              {Object.entries(result)
                .filter(([k, v]) => v > 0 && LABELS[k])
                .map(([k, v]) => `${num(v)} ${LABELS[k]}`)
                .join(', ') || 'Nem volt új adat.'}
            </Alert>
          )}
          <Button
            block
            variant="secondary"
            loading={importing}
            icon={<Upload className="h-4 w-4" />}
            onClick={() => file.current?.click()}
          >
            JSON-fájl kiválasztása
          </Button>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label="Importálandó JSON-fájl"
            data-testid="import-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void onImport(f);
            }}
          />
        </Card>
      </Section>

      <Section title="Veszélyzóna">
        <Card className="space-y-3 border border-red-200 dark:border-red-900/60">
          <p className="text-sm">
            A fiók törlésével minden adatod (napló, saját ételek, receptek, mérések, passkey-ek) véglegesen
            törlődik. Előtte érdemes exportálni.
          </p>
          <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => setDel(true)}>
            Fiók törlése
          </Button>
        </Card>
      </Section>

      <Sheet
        open={del}
        onClose={() => setDel(false)}
        title="Fiók végleges törlése"
        footer={
          <Button
            block
            variant="danger"
            loading={deleting}
            disabled={confirm.trim().toLowerCase() !== (me.data?.username ?? '').toLowerCase()}
            onClick={async () => {
              setDeleting(true);
              try {
                await api('/account', { method: 'DELETE', body: { confirm } });
                await clearOutbox().catch(() => undefined);
                navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_USER_CACHE' });
                setMe(null);
                toast('A fiókod törölve.', 'info');
                nav('/belepes', { replace: true });
              } catch (e) {
                toast(errorMessage(e), 'error');
              } finally {
                setDeleting(false);
              }
            }}
          >
            Végleges törlés
          </Button>
        }
      >
        <div className="space-y-3">
          <Alert tone="warn">
            Ez nem vonható vissza. A passkey-t a telefonod jelszókezelőjéből külön törölheted.
          </Alert>
          <Field
            label={`Írd be a felhasználóneved: ${me.data?.username ?? ''}`}
            autoComplete="off"
            autoCapitalize="none"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
      </Sheet>
    </div>
  );
}
