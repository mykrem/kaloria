import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChefHat, Plus, Trash2, X } from 'lucide-react';
import { availableUnits, type FoodDto, type Nutrients } from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { num, parseNum } from '../lib/format';
import { Alert, Button, Card, EmptyState, Field, PageHeader, Sheet, Skeleton } from '../components/ui';
import { MacroLine } from '../components/food';
import { useToast } from '../components/toast';
import { SearchPage } from './Search';
import { useConfirm } from '../components/confirm';

interface RecipeListItem {
  id: string;
  name: string;
  servings: number;
  food: FoodDto | null;
  updatedAt: number;
}
interface RecipeDetail {
  id: string;
  foodId: string | null;
  name: string;
  servings: number;
  cookedWeight: number | null;
  notes: string | null;
  items: { food: FoodDto; amount: number; unit: string; n: Nutrients }[];
  perServing: Nutrients | null;
  per100g: Nutrients | null;
  totalWeight: number | null;
  servingGrams: number | null;
}
interface Preview {
  total: Nutrients;
  perServing: Nutrients;
  per100g: Nutrients;
  totalWeight: number;
  rawWeight: number;
}
interface Item {
  food: FoodDto;
  amount: string;
  unit: string;
}

export function RecipesPage() {
  const q = useQuery({
    queryKey: ['recipes'],
    queryFn: () => api<{ items: RecipeListItem[] }>('/recipes').then((r) => r.items),
  });
  return (
    <div className="space-y-4">
      <PageHeader
        back="/profil"
        title="Receptek"
        subtitle="Összetevőkből számolt tápérték, adagonként naplózható"
        action={
          <Link to="/receptek/uj">
            <Button size="sm" icon={<Plus className="h-4 w-4" />}>
              Új recept
            </Button>
          </Link>
        }
      />
      {q.isLoading && <Skeleton className="h-24" />}
      {q.data?.length === 0 && (
        <EmptyState icon={<ChefHat className="h-6 w-6" />} title="Még nincs recepted">
          Add meg az összetevőket és az adagszámot – a recept ezután ételként kereshető és naplózható.
        </EmptyState>
      )}
      {q.data && q.data.length > 0 && (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-line">
            {q.data.map((r) => (
              <li key={r.id}>
                <Link
                  to={`/receptek/${r.id}`}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-black/[.03]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{r.name}</p>
                    <p className="text-sm text-muted">{num(r.servings)} adag</p>
                  </div>
                  {r.food?.servingSize && (
                    <span className="text-sm tabular-nums text-muted">
                      {num((r.food.kcal * r.food.servingSize) / 100)} kcal/adag
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

export function RecipeEditPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const existing = useQuery({
    queryKey: ['recipe', id],
    queryFn: () => api<RecipeDetail>(`/recipes/${id}`),
    enabled: Boolean(id),
  });
  const [name, setName] = useState('');
  const [servings, setServings] = useState('2');
  const [cooked, setCooked] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const r = existing.data;
    if (!r) return;
    setName(r.name);
    setServings(String(r.servings).replace('.', ','));
    setCooked(r.cookedWeight ? String(r.cookedWeight).replace('.', ',') : '');
    setNotes(r.notes ?? '');
    setItems(
      r.items.map((i) => ({ food: i.food, amount: String(i.amount).replace('.', ','), unit: i.unit })),
    );
  }, [existing.data]);

  const body = () => ({
    name: name.trim(),
    servings: parseNum(servings) ?? 0,
    cookedWeight: parseNum(cooked),
    notes: notes.trim() || null,
    items: items.map((i) => ({ foodId: i.food.id, amount: parseNum(i.amount) ?? 0, unit: i.unit })),
  });

  // élő számítás (késleltetve)
  const sig = JSON.stringify([servings, cooked, items.map((i) => [i.food.id, i.amount, i.unit])]);
  useEffect(() => {
    const b = body();
    if (!b.items.length || !(b.servings > 0) || b.items.some((i) => !(i.amount > 0))) {
      setPreview(null);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      api<Preview>('/recipes/preview', { body: { ...b, name: b.name || 'előnézet' }, signal: ctl.signal })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 300);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const save = useMutation({
    mutationFn: () =>
      api<RecipeDetail>(id ? `/recipes/${id}` : '/recipes', { method: id ? 'PUT' : 'POST', body: body() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['recipes'] });
      void qc.invalidateQueries({ queryKey: ['recipe', id] });
      void qc.invalidateQueries({ queryKey: ['foods'] });
      toast('Recept elmentve');
      nav('/receptek');
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: () => api(`/recipes/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['recipes'] });
      toast('Recept törölve', 'info');
      nav('/receptek');
    },
    onError: (e) => setError(errorMessage(e)),
  });

  if (id && existing.isLoading) return <Skeleton className="h-96" />;

  return (
    <div className="space-y-4">
      <PageHeader title={id ? 'Recept szerkesztése' : 'Új recept'} back="/receptek" />
      {error && <Alert tone="error">{error}</Alert>}
      <Card className="space-y-3">
        <Field label="Név" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Adagok száma"
            inputMode="decimal"
            value={servings}
            onChange={(e) => setServings(e.target.value)}
          />
          <Field
            label="Kész tömeg"
            hint="Főzés után (nem kötelező)"
            inputMode="decimal"
            suffix="g"
            value={cooked}
            onChange={(e) => setCooked(e.target.value)}
          />
        </div>
      </Card>

      <Card className="space-y-3 p-0 pb-3">
        <p className="px-4 pt-3.5 font-semibold">Összetevők</p>
        {items.length === 0 && <p className="px-4 text-sm text-muted">Még nincs összetevő.</p>}
        <ul className="divide-y divide-line">
          {items.map((it, i) => (
            <li key={`${it.food.id}-${i}`} className="flex items-center gap-2 px-4 py-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{it.food.name}</span>
              <input
                aria-label={`${it.food.name} mennyisége`}
                inputMode="decimal"
                value={it.amount}
                onChange={(e) =>
                  setItems(items.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))
                }
                className="h-10 w-20 rounded-xl border border-line bg-card px-2 text-right tabular-nums"
              />
              <select
                aria-label={`${it.food.name} egysége`}
                value={it.unit}
                onChange={(e) =>
                  setItems(items.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))
                }
                className="h-10 rounded-xl border border-line bg-card px-2 text-sm"
              >
                {availableUnits(it.food).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
              <button
                aria-label={`${it.food.name} eltávolítása`}
                className="rounded-lg p-1.5 text-muted hover:text-red-600"
                onClick={() => setItems(items.filter((_, j) => j !== i))}
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
        <div className="px-4">
          <Button
            variant="secondary"
            size="sm"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => setPicking(true)}
          >
            Összetevő hozzáadása
          </Button>
        </div>
      </Card>

      {preview && (
        <Card className="space-y-2 text-sm">
          <p className="font-semibold">
            Egy adag: {num(preview.perServing.kcal)} kcal
            <span className="font-normal text-muted">
              {' '}
              · {num(preview.totalWeight / (parseNum(servings) || 1))} g
            </span>
          </p>
          <MacroLine n={preview.perServing} />
          <p className="text-muted">
            Összesen {num(preview.total.kcal)} kcal, {num(preview.totalWeight)} g
            {parseNum(cooked) ? ` (nyersen ${num(preview.rawWeight)} g)` : ''} · 100 g:{' '}
            {num(preview.per100g.kcal)} kcal
          </p>
        </Card>
      )}

      <Field label="Megjegyzés" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />

      <div className="flex gap-2">
        {id && (
          <Button
            variant="secondary"
            aria-label="Recept törlése"
            icon={<Trash2 className="h-4 w-4 text-red-600" />}
            loading={del.isPending}
            onClick={async () => {
              if (
                await confirm({
                  title: 'Recept törlése',
                  message: 'Biztosan törlöd a receptet? A naplóbejegyzések megmaradnak.',
                  confirmLabel: 'Törlés',
                  danger: true,
                })
              )
                del.mutate();
            }}
          />
        )}
        <Button
          block
          size="lg"
          loading={save.isPending}
          disabled={!name.trim() || !items.length}
          onClick={() => save.mutate()}
        >
          Mentés
        </Button>
      </div>

      <Sheet open={picking} onClose={() => setPicking(false)} title="Összetevő">
        {picking && (
          <SearchPage
            requireVerified
            title="Összetevő keresése"
            subtitle="Válaszd ki és add meg a mennyiséget"
            onAdd={async ({ food, amount, unit }) => {
              setItems((xs) => [...xs, { food, amount: String(amount).replace('.', ','), unit }]);
              setPicking(false);
            }}
          />
        )}
      </Sheet>
    </div>
  );
}
