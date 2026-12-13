import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import type { FoodDto, FoodQuestions } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { num } from '../lib/format';
import { Alert, Button, Sheet, Skeleton } from './ui';
import { cn } from '../lib/cn';

type Question = FoodQuestions['questions'][number];
type Phase =
  | { kind: 'loading' }
  | { kind: 'existing'; food: FoodDto }
  | { kind: 'questions'; questions: Question[] }
  | { kind: 'error'; message: string };

/**
 * Interaktív AI-étel: előbb pontosító kérdések (elkészítés módja, méret, melyik rész…), a válaszokkal készül
 * el az étel. Ha már van ilyen nevű, felajánlja a meglévőt, vagy kérésre új változatot készít.
 */
export function AiFoodWizard({
  name,
  onClose,
  onCreated,
}: {
  /** null = zárva */
  name: string | null;
  onClose: () => void;
  onCreated: (food: FoodDto, existing: boolean) => void;
}) {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [custom, setCustom] = useState<Record<number, string>>({});
  const [creating, setCreating] = useState(false);

  async function ask(n: string, force = false) {
    setPhase({ kind: 'loading' });
    setAnswers({});
    setCustom({});
    try {
      const r = await api<{ existing: FoodDto | null; questions: Question[] }>('/foods/generate/questions', {
        body: { name: n, force },
      });
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
      if (r.existing) setPhase({ kind: 'existing', food: r.existing });
      else setPhase({ kind: 'questions', questions: r.questions });
    } catch (e) {
      setPhase({ kind: 'error', message: errorMessage(e) });
    }
  }

  useEffect(() => {
    if (name) void ask(name);
    // csak a név változására kérdezünk újra
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  const questions = phase.kind === 'questions' ? phase.questions : [];
  const answerOf = (i: number) => (custom[i]?.trim() ? custom[i]!.trim() : answers[i]);

  async function create() {
    if (!name) return;
    setCreating(true);
    try {
      const body = {
        name,
        answers: questions
          .map((q, i) => ({ question: q.question, answer: answerOf(i) ?? '' }))
          .filter((a) => a.answer),
      };
      const r = await api<{ food: FoodDto; existing: boolean }>('/foods/generate', { body });
      void qc.invalidateQueries({ queryKey: ['search'] });
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
      onCreated(r.food, r.existing);
    } catch (e) {
      setPhase({ kind: 'error', message: errorMessage(e) });
    } finally {
      setCreating(false);
    }
  }

  return (
    <Sheet
      open={name !== null}
      onClose={onClose}
      title={name ? `AI-étel: ${name}` : 'AI-étel'}
      footer={
        phase.kind === 'questions' ? (
          <Button
            block
            loading={creating}
            icon={<Sparkles className="h-4 w-4" />}
            onClick={() => void create()}
          >
            Étel létrehozása
          </Button>
        ) : phase.kind === 'existing' ? (
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => name && void ask(name, true)}>
              Másik változat
            </Button>
            <Button block onClick={() => onCreated(phase.food, true)}>
              Megnyitás
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4" data-testid="ai-food-wizard">
        {phase.kind === 'loading' && (
          <div className="space-y-3" aria-busy>
            <p className="text-sm text-muted">Az AI átgondolja, mit érdemes pontosítani…</p>
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-10" />
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-10" />
          </div>
        )}
        {phase.kind === 'error' && (
          <>
            <Alert tone="error">{phase.message}</Alert>
            <Button variant="secondary" onClick={() => name && void ask(name)}>
              Újra
            </Button>
          </>
        )}
        {phase.kind === 'existing' && (
          <div className="space-y-2 text-sm">
            <p>Már van ilyen étel az adatbázisban:</p>
            <div className="rounded-2xl bg-surface p-3">
              <p className="font-medium">{phase.food.name}</p>
              <p className="text-muted">
                {num(phase.food.kcal)} kcal / 100 {phase.food.basis}
                {phase.food.preparation ? ` · ${phase.food.preparation}` : ''}
              </p>
            </div>
            <p className="text-muted">
              Ha másképp készült (pl. sütve, panírozva) vagy más a fajtája, kérj egy másik változatot.
            </p>
          </div>
        )}
        {phase.kind === 'questions' && (
          <>
            <p className="text-sm text-muted">
              {questions.length
                ? 'Pár kérdés, hogy pontosabb legyen a tápérték. Amit nem tudsz, hagyd üresen – az AI a leggyakoribbat feltételezi.'
                : 'Nincs mit pontosítani – mehet a létrehozás.'}
            </p>
            {questions.map((q, i) => (
              <fieldset key={q.question} className="space-y-2">
                <legend className="mb-1 text-sm font-medium">{q.question}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {q.options.map((o) => {
                    const on = answers[i] === o && !custom[i]?.trim();
                    return (
                      <button
                        key={o}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          setAnswers((a) => ({ ...a, [i]: on ? '' : o }));
                          setCustom((c) => ({ ...c, [i]: '' }));
                        }}
                        className={cn(
                          'rounded-full border px-3 py-1.5 text-sm transition',
                          on
                            ? 'border-transparent bg-brand-900 text-white dark:bg-brand-400 dark:text-brand-900'
                            : 'border-line hover:bg-black/5 dark:hover:bg-white/5',
                        )}
                      >
                        {o}
                      </button>
                    );
                  })}
                </div>
                <input
                  value={custom[i] ?? ''}
                  onChange={(e) => setCustom((c) => ({ ...c, [i]: e.target.value }))}
                  placeholder="vagy írd be…"
                  aria-label={`Saját válasz: ${q.question}`}
                  maxLength={120}
                  className="h-10 w-full rounded-2xl border border-line bg-card px-3 text-[16px] focus:border-brand-500 focus:outline-none"
                />
              </fieldset>
            ))}
          </>
        )}
      </div>
    </Sheet>
  );
}
