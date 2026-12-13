import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Combine, Flag, Pencil, Sparkles, X } from 'lucide-react';
import {
  SOURCE_LABELS,
  type AiDuplicateReport,
  type DuplicateFood,
  type DuplicateGroup,
  type FoodReportDto,
} from '@kaloria/shared';
import { api, errorMessage } from '../../lib/api';
import { date as fmtDate, num } from '../../lib/format';
import { Badge, Button, Card } from '../../components/ui';
import { useConfirm } from '../../components/confirm';
import { useToast } from '../../components/toast';
import { cn } from '../../lib/cn';

/**
 * Lehetséges duplikátumok (azonos név+márka vagy vonalkód): csoportonként kiválasztható, melyik maradjon;
 * a többi naplóbejegyzései, receptjei, kedvencei és egységei átkerülnek rá.
 */
export function DuplicatesCard({ onMerged }: { onMerged: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['admin', 'duplicates'],
    queryFn: () => api<{ groups: DuplicateGroup[] }>('/admin/foods/duplicates').then((r) => r.groups),
  });
  const merge = useMutation({
    mutationFn: (b: { targetId: string; sourceIds: string[] }) =>
      api<{ merged: number; entries: number }>('/admin/foods/merge', { body: b }),
    onSuccess: (r, v) => {
      toast(`${r.merged} tétel összevonva, ${r.entries} naplóbejegyzés áthelyezve.`, 'success');
      setAi((a) =>
        a ? { ...a, groups: a.groups.filter((g) => !g.foods.some((f) => v.sourceIds.includes(f.id))) } : a,
      );
      void qc.invalidateQueries({ queryKey: ['admin', 'duplicates'] });
      onMerged();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const [ai, setAi] = useState<AiDuplicateReport | null>(null);
  const aiCheck = useMutation({
    mutationFn: () => api<AiDuplicateReport>('/admin/foods/duplicates/ai', { body: {} }),
    onSuccess: (r) => {
      setAi(r);
      setOpen(true);
      toast(
        r.checked
          ? `AI-vizsgálat: ${r.checked} tétel, ${r.groups.length} duplikátum-csoport, ${r.issues.length} gyanús érték`
          : 'Nincs hasonló nevű, ellenőrizetlen tétel.',
        'success',
      );
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const base = q.data ?? [];
  // ami már szerepel egy alap csoportban, az AI-csoportban nem ismételjük
  const listed = new Set(base.flatMap((g) => g.foods.map((f) => f.id)));
  const groups = [...base, ...(ai?.groups ?? []).filter((g) => !g.foods.some((f) => listed.has(f.id)))];

  async function doMerge(g: DuplicateGroup) {
    const targetId = keep[g.key] ?? g.foods[0]!.id;
    const target = g.foods.find((f) => f.id === targetId)!;
    const others = g.foods.filter((f) => f.id !== targetId);
    const ok = await confirm({
      title: 'Összevonás',
      message: `A(z) „${target.name}” marad; ${others.length} másik tétel törlődik, a naplóbejegyzéseik, receptjeik és kedvenceik átkerülnek rá. Nem vonható vissza.`,
      confirmLabel: 'Összevonás',
      danger: true,
    });
    if (ok) merge.mutate({ targetId, sourceIds: others.map((f) => f.id) });
  }

  return (
    <Card className="space-y-3" data-testid="duplicates-card">
      <button
        className="flex w-full items-center gap-3 text-left"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <Combine className="h-5 w-5 shrink-0 text-brand-700 dark:text-brand-300" aria-hidden />
        <span className="flex-1">
          <span className="block font-medium">Lehetséges duplikátumok</span>
          <span className="block text-sm text-muted">
            {q.isLoading
              ? 'Keresés…'
              : groups.length
                ? `${groups.length} csoport – azonos név, vonalkód vagy tápérték${ai ? ', AI-vizsgálat' : ''}`
                : 'Nincs duplikált tétel.'}
          </span>
        </span>
        {groups.length > 0 && <Badge tone="amber">{groups.length}</Badge>}
      </button>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          icon={<Sparkles className="h-4 w-4 text-violet-600" />}
          loading={aiCheck.isPending}
          onClick={() => aiCheck.mutate()}
        >
          AI-vizsgálat
        </Button>
        <span className="text-xs text-muted">
          Hasonló nevű tételek: valódi duplikátumok és a nevükhöz nem illő tápértékek.
        </span>
      </div>
      {open && ai && ai.issues.length > 0 && (
        <div className="space-y-2" data-testid="ai-issues">
          <p className="text-sm font-medium">Gyanús tápértékek</p>
          <ul className="space-y-2">
            {ai.issues.map((i) => (
              <IssueRow key={i.food.id} food={i.food} note={i.note} />
            ))}
          </ul>
        </div>
      )}
      {open && groups.length > 0 && (
        <ul className="space-y-3">
          {groups.map((g) => {
            const targetId = keep[g.key] ?? g.foods[0]!.id;
            return (
              <li key={g.key} className="space-y-2 rounded-2xl border border-line p-3">
                <p className="text-xs font-medium text-muted">
                  {REASON[g.reason](g)} · válaszd ki, melyik maradjon
                </p>
                {g.note && <p className="text-sm">{g.note}</p>}
                <fieldset className="space-y-1">
                  <legend className="sr-only">Megmaradó tétel</legend>
                  {g.foods.map((f) => (
                    <label
                      key={f.id}
                      className={cn(
                        'flex items-start gap-3 rounded-xl p-2 text-sm',
                        targetId === f.id && 'bg-brand-50 dark:bg-brand-950/40',
                      )}
                    >
                      <input
                        type="radio"
                        name={`keep-${g.key}`}
                        checked={targetId === f.id}
                        onChange={() => setKeep((k) => ({ ...k, [g.key]: f.id }))}
                        className="mt-0.5 h-4 w-4 accent-brand-700"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">
                          {f.name}
                          {f.brand ? <span className="font-normal text-muted"> · {f.brand}</span> : null}
                        </span>
                        <span className="block text-muted">
                          {num(f.kcal)} kcal / 100 {f.basis} · {SOURCE_LABELS[f.source].label}
                          {f.verified ? ' · ellenőrzött' : ''} · {f.uses.entries} bejegyzés
                          {f.uses.recipes ? `, ${f.uses.recipes} recept` : ''}
                          {f.uses.favorites ? `, ${f.uses.favorites} kedvenc` : ''}
                        </span>
                      </span>
                      <Link
                        to={`/elelmiszer/${f.id}/szerkesztes`}
                        className="rounded-full p-1.5 text-muted hover:bg-black/5"
                        aria-label={`Szerkesztés: ${f.name}`}
                      >
                        <Pencil className="h-4 w-4" />
                      </Link>
                    </label>
                  ))}
                </fieldset>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Combine className="h-4 w-4" />}
                  loading={merge.isPending && merge.variables?.targetId === targetId}
                  onClick={() => void doMerge(g)}
                >
                  Összevonás
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

const REASON: Record<DuplicateGroup['reason'], (g: DuplicateGroup) => string> = {
  barcode: (g) => `Azonos vonalkód: ${g.key.slice(8)}`,
  name: () => 'Azonos név',
  nutrients: () => 'Eltérő név, azonos tápérték – ha nem ugyanaz az étel, javítsd a hibásat',
  ai: () => 'AI szerint ugyanaz',
};

function IssueRow({ food, note }: { food: DuplicateFood; note: string }) {
  return (
    <li className="flex items-start gap-3 rounded-2xl border border-line p-3 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{food.name}</span>
        <span className="block text-muted">
          {num(food.kcal)} kcal / 100 {food.basis}
          {food.preparation ? ` · ${food.preparation}` : ''} · {food.uses.entries} bejegyzés
        </span>
        <span className="block">{note}</span>
      </span>
      <Link
        to={`/elelmiszer/${food.id}/szerkesztes`}
        className="rounded-full p-1.5 text-muted hover:bg-black/5"
        aria-label={`Szerkesztés: ${food.name}`}
      >
        <Pencil className="h-4 w-4" />
      </Link>
    </li>
  );
}

const STATUS_LABEL: Record<FoodReportDto['status'], string> = {
  open: 'nyitott',
  resolved: 'javítva',
  rejected: 'elutasítva',
};

/** A felhasználók hibajelzései: megnyitható a tétel szerkesztése, majd javítottnak / elutasítottnak jelölhető. */
export function ReportsCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const q = useQuery({
    queryKey: ['admin', 'reports', all],
    queryFn: () =>
      api<{ reports: FoodReportDto[]; open: number }>(`/admin/reports?status=${all ? 'all' : 'open'}`),
  });
  const setStatus = useMutation({
    mutationFn: (b: { id: string; status: FoodReportDto['status'] }) =>
      api(`/admin/reports/${b.id}`, { method: 'PATCH', body: { status: b.status } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'reports'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const openCount = q.data?.open ?? 0;
  const reports = q.data?.reports ?? [];
  return (
    <Card className="space-y-3" data-testid="reports-card">
      <button
        className="flex w-full items-center gap-3 text-left"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <Flag className="h-5 w-5 shrink-0 text-brand-700 dark:text-brand-300" aria-hidden />
        <span className="flex-1">
          <span className="block font-medium">Hibajelzések</span>
          <span className="block text-sm text-muted">
            {openCount ? `${openCount} nyitott jelzés a felhasználóktól` : 'Nincs nyitott jelzés.'}
          </span>
        </span>
        {openCount > 0 && <Badge tone="amber">{openCount}</Badge>}
      </button>
      {open && (
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm text-muted">
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => setAll(e.target.checked)}
              className="h-4 w-4 accent-brand-700"
            />
            A lezártak is
          </label>
          {reports.length === 0 && <p className="text-sm text-muted">Nincs megjeleníthető jelzés.</p>}
          <ul className="space-y-2">
            {reports.map((r) => (
              <li key={r.id} className="space-y-2 rounded-2xl border border-line p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0">
                    <span className="block truncate font-medium">
                      {r.food ? r.food.name : '(törölt tétel)'}
                      {r.food?.brand ? (
                        <span className="font-normal text-muted"> · {r.food.brand}</span>
                      ) : null}
                    </span>
                    <span className="text-xs text-muted">
                      {r.user ?? 'ismeretlen'} · {fmtDate(new Date(r.createdAt))}
                    </span>
                  </p>
                  <Badge tone={r.status === 'open' ? 'amber' : 'neutral'}>{STATUS_LABEL[r.status]}</Badge>
                </div>
                <p className="whitespace-pre-wrap">{r.message}</p>
                <div className="flex flex-wrap gap-2">
                  {r.food && (
                    <Link
                      to={`/elelmiszer/${r.food.id}/szerkesztes`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line px-3 text-sm"
                    >
                      <Pencil className="h-4 w-4" aria-hidden /> Szerkesztés
                    </Link>
                  )}
                  {r.status === 'open' ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Check className="h-4 w-4" />}
                        onClick={() => setStatus.mutate({ id: r.id, status: 'resolved' })}
                      >
                        Javítva
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<X className="h-4 w-4" />}
                        onClick={() => setStatus.mutate({ id: r.id, status: 'rejected' })}
                      >
                        Elutasítás
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setStatus.mutate({ id: r.id, status: 'open' })}
                    >
                      Újranyitás
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
