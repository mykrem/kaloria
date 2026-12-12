import { useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ScanText } from 'lucide-react';
import { SOURCE_LABELS, type FoodDto, type LabelAnalysis } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { resizeImage } from '../lib/image';
import { Alert, Button, Card, PageHeader, Spinner } from '../components/ui';
import { useToast } from '../components/toast';
import { FoodFormPage, type FoodPrefill } from './FoodForm';

const fromFood = (f: FoodDto): FoodPrefill => ({
  name: f.name,
  brand: f.brand,
  barcode: f.barcode,
  basis: f.basis,
  servingSize: f.servingSize,
  servingLabel: f.servingLabel,
  ingredients: f.ingredients,
  allergens: f.allergens,
  nutrients: f,
  source: 'own',
});

/** Csak a saját alkalmazáson belüli útvonal lehet a visszatérés célja. */
const safeBack = (v: string | null) => (v && v.startsWith('/') && !v.startsWith('//') ? v : '/kereses');

/**
 * Külső (OFF/USDA) tétel ellenőrzése: szerkesztő nézet a külső adatokkal előtöltve, a csomagolás címkéje
 * be is olvasható. Mentéskor új, ellenőrzött tétel kerül a saját adatbázisba (a külső nem változik).
 */
export function VerifyFoodPage() {
  const { sourceId } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [prefill, setPrefill] = useState<FoodPrefill | null>(null);
  const [scanning, setScanning] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [gen, setGen] = useState(0);
  const src = useQuery({
    queryKey: ['food', sourceId],
    queryFn: () => api<{ food: FoodDto }>(`/foods/${sourceId}`).then((r) => r.food),
  });

  async function onLabel(file: File) {
    setScanning(true);
    try {
      const image = await resizeImage(file);
      const { label } = await api<{ label: LabelAnalysis }>('/ai/label', { body: { image } });
      if (!label.isLabel) {
        toast('Nem találtam tápérték-címkét a képen.', 'error');
        return;
      }
      const base = prefill ?? fromFood(src.data!);
      // a címke tápértékei felülírják a külső adatot; a név/márka/vonalkód csak ha üres volt
      setPrefill({
        ...base,
        name: base.name || label.name,
        brand: base.brand || label.brand,
        barcode: base.barcode || label.barcode,
        basis: label.basis,
        servingSize: label.servingSize ?? base.servingSize,
        servingLabel: label.servingLabel ?? base.servingLabel,
        ingredients: label.ingredients ?? base.ingredients,
        allergens: label.allergens ?? base.allergens,
        nutrients: label,
        source: 'label',
        confidence: label.confidence,
      });
      setWarnings(label.warnings);
      setGen((g) => g + 1);
      toast('Címke beolvasva – nézd át az értékeket');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setScanning(false);
    }
  }

  if (src.isLoading) return <Spinner />;
  if (!src.data) return <Alert tone="error">Az élelmiszer nem található.</Alert>;
  const f = src.data;
  const back = safeBack(params.get('vissza'));

  return (
    <div className="space-y-4">
      <PageHeader title="Tápérték ellenőrzése" subtitle={f.name} back />
      <Alert tone="warn">
        Az adatok forrása: {SOURCE_LABELS[f.source].title}. Vesd össze a csomagolás címkéjével, javítsd, ami
        eltér, majd mentsd – ellenőrzött tételként a saját adatbázisba kerül.
      </Alert>
      <Card className="flex items-center gap-3">
        <div className="flex-1">
          <p className="font-medium">Címke beolvasása</p>
          <p className="text-sm text-muted">
            Fényképezd le a tápérték-táblázatot, az AI kitölti az értékeket.
          </p>
        </div>
        <Button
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
          data-testid="verify-label-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void onLabel(file);
          }}
        />
      </Card>
      {warnings.length > 0 && (
        <Alert tone="warn">
          <ul className="list-disc pl-4">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Alert>
      )}
      <FoodFormPage
        key={gen}
        prefill={prefill ?? fromFood(f)}
        submitLabel="Ellenőrizve – mentés"
        onSaved={(saved) => {
          const u = new URL(back, location.origin);
          u.searchParams.set('mutat', saved.id);
          nav(`${u.pathname}${u.search}`, { replace: true });
        }}
      />
    </div>
  );
}
