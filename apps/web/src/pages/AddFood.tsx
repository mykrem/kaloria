import { useNavigate, useSearchParams } from 'react-router';
import { todayISO } from '@kaloria/shared';
import { SearchPage } from './Search';
import { QuickLists } from '../components/QuickLists';
import { defaultMealId, useDay, useSaveEntry } from '../lib/diary';
import { useToast } from '../components/toast';
import { date as fmtDate } from '../lib/format';
import { parseISODate } from '@kaloria/shared';
import { cn } from '../lib/cn';

/** Hozzáadás a naplóhoz: étkezésválasztó + kereső, üres mezőnél legutóbbiak és kedvencek. */
export function AddFoodPage() {
  const [params, setParams] = useSearchParams();
  const date = params.get('datum') ?? todayISO();
  const day = useDay(date);
  const meal = params.get('etkezes') ?? defaultMealId(day.data);
  const save = useSaveEntry();
  const nav = useNavigate();
  const toast = useToast();
  const meals = day.data?.meals.filter((m) => !m.archived) ?? [];
  const mealName = meals.find((m) => m.id === meal)?.name;

  const header = (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="Étkezés">
      {meals.map((m) => (
        <button
          key={m.id}
          role="radio"
          aria-checked={meal === m.id}
          onClick={() => {
            const next = new URLSearchParams(params);
            next.set('etkezes', m.id);
            setParams(next, { replace: true });
          }}
          className={cn(
            'shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium transition',
            meal === m.id
              ? 'border-transparent bg-brand-900 text-white dark:bg-brand-400 dark:text-brand-900'
              : 'border-line bg-card',
          )}
        >
          {m.name}
        </button>
      ))}
    </div>
  );

  return (
    <SearchPage
      title={mealName ? `${mealName} hozzáadása` : 'Hozzáadás'}
      subtitle={date === todayISO() ? 'Ma' : fmtDate(parseISODate(date))}
      header={header}
      onAdd={async ({ food, amount, unit }) => {
        await save.mutateAsync({
          input: { id: crypto.randomUUID(), date, mealTypeId: meal, foodId: food.id, amount, unit },
          food,
        });
        toast(`${food.name} hozzáadva${mealName ? ` – ${mealName}` : ''}`);
        nav(date === todayISO() ? '/' : `/?datum=${date}`);
      }}
      emptyContent={(open) => (
        <QuickLists
          open={open}
          onAi={() => nav(`/rogzites?datum=${date}${meal ? `&etkezes=${meal}` : ''}`)}
        />
      )}
    />
  );
}
