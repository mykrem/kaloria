import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Check, ImagePlus, Mic, MicOff, Plus, ScanText, Sparkles, Trash2, Type } from 'lucide-react';
import {
  scaleNutrients,
  sumNutrients,
  todayISO,
  type AiItem,
  type AiStatus,
  type FoodDto,
  type LabelAnalysis,
  type MealAnalysis,
} from '@kaloria/shared';
import { api, ApiError, errorMessage } from '../lib/api';
import { resizeImage } from '../lib/image';
import { num, parseNum } from '../lib/format';
import { defaultMealId, useDay, useSaveEntry } from '../lib/diary';
import { Alert, Button, Card, PageHeader, Skeleton } from '../components/ui';
import { ConfidenceMeter, MacroLine } from '../components/food';
import { useToast } from '../components/toast';
import { cn } from '../lib/cn';
import { FoodFormPage } from './FoodForm';

type Mode = 'photo' | 'label' | 'text';

const MODES: { id: Mode; label: string; icon: typeof Camera }[] = [
  { id: 'photo', label: 'Ételfotó', icon: Camera },
  { id: 'label', label: 'Címke', icon: ScanText },
  { id: 'text', label: 'Szöveg', icon: Type },
];

interface EditItem extends AiItem {
  key: string;
  /** az eredeti becslés (a gramm módosításakor arányosan skálázunk) */
  base: AiItem;
  gramsText: string;
  include: boolean;
}

const toEdit = (it: AiItem, i: number): EditItem => ({
  ...it,
  key: `${i}-${it.name}`,
  base: it,
  gramsText: String(Math.round(it.grams)),
  include: true,
});

export function CapturePage() {
  const [params, setParams] = useSearchParams();
  const mode = (params.get('mod') as Mode) || 'photo';
  const date = params.get('datum') ?? todayISO();
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [meal, setMeal] = useState<MealAnalysis | null>(null);
  const [label, setLabel] = useState<LabelAnalysis | null>(null);
  const qc = useQueryClient();

  const setMode = (m: Mode) => {
    const next = new URLSearchParams(params);
    next.set('mod', m);
    setParams(next, { replace: true });
    reset();
  };
  const reset = () => {
    setMeal(null);
    setLabel(null);
    setPreview(null);
    setError(null);
  };

  async function run<T>(fn: () => Promise<T>, onOk: (r: T) => void) {
    setBusy(true);
    setError(null);
    try {
      onOk(await fn());
    } catch (e) {
      setError(
        e instanceof ApiError && e.offline ? 'Az AI-elemzéshez internetkapcsolat kell.' : errorMessage(e),
      );
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['ai', 'status'] });
    }
  }

  async function onImage(file: File) {
    reset();
    let dataUrl: string;
    try {
      dataUrl = await resizeImage(file);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setPreview(dataUrl);
    if (mode === 'label')
      await run(
        () => api<{ label: LabelAnalysis }>('/ai/label', { body: { image: dataUrl } }),
        (r) => setLabel(r.label),
      );
    else
      await run(
        () => api<{ analysis: MealAnalysis }>('/ai/photo', { body: { image: dataUrl } }),
        (r) => setMeal(r.analysis),
      );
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
              : 'Fotó, címke vagy szöveg alapján'
        }
      />

      <div
        className="flex gap-1 rounded-2xl bg-black/5 p-1 dark:bg-white/5"
        role="tablist"
        aria-label="Rögzítés módja"
      >
        {MODES.map(({ id, label: l, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={mode === id}
            onClick={() => setMode(id)}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-medium transition',
              mode === id ? 'bg-card shadow-sm' : 'text-muted',
            )}
          >
            <Icon className="h-4 w-4" aria-hidden /> {l}
          </button>
        ))}
      </div>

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
          <Link to="/elelmiszer/uj" className="font-medium underline">
            Kézi rögzítés
          </Link>
        </Alert>
      )}

      {mode !== 'text' && !meal && !label && (
        <ImagePicker
          busy={busy}
          preview={preview}
          disabled={st ? !st.configured : true}
          hint={
            mode === 'label'
              ? 'Fényképezd le a tápérték-táblázatot egyenesen, jó fényben. A termék a saját adatbázisodba kerül.'
              : 'Fényképezd le a tányért felülről. Egy evőeszköz a képen segít az adag becslésében.'
          }
          onFile={onImage}
        />
      )}

      {mode === 'text' && !meal && (
        <TextInput
          busy={busy}
          disabled={st ? !st.configured : true}
          onSubmit={(text) =>
            run(
              () => api<{ analysis: MealAnalysis }>('/ai/text', { body: { text } }),
              (r) => setMeal(r.analysis),
            )
          }
        />
      )}

      {busy && (
        <Card className="space-y-3" aria-live="polite">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Sparkles className="h-4 w-4 animate-pulse text-brand-600" /> Elemzés folyamatban…
          </p>
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-6 w-1/2" />
        </Card>
      )}

      {meal && <MealResult analysis={meal} date={date} preview={preview} onReset={reset} />}
      {label && <LabelResult label={label} date={date} onReset={reset} />}
    </div>
  );
}

function ImagePicker({
  busy,
  preview,
  disabled,
  hint,
  onFile,
}: {
  busy: boolean;
  preview: string | null;
  disabled: boolean;
  hint: string;
  onFile: (f: File) => void;
}) {
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) onFile(f);
  };
  return (
    <Card className="space-y-4 text-center">
      {preview ? (
        <img src={preview} alt="A kiválasztott kép" className="mx-auto max-h-72 rounded-2xl object-contain" />
      ) : (
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-brand-100 text-brand-700 dark:bg-brand-900/60 dark:text-brand-300">
          <Camera className="h-9 w-9" aria-hidden />
        </div>
      )}
      <p className="text-sm text-muted">{hint}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button
          size="lg"
          icon={<Camera className="h-5 w-5" />}
          disabled={disabled || busy}
          onClick={() => cam.current?.click()}
        >
          Fotó
        </Button>
        <Button
          size="lg"
          variant="secondary"
          icon={<ImagePlus className="h-5 w-5" />}
          disabled={disabled || busy}
          onClick={() => gal.current?.click()}
        >
          Galéria
        </Button>
      </div>
      <input
        ref={cam}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={pick}
        aria-label="Fénykép készítése"
        data-testid="camera-input"
      />
      <input
        ref={gal}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic"
        className="hidden"
        onChange={pick}
        aria-label="Kép kiválasztása"
        data-testid="gallery-input"
      />
      <p className="text-xs text-muted">
        A képet kicsinyítve, metaadatok nélkül küldjük el, és elemzés után nem tároljuk.
      </p>
    </Card>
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
  preview,
  onReset,
}: {
  analysis: MealAnalysis;
  date: string;
  preview: string | null;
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
      {preview && (
        <img
          src={preview}
          alt="Az elemzett étel"
          className="max-h-48 w-full rounded-[var(--radius-card)] object-cover"
        />
      )}
      <Card className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="font-semibold">Becslés · {num(total.kcal)} kcal</p>
          <div className="w-28">
            <ConfidenceMeter value={analysis.confidence} />
          </div>
        </div>
        <MacroLine n={total} />
        <p className="text-xs text-muted">
          Az AI javaslata – ellenőrizd és módosítsd a mennyiségeket mentés előtt.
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
              {it.note && <p className="pl-8 text-xs text-muted">{it.note}</p>}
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

function LabelResult({ label, date, onReset }: { label: LabelAnalysis; date: string; onReset: () => void }) {
  const nav = useNavigate();
  const [params] = useSearchParams();
  if (!label.isLabel)
    return (
      <Card className="space-y-3 text-center">
        <p className="font-medium">Nem találtam tápérték-címkét a képen.</p>
        <Button variant="secondary" onClick={onReset}>
          Új fotó
        </Button>
      </Card>
    );
  const etk = params.get('etkezes');
  return (
    <div className="space-y-3">
      <Card className="flex items-center justify-between gap-3">
        <div>
          <p className="font-semibold">Leolvasott címke</p>
          <p className="text-sm text-muted">Ellenőrizd az értékeket, majd mentsd az adatbázisba.</p>
        </div>
        <div className="w-28">
          <ConfidenceMeter value={label.confidence} />
        </div>
      </Card>
      {label.warnings.length > 0 && (
        <Alert tone="warn">
          <ul className="list-disc pl-4">
            {label.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Alert>
      )}
      <FoodFormPage
        prefill={{
          name: label.name,
          brand: label.brand,
          barcode: label.barcode,
          basis: label.basis,
          servingSize: label.servingSize,
          servingLabel: label.servingLabel,
          ingredients: label.ingredients,
          allergens: label.allergens,
          nutrients: label,
          source: 'label',
          confidence: label.confidence,
        }}
        onSaved={(f: FoodDto) =>
          nav(`/hozzaadas?datum=${date}${etk ? `&etkezes=${etk}` : ''}&mutat=${f.id}`, { replace: true })
        }
      />
    </div>
  );
}
