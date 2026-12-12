import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { SOURCE_LABELS, type FoodDto } from '@kaloria/shared';
import { api } from '../lib/api';
import { Alert, PageHeader, Spinner } from '../components/ui';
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
 * Külső (OFF/USDA) találat ellenőrzése: az űrlap a külső adatokkal előtöltve (a címke képről be is
 * olvasható). Mentéskor ellenőrzött, közös tétel kerül a saját adatbázisba – a külső adat nem tárolódik.
 */
export function VerifyFoodPage() {
  const { sourceId } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const src = useQuery({
    queryKey: ['food', sourceId],
    queryFn: () => api<{ food: FoodDto }>(`/foods/${sourceId}`).then((r) => r.food),
    retry: false,
  });

  if (src.isLoading) return <Spinner />;
  if (!src.data)
    return <Alert tone="error">A külső találat már nem érhető el – keresd meg vagy olvasd be újra.</Alert>;
  const f = src.data;
  const back = safeBack(params.get('vissza'));

  return (
    <div className="space-y-4">
      <PageHeader title="Tápérték ellenőrzése" subtitle={f.name} back />
      <Alert tone="warn">
        Az adatok forrása: {SOURCE_LABELS[f.source].title}. Vesd össze a csomagolás címkéjével, javítsd, ami
        eltér, majd mentsd – ellenőrzött tételként a saját adatbázisba kerül.
      </Alert>
      <FoodFormPage
        prefill={fromFood(f)}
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
