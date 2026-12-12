import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Check, Database, Mic, MicOff, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  scaleNutrients,
  sumNutrients,
  todayISO,
  type AiItem,
  type AiStatus,
  type TextAnalysis,
  type TextItem,
} from '@kaloria/shared';
import { api, ApiError, errorMessage } from '../lib/api';
import { num, parseNum } from '../lib/format';
import { defaultMealId, useDay, useSaveEntry } from '../lib/diary';
import { Alert, Badge, Button, Card, PageHeader, Skeleton } from '../components/ui';
import { ConfidenceMeter, MacroLine } from '../components/food';
import { useToast } from '../components/toast';
import { cn } from '../lib/cn';

interface EditItem extends TextItem {
  key: string;
  /** az eredeti becslés (a gramm módosításakor arányosan skálázunk) */
  base: AiItem;
  gramsText: string;
  include: boolean;
}

const toEdit = (it: TextItem, i: number): EditItem => ({
  ...it,
  key: `${i}-${it.name}`,
  base: it,
  gramsText: String(Math.round(it.grams)),
  include: true,
});

/** AI-rögzítés: szöveges (gépelt vagy diktált) leírásból; a tételeket a helyi adatbázisból számoljuk. */
export function CapturePage() {
  const [params] = useSearchParams();
  const date = params.get('datum') ?? todayISO();
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meal, setMeal] = useState<TextAnalysis | null>(null);
  const qc = useQueryClient();

  async function analyze(text: string) {
    setBusy(true);
    setError(null);
    try {
      setMeal((await api<{ analysis: TextAnalysis }>('/ai/text', { body: { text } })).analysis);
      // az újonnan generált AI-ételek azonnal kereshetők
      void qc.invalidateQueries({ queryKey: ['search'] });
    } catch (e) {
      setError(
        e instanceof ApiError && e.offline ? 'Az AI-elemzéshez internetkapcsolat kell.' : errorMessage(e),
      );
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
    }
  }

  const st = status.data;
  // saját kulcs vagy 0-s limit (korlátlan): nincs számláló
  const left = st && !st.ownKey && st.limit > 0 ? Math.max(0, st.limit - st.usedToday) : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI-rögzítés"
        subtitle={
          st?.ownKey
            ? 'Saját kulccsal'
            : left !== null
              ? `Ma még ${num(left)} elemzés érhető el`
              : 'Írd le vagy mondd el, mit ettél'
        }
      />

      {st && !st.configured && (
        <Alert tone="info" title="Az AI-funkciók nincsenek beállítva">
          Az adminisztrátor az Admin → AI menüben adhat meg Groq API-kulcsot.{' '}
          <Link to="/kereses" className="font-medium underline">
            Keresés vagy kézi rögzítés →
          </Link>
        </Alert>
      )}
      {error && (
        <Alert tone="error">
          {error}{' '}
          <Link to="/kereses" className="font-medium underline">
            Keresés
          </Link>
        </Alert>
      )}

      {!meal && <TextInput busy={busy} disabled={st ? !st.configured : true} onSubmit={analyze} />}

      {busy && (
        <Card className="space-y-3" aria-live="polite">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Sparkles className="h-4 w-4 animate-pulse text-brand-600" /> Elemzés folyamatban…
          </p>
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-6 w-1/2" />
        </Card>
      )}

      {meal && <MealResult analysis={meal} date={date} onReset={() => setMeal(null)} />}
    </div>
  );
}

type SpeechRec = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult:
    ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

function TextInput({
  busy,
  disabled,
  onSubmit,
}: {
  busy: boolean;
  disabled: boolean;
  onSubmit: (t: string) => void;
}) {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const rec = useRef<SpeechRec | null>(null);
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRec;
    webkitSpeechRecognition?: new () => SpeechRec;
  };
  const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;

  useEffect(() => () => rec.current?.stop(), []);

  const toggleMic = () => {
    if (!SR) return;
    if (listening) {
      rec.current?.stop();
      return;
    }
    const r = new SR();
    r.lang = 'hu-HU';
    r.interimResults = true;
    r.continuous = true;
    const startText = text ? text.trimEnd() + ' ' : '';
    r.onresult = (e) => {
      let t = '';
      for (let i = 0; i < e.results.length; i++) t += e.results[i]![0]!.transcript;
      setText(startText + t);
    };
    r.onend = () => setListening(false);
    r.onerror = (e) => {
      setListening(false);
      setMicError(
        e.error === 'not-allowed'
          ? 'A mikrofon használata nincs engedélyezve.'
          : 'A diktálás most nem sikerült.',
      );
    };
    setMicError(null);
    rec.current = r;
    r.start();
    setListening(true);
  };

  return (
    <Card className="space-y-3">
      <label htmlFor="ai-text" className="text-sm font-medium">
        Mit ettél?
      </label>
      <textarea
        id="ai-text"
        rows={4}
        maxLength={1000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="pl. két szelet teljes kiőrlésű kenyér vajjal és sonkával, egy bögre tejeskávé"
        className="w-full resize-none rounded-2xl border border-line bg-card p-3 text-[15px] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
      />
      {micError && <p className="text-sm text-red-600">{micError}</p>}
      <div className="flex gap-2">
        {SR && (
          <Button
            variant="secondary"
            onClick={toggleMic}
            aria-pressed={listening}
            icon={listening ? <MicOff className="h-5 w-5 text-red-600" /> : <Mic className="h-5 w-5" />}
          >
            {listening ? 'Leállítás' : 'Diktálás'}
          </Button>
        )}
        <Button
          block
          loading={busy}
          disabled={disabled || text.trim().length < 2}
          onClick={() => onSubmit(text.trim())}
          icon={<Sparkles className="h-4 w-4" />}
        >
          Elemzés
        </Button>
      </div>
    </Card>
  );
}

function MealResult({
  analysis,
  date,
  onReset,
}: {
  analysis: TextAnalysis;
  date: string;
  onReset: () => void;
}) {
  const [items, setItems] = useState<EditItem[]>(() => analysis.items.map(toEdit));
  const day = useDay(date);
  const meals = day.data?.meals.filter((m) => !m.archived) ?? [];
  const [params] = useSearchParams();
  const [meal, setMeal] = useState<string | null>(params.get('etkezes'));
  const mealId = meal ?? defaultMealId(day.data);
  const save = useSaveEntry();
  const nav = useNavigate();
  const toast = useToast();

  const update = (key: string, patch: Partial<EditItem>) =>
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const setGrams = (it: EditItem, v: string) => {
    const g = parseNum(v);
    if (g && g > 0 && it.base.grams > 0) {
      const n = scaleNutrients(it.base, (g / it.base.grams) * 100);
      const ratio = g / it.base.grams;
      update(it.key, {
        ...n,
        grams: g,
        amount:
          it.base.unit === 'g' || it.base.unit === 'ml' ? g : Math.round(it.base.amount * ratio * 100) / 100,
        gramsText: v,
      });
    } else update(it.key, { gramsText: v });
  };

  const chosen = items.filter((i) => i.include);
  const total = sumNutrients(chosen);

  if (!analysis.isFood || analysis.items.length === 0)
    return (
      <Card className="space-y-3 text-center">
        <p className="font-medium">Nem ismertem fel ételt.</p>
        {analysis.warnings.map((w) => (
          <p key={w} className="text-sm text-muted">
            {w}
          </p>
        ))}
        <Button variant="secondary" onClick={onReset}>
          Új próbálkozás
        </Button>
      </Card>
    );

  return (
    <div className="space-y-3">
      <Card className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="font-semibold">Becslés · {num(total.kcal)} kcal</p>
          <div className="w-28">
            <ConfidenceMeter value={analysis.confidence} />
          </div>
        </div>
        <MacroLine n={total} />
        <p className="text-xs text-muted">
          A helyi adatbázisban megtalált ételeket onnan számoljuk; az újakat AI-ételként elmentjük, így
          legközelebb kereshetők. Ellenőrizd a mennyiségeket mentés előtt.
        </p>
      </Card>
      {analysis.warnings.length > 0 && (
        <Alert tone="warn">
          <ul className="list-disc pl-4">
            {analysis.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Alert>
      )}
      <Card className="overflow-hidden p-0">
        <ul className="divide-y divide-line">
          {items.map((it) => (
            <li key={it.key} className={cn('space-y-2 px-4 py-3', !it.include && 'opacity-50')}>
              <div className="flex items-center gap-2">
                <button
                  role="checkbox"
                  aria-checked={it.include}
                  aria-label={`${it.name} hozzáadása`}
                  onClick={() => update(it.key, { include: !it.include })}
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border',
                    it.include ? 'border-transparent bg-brand-600 text-white' : 'border-line',
                  )}
                >
                  {it.include && <Check className="h-4 w-4" />}
                </button>
                <input
                  aria-label="Megnevezés"
                  value={it.name}
                  onChange={(e) => update(it.key, { name: e.target.value })}
                  className="min-w-0 flex-1 bg-transparent font-medium outline-none focus:underline"
                />
                <span className="shrink-0 font-semibold tabular-nums">
                  {num(it.kcal)} <span className="text-sm font-normal text-muted">kcal</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-8 text-sm">
                <input
                  aria-label={`${it.name} tömege grammban`}
                  inputMode="decimal"
                  value={it.gramsText}
                  onChange={(e) => setGrams(it, e.target.value)}
                  className="h-9 w-20 rounded-xl border border-line bg-card px-2 text-right tabular-nums"
                />
                <span className="text-muted">g</span>
                <span className="w-14 shrink-0">
                  <ConfidenceMeter value={it.confidence} />
                </span>
                <MacroLine n={it} kcal={false} className="basis-full text-xs" />
              </div>
              <p className="flex flex-wrap items-center gap-2 pl-8 text-xs text-muted">
                {it.origin === 'local' ? (
                  <Badge tone="brand">
                    {it.food?.verified ? (
                      <BadgeCheck className="h-3 w-3" aria-hidden />
                    ) : (
                      <Database className="h-3 w-3" aria-hidden />
                    )}
                    Adatbázisból
                  </Badge>
                ) : it.origin === 'generated' ? (
                  <Badge tone="violet">
                    <Sparkles className="h-3 w-3" aria-hidden /> Új AI-étel
                  </Badge>
                ) : (
                  <Badge tone="violet">AI-becslés</Badge>
                )}
                {it.note}
              </p>
            </li>
          ))}
        </ul>
      </Card>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4" role="radiogroup" aria-label="Étkezés">
        {meals.map((m) => (
          <button
            key={m.id}
            role="radio"
            aria-checked={mealId === m.id}
            onClick={() => setMeal(m.id)}
            className={cn(
              'shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium',
              mealId === m.id
                ? 'border-transparent bg-brand-900 text-white dark:bg-brand-400 dark:text-brand-900'
                : 'border-line bg-card',
            )}
          >
            {m.name}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          aria-label="Elvetés"
          icon={<Trash2 className="h-4 w-4" />}
          onClick={onReset}
        />
        <Button
          block
          size="lg"
          disabled={chosen.length === 0}
          icon={<Plus className="h-5 w-5" />}
          onClick={async () => {
            for (const it of chosen) {
              // adatbázisbeli étel: a szerver számol belőle (és a top/legutóbbi listákban is megjelenik)
              if (it.food) {
                await save.mutateAsync({
                  input: {
                    id: crypto.randomUUID(),
                    date,
                    mealTypeId: mealId,
                    foodId: it.food.id,
                    name: it.name.trim() || it.food.name,
                    amount: it.grams,
                    unit: it.food.basis,
                  },
                });
                continue;
              }
              await save.mutateAsync({
                input: {
                  id: crypto.randomUUID(),
                  date,
                  mealTypeId: mealId,
                  name: it.name.trim() || 'AI-becslés',
                  amount: it.amount,
                  unit: it.unit,
                  grams: it.grams,
                  source: 'ai',
                  nutrients: {
                    kcal: it.kcal,
                    protein: it.protein,
                    carbs: it.carbs,
                    sugar: it.sugar,
                    fat: it.fat,
                    satFat: it.satFat,
                    fiber: it.fiber,
                    salt: it.salt,
                  },
                },
              });
            }
            toast(`${chosen.length} tétel hozzáadva`);
            nav(date === todayISO() ? '/' : `/?datum=${date}`);
          }}
        >
          Hozzáadás a naplóhoz
        </Button>
      </div>
    </div>
  );
}
