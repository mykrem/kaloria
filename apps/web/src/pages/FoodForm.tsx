import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Barcode, Plus, ScanText, Trash2 } from 'lucide-react';
import {
  FoodInputSchema,
  kcalFromMacros,
  NUTRIENT_KEYS,
  NUTRIENT_LABELS,
  type DuplicateDetails,
  type FoodDto,
  type LabelAnalysis,
  type NutrientKey,
} from '@kaloria/shared';
import { api, ApiError, errorMessage } from '../lib/api';
import { num, parseNum } from '../lib/format';
import { Alert, Button, Card, Field, PageHeader, Spinner } from '../components/ui';
import { useToast } from '../components/toast';
import { BarcodeScanner } from '../components/BarcodeScanner';
import { resizeImage } from '../lib/image';

type Values = Record<NutrientKey, string>;
const emptyValues = Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, ''])) as Values;

export interface FoodPrefill {
  name?: string;
  brand?: string | null;
  barcode?: string | null;
  basis?: 'g' | 'ml';
  servingSize?: number | null;
  servingLabel?: string | null;
  ingredients?: string | null;
  allergens?: string | null;
  preparation?: string | null;
  nutrients?: Partial<Record<NutrientKey, number | null>>;
  source?: 'own' | 'label' | 'ai';
  confidence?: number;
}

const fmt = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','));

/** Kézi felvitel és szerkesztés. A címke-OCR (5. mérföldkő) ugyanezt az űrlapot tölti ki előre. */
export function FoodFormPage({
  prefill,
  onSaved,
  submitLabel,
}: {
  prefill?: FoodPrefill;
  onSaved?: (f: FoodDto) => void;
  submitLabel?: string;
}) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const editing = Boolean(id);
  const existing = useQuery({
    queryKey: ['food', id],
    queryFn: () => api<{ food: FoodDto }>(`/foods/${id}`).then((r) => r.food),
    enabled: editing,
  });

  const [name, setName] = useState(prefill?.name ?? params.get('nev') ?? '');
  const [brand, setBrand] = useState(prefill?.brand ?? '');
  const [barcode, setBarcode] = useState(prefill?.barcode ?? params.get('vonalkod') ?? '');
  const [basis, setBasis] = useState<'g' | 'ml'>(prefill?.basis ?? 'g');
  const [serving, setServing] = useState(fmt(prefill?.servingSize));
  const [servingLabel, setServingLabel] = useState(prefill?.servingLabel ?? '');
  const [pieceGrams, setPieceGrams] = useState('');
  const [ingredients, setIngredients] = useState(prefill?.ingredients ?? '');
  const [allergens, setAllergens] = useState(prefill?.allergens ?? '');
  const [preparation, setPreparation] = useState(prefill?.preparation ?? '');
  // a „db”-n kívüli egyedi egységek (pl. az adagbecslővel mentett szelet) szerkesztéskor megmaradnak
  const [otherUnits, setOtherUnits] = useState<FoodDto['units']>([]);
  const [source, setSource] = useState<'own' | 'label' | 'ai'>(prefill?.source ?? 'own');
  const [confidence, setConfidence] = useState(prefill?.confidence);
  const [scanBarcode, setScanBarcode] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanWarnings, setScanWarnings] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [vals, setVals] = useState<Values>(() => {
    const v = { ...emptyValues };
    for (const k of NUTRIENT_KEYS) v[k] = fmt(prefill?.nutrients?.[k]);
    return v;
  });
  const [error, setError] = useState<string | null>(null);
  /** már van ilyen étel (név+márka kis-/nagybetű és ékezet nélkül, vagy vonalkód): választás kell */
  const [dup, setDup] = useState<(DuplicateDetails & { message: string }) | null>(null);
  const dupRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (dup) dupRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [dup]);

  useEffect(() => {
    const f = existing.data;
    if (!f) return;
    setName(f.name);
    setBrand(f.brand ?? '');
    setBarcode(f.barcode ?? '');
    setBasis(f.basis);
    setServing(fmt(f.servingSize));
    setServingLabel(f.servingLabel ?? '');
    setPieceGrams(fmt(f.units.find((u) => u.unit === 'db')?.grams));
    setIngredients(f.ingredients ?? '');
    setAllergens(f.allergens ?? '');
    setPreparation(f.preparation ?? '');
    setOtherUnits(f.units.filter((u) => u.unit !== 'db'));
    setVals(Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, fmt(f[k])])) as Values);
  }, [existing.data]);

  const n = (k: NutrientKey) => parseNum(vals[k]);
  const calc = kcalFromMacros({
    protein: n('protein') ?? 0,
    carbs: n('carbs') ?? 0,
    fat: n('fat') ?? 0,
    fiber: n('fiber'),
  });
  const kcal = n('kcal');
  const mismatch = kcal !== null && calc > 0 && Math.abs(kcal - calc) / Math.max(kcal, calc) > 0.2;

  const save = useMutation({
    mutationFn: async (force: boolean = false) => {
      const body = {
        name,
        brand: brand || null,
        barcode: barcode || null,
        basis,
        servingSize: parseNum(serving),
        servingLabel: servingLabel || null,
        ingredients: ingredients || null,
        allergens: allergens || null,
        preparation: preparation.trim() || null,
        source,
        confidence,
        units: [
          ...(parseNum(pieceGrams) ? [{ unit: 'db', grams: parseNum(pieceGrams)! }] : []),
          ...otherUnits,
        ],
        kcal: kcal ?? calc,
        protein: n('protein') ?? 0,
        carbs: n('carbs') ?? 0,
        fat: n('fat') ?? 0,
        sugar: n('sugar'),
        satFat: n('satFat'),
        fiber: n('fiber'),
        salt: n('salt'),
      };
      const parsed = FoodInputSchema.safeParse(body);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Hibás adatok');
      const r = await api<{ food: FoodDto }>(
        editing ? `/foods/${id}` : force ? '/foods?duplikat=1' : '/foods',
        {
          method: editing ? 'PUT' : 'POST',
          body,
        },
      );
      return r.food;
    },
    onSuccess: (f) => {
      setDup(null);
      void qc.invalidateQueries({ queryKey: ['food'] });
      void qc.invalidateQueries({ queryKey: ['search'] });
      toast(editing ? 'Mentve' : 'Élelmiszer hozzáadva');
      if (onSaved) onSaved(f);
      else if (params.get('vissza')?.startsWith('/admin')) nav(params.get('vissza')!, { replace: true });
      else nav(`/kereses?q=${encodeURIComponent(f.name)}&mutat=${f.id}`, { replace: true });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'duplicate' && e.details)
        return setDup({ ...(e.details as DuplicateDetails), message: e.message });
      setError(errorMessage(e));
    },
  });

  const del = useMutation({
    mutationFn: () => api(`/foods/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['search'] });
      toast('Törölve');
      // az adminból nyitva oda térünk vissza (az ételadatbázis fülre)
      nav(params.get('vissza')?.startsWith('/admin') ? params.get('vissza')! : '/kereses', { replace: true });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  /** Tápérték-táblázat vagy -szöveg képről (AI): kitölti az űrlapot; a név/márka/vonalkód csak ha üres. */
  async function scanImage(file: File) {
    setScanning(true);
    try {
      const image = await resizeImage(file);
      const { label } = await api<{ label: LabelAnalysis }>('/ai/label', { body: { image } });
      if (!label.isLabel) {
        toast('Nem találtam tápértéket a képen.', 'error');
        return;
      }
      if (!name.trim()) setName(label.name);
      if (!brand.trim() && label.brand) setBrand(label.brand);
      if (!barcode && label.barcode) setBarcode(label.barcode);
      setBasis(label.basis);
      if (label.servingSize) setServing(fmt(label.servingSize));
      if (label.servingLabel) setServingLabel(label.servingLabel);
      if (label.ingredients) setIngredients(label.ingredients);
      if (label.allergens) setAllergens(label.allergens);
      setVals(Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, fmt(label[k])])) as Values);
      setSource('label');
      setConfidence(label.confidence);
      setScanWarnings(label.warnings);
      toast('Beolvasva – nézd át az értékeket');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setScanning(false);
    }
  }

  if (editing && existing.isLoading) return <Spinner />;

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setDup(null);
        save.mutate(false);
      }}
    >
      {!prefill && <PageHeader title={editing ? 'Élelmiszer szerkesztése' : 'Új élelmiszer'} back />}
      {error && <Alert tone="error">{error}</Alert>}
      <Card className="space-y-4">
        <Field label="Név" value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Márka" value={brand} onChange={(e) => setBrand(e.target.value)} />
          <Field
            label="Vonalkód"
            inputMode="numeric"
            value={barcode}
            onChange={(e) => setBarcode(e.target.value.replace(/\D/g, '').slice(0, 14))}
            action={
              <button
                type="button"
                aria-label="Vonalkód beolvasása kamerával"
                onClick={() => setScanBarcode(true)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-muted hover:bg-black/5 dark:hover:bg-white/10"
              >
                <Barcode className="h-5 w-5" />
              </button>
            }
          />
        </div>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">A tápértékek vonatkozása</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup">
            {(['g', 'ml'] as const).map((b) => (
              <button
                key={b}
                type="button"
                role="radio"
                aria-checked={basis === b}
                onClick={() => setBasis(b)}
                className={
                  basis === b
                    ? 'h-11 rounded-2xl bg-brand-900 font-medium text-white dark:bg-brand-400 dark:text-brand-900'
                    : 'h-11 rounded-2xl border border-line'
                }
              >
                100 {b}
              </button>
            ))}
          </div>
        </fieldset>
      </Card>

      <Card className="flex items-center gap-3">
        <div className="flex-1">
          <p className="font-medium">Beolvasás képről</p>
          <p className="text-sm text-muted">
            Fényképezd le a tápérték-táblázatot vagy -szöveget, az AI kitölti az értékeket.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          icon={<ScanText className="h-4 w-4" />}
          loading={scanning}
          onClick={() => fileRef.current?.click()}
        >
          Beolvasás
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          data-testid="label-scan-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void scanImage(f);
          }}
        />
      </Card>
      {scanWarnings.length > 0 && (
        <Alert tone="warn">
          <ul className="list-disc pl-4">
            {scanWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Alert>
      )}

      <Card className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-wider text-muted">Tápérték / 100 {basis}</p>
        <div className="grid grid-cols-2 gap-3">
          {NUTRIENT_KEYS.map((k) => (
            <Field
              key={k}
              label={NUTRIENT_LABELS[k].label}
              inputMode="decimal"
              value={vals[k]}
              suffix={NUTRIENT_LABELS[k].unit}
              placeholder={k === 'kcal' && calc ? num(calc) : undefined}
              onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value.replace(/[^\d,.]/g, '') }))}
            />
          ))}
        </div>
        {mismatch && (
          <Alert tone="warn">
            A megadott energia ({num(kcal)} kcal) jelentősen eltér a makrókból számolttól ({num(calc)} kcal).
            Ellenőrizd az értékeket.
          </Alert>
        )}
      </Card>

      <Card className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Adagméret"
            inputMode="decimal"
            suffix={basis}
            value={serving}
            onChange={(e) => setServing(e.target.value.replace(/[^\d,.]/g, ''))}
          />
          <Field
            label="Adag megnevezése"
            placeholder="pl. 1 szelet"
            value={servingLabel}
            onChange={(e) => setServingLabel(e.target.value)}
          />
        </div>
        <Field
          label="1 darab tömege (nem kötelező)"
          inputMode="decimal"
          suffix={basis}
          value={pieceGrams}
          onChange={(e) => setPieceGrams(e.target.value.replace(/[^\d,.]/g, ''))}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ingr" className="text-sm font-medium">
            Összetevők
          </label>
          <textarea
            id="ingr"
            rows={3}
            value={ingredients}
            onChange={(e) => setIngredients(e.target.value)}
            className="rounded-2xl border border-line bg-card p-3 text-[15px] focus:border-brand-500 focus:outline-none"
          />
        </div>
        <Field label="Allergének" value={allergens} onChange={(e) => setAllergens(e.target.value)} />
        <Field
          label="Elkészítés módja"
          value={preparation}
          maxLength={120}
          placeholder="pl. nyers, roston sült, panírozott, olajban sült"
          hint="Melyik állapotra vonatkozik a tápérték."
          onChange={(e) => setPreparation(e.target.value)}
        />
      </Card>

      {dup && (
        <Alert tone="warn" title="Már van ilyen étel">
          <div ref={dupRef} className="scroll-mb-28 space-y-3" data-testid="duplicate-warning">
            <p>{dup.message} Használd a meglévőt, vagy ha tényleg másik ételről van szó, hozd létre mégis.</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  onSaved
                    ? onSaved(dup.food)
                    : nav(`/kereses?q=${encodeURIComponent(dup.food.name)}&mutat=${dup.food.id}`, {
                        replace: true,
                      })
                }
              >
                Meglévő megnyitása
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={save.isPending}
                onClick={() => save.mutate(true)}
              >
                Mégis létrehozom
              </Button>
            </div>
          </div>
        </Alert>
      )}
      <div className="flex gap-2">
        {editing && (
          <Button
            type="button"
            variant="secondary"
            icon={<Trash2 className="h-4 w-4 text-red-600" />}
            loading={del.isPending}
            onClick={() => del.mutate()}
            aria-label="Törlés"
          />
        )}
        <Button
          type="submit"
          block
          size="lg"
          loading={save.isPending}
          icon={!editing && <Plus className="h-5 w-5" />}
        >
          {submitLabel ?? (editing ? 'Mentés' : 'Mentés az adatbázisba')}
        </Button>
      </div>
      {scanBarcode && (
        <BarcodeScanner
          onDetected={(code) => {
            setBarcode(code);
            setScanBarcode(false);
          }}
          onClose={() => setScanBarcode(false)}
        />
      )}
    </form>
  );
}
