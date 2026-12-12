import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ListChecks, Plus, Trash2 } from 'lucide-react';
import type { TemplateDto } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { templatesKey, useTemplates } from '../lib/diary';
import { num } from '../lib/format';
import { Button, Card, Sheet } from './ui';
import { MacroLine } from './food';
import { useConfirm } from './confirm';
import { useToast } from './toast';

/** Mentett menük: egy kattintással az egész étkezés a naplóba kerül. Üres listánál nem jelenik meg. */
export function TemplateList({ onLog }: { onLog: (t: TemplateDto) => Promise<void> }) {
  const q = useTemplates();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState<TemplateDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const list = q.data ?? [];
  if (list.length === 0) return null;

  async function log(t: TemplateDto) {
    setBusy(t.id);
    try {
      await onLog(t);
      setOpen(null);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function remove(t: TemplateDto) {
    const ok = await confirm({
      title: 'Menü törlése',
      message: `Törlöd a(z) „${t.name}” menüt? A naplóbejegyzéseid megmaradnak.`,
      confirmLabel: 'Törlés',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/templates/${t.id}`, { method: 'DELETE' });
      qc.setQueryData<TemplateDto[]>(templatesKey, (l) => l?.filter((x) => x.id !== t.id));
      setOpen(null);
      toast('Menü törölve', 'info');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  }

  return (
    <section aria-label="Mentett menük" className="space-y-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-muted">
        <ListChecks className="h-4 w-4" aria-hidden /> Mentett menük
      </h2>
      <Card className="overflow-hidden p-0" data-testid="template-list">
        <ul className="divide-y divide-line">
          {list.map((t) => (
            <li key={t.id} className="flex items-center">
              <button
                onClick={() => setOpen(t)}
                className="flex min-w-0 flex-1 flex-col py-3 pl-4 pr-2 text-left hover:bg-black/[.03] dark:hover:bg-white/[.03]"
              >
                <span className="truncate font-medium">{t.name}</span>
                <span className="truncate text-sm text-muted">
                  {t.items.length} tétel · {t.items.map((i) => i.name).join(', ')}
                </span>
              </button>
              <span className="shrink-0 text-sm font-semibold tabular-nums">{num(t.totals.kcal)} kcal</span>
              <button
                onClick={() => void log(t)}
                disabled={busy === t.id}
                aria-label={`Menü hozzáadása: ${t.name}`}
                className="mx-3 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-800 transition hover:bg-brand-200 active:scale-95 disabled:opacity-50 dark:bg-brand-900/60 dark:text-brand-200"
              >
                <Plus className="h-5 w-5" />
              </button>
            </li>
          ))}
        </ul>
      </Card>

      <Sheet
        open={!!open}
        onClose={() => setOpen(null)}
        title={open?.name ?? ''}
        footer={
          open && (
            <div className="flex gap-2">
              <Button
                variant="secondary"
                aria-label="Menü törlése"
                icon={<Trash2 className="h-4 w-4 text-red-600" />}
                onClick={() => void remove(open)}
              />
              <Button block loading={busy === open.id} onClick={() => void log(open)}>
                Hozzáadás a naplóhoz
                <span className="font-normal opacity-80">· {num(open.totals.kcal)} kcal</span>
              </Button>
            </div>
          )
        }
      >
        {open && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-surface p-3 text-sm">
              <MacroLine n={open.totals} />
            </div>
            <ul className="divide-y divide-line text-sm">
              {open.items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{i.name}</span>
                    <span className="text-muted tabular-nums">
                      {num(i.amount, 2)} {i.unit}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums">{num(i.kcal)} kcal</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">
              Az adatbázisban lévő ételek a mostani tápértékükkel kerülnek a naplóba.
            </p>
          </div>
        )}
      </Sheet>
    </section>
  );
}
