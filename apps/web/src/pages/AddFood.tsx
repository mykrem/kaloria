import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Clock, Heart, ScanLine, Sparkles } from 'lucide-react';
import { todayISO } from '@kaloria/shared';
import { SearchPage, FoodRow } from './Search';
import { defaultMealId, useDay, useFavorites, useRecent, useSaveEntry, type QuickItem } from '../lib/diary';
import { useToast } from '../components/toast';
import { Card, Skeleton } from '../components/ui';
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

function QuickLists({
  open,
  onAi,
}: {
  open: (f: QuickItem['food'], last?: QuickItem['last']) => void;
  onAi: () => void;
}) {
  const recent = useRecent();
  const favs = useFavorites();
  const [tab, setTab] = useState<'recent' | 'fav'>('recent');
  const list = tab === 'recent' ? recent : favs;
  return (
    <div className="space-y-3">
      <button
        onClick={onAi}
        className="flex w-full items-center gap-3 rounded-[var(--radius-card)] bg-gradient-to-br from-brand-900 to-brand-700 p-4 text-left text-white shadow-sm dark:from-brand-700 dark:to-brand-900"
      >
        <Sparkles className="h-6 w-6 shrink-0" aria-hidden />
        <span className="flex-1">
          <span className="block font-semibold">Fotó, címke vagy szöveg</span>
          <span className="block text-sm opacity-80">AI-elemzés – fényképezd le, vagy írd le, mit ettél</span>
        </span>
        <ScanLine className="h-5 w-5 opacity-80" aria-hidden />
      </button>
      <div className="flex gap-1 rounded-2xl bg-black/5 p-1 dark:bg-white/5" role="tablist">
        {(
          [
            ['recent', 'Legutóbbiak', Clock],
            ['fav', 'Kedvencek', Heart],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-medium transition',
              tab === id ? 'bg-card shadow-sm' : 'text-muted',
            )}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      <Card className="overflow-hidden p-0">
        {list.isLoading && <Skeleton className="m-4 h-10" />}
        {(list.isError || list.fetchStatus === 'paused') && !list.data && (
          <p className="p-4 text-sm text-muted">Offline módban ez a lista nem érhető el.</p>
        )}
        {list.data?.length === 0 && (
          <p className="p-4 text-sm text-muted">
            {tab === 'recent'
              ? 'Még nincs rögzített étel.'
              : 'Még nincs kedvenced – jelöld szívvel az adatlapon.'}
          </p>
        )}
        <ul className="divide-y divide-line">
          {list.data?.map((it) => (
            <FoodRow key={it.food.id} f={it.food} onClick={() => open(it.food, it.last)} />
          ))}
        </ul>
      </Card>
    </div>
  );
}
