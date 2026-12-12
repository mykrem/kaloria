import { useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { todayISO, type DayDto, type LogEntryDto } from '@kaloria/shared';
import { SearchPage } from './Search';
import { QuickLists } from '../components/QuickLists';
import { api } from '../lib/api';
import { dayKey, defaultMealId, useDay, useDeleteEntry, useSaveEntry, entryFromFood } from '../lib/diary';
import { useToast } from '../components/toast';
import { date as fmtDate } from '../lib/format';
import { parseISODate } from '@kaloria/shared';
import { cn } from '../lib/cn';

/**
 * Hozzáadás a naplóhoz: étkezésválasztó + kereső, üres mezőnél top / legutóbbi / kedvenc ételek.
 * `search`: a Keresés fül – ugyanez, de hozzáadás után az oldalon marad.
 */
export function AddFoodPage({ search = false }: { search?: boolean }) {
  const [params, setParams] = useSearchParams();
  const date = params.get('datum') ?? todayISO();
  const day = useDay(date);
  const meal = params.get('etkezes') ?? defaultMealId(day.data);
  const save = useSaveEntry();
  const remove = useDeleteEntry();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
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
      title={search ? 'Keresés' : mealName ? `${mealName} hozzáadása` : 'Hozzáadás'}
      subtitle={
        search
          ? `Hozzáadás: ${mealName ?? 'napló'} · ${date === todayISO() ? 'ma' : fmtDate(parseISODate(date))}`
          : date === todayISO()
            ? 'Ma'
            : fmtDate(parseISODate(date))
      }
      header={header}
      onAdd={async ({ food, amount, unit, quick }) => {
        const id = crypto.randomUUID();
        await save.mutateAsync({
          input: entryFromFood({ id, date, mealTypeId: meal }, food, amount, unit),
          food,
        });
        const where = mealName ? ` – ${mealName}` : '';
        if (quick || search) {
          // az oldalon maradunk: több étel is felvehető egymás után
          toast(`${food.name} hozzáadva${where}`, 'success', {
            label: 'Visszavonás',
            onClick: () => remove.mutate({ id, date } as LogEntryDto),
          });
          return;
        }
        toast(`${food.name} hozzáadva${where}`);
        nav(date === todayISO() ? '/' : `/?datum=${date}`);
      }}
      emptyContent={(open, quick) => (
        <QuickLists
          open={open}
          onQuickAdd={quick}
          onAi={() => nav(`/rogzites?datum=${date}${meal ? `&etkezes=${meal}` : ''}`)}
          onLogTemplate={async (t) => {
            const r = await api<{ logged: number; day: DayDto }>(`/templates/${t.id}/log`, {
              body: { date, mealTypeId: meal },
            });
            qc.setQueryData(dayKey(date), r.day);
            const where = mealName ? ` – ${mealName}` : '';
            toast(`„${t.name}” hozzáadva (${r.logged} tétel)${where}`, 'success');
            if (!search) nav(date === todayISO() ? '/' : `/?datum=${date}`);
          }}
          addToDb={search}
        />
      )}
    />
  );
}
