import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Check, Info } from 'lucide-react';
import {
  ACTIVITY_LEVELS,
  GOAL_TYPES,
  ProfileSchema,
  type ActivityLevel,
  type Goal,
  type GoalSuggestion,
  type GoalType,
  type Profile,
} from '@kaloria/shared';
import { api, errorMessage } from '../lib/api';
import { num, parseNum } from '../lib/format';
import { Alert, Button, Card, Field, PageHeader, Skeleton } from '../components/ui';
import { useToast } from '../components/toast';
import { cn } from '../lib/cn';

interface GoalsResponse {
  profile: Partial<Profile> | null;
  goal: Goal | null;
  suggestion: GoalSuggestion | null;
}

const GOAL_FIELDS: { key: keyof Goal; label: string; unit: string }[] = [
  { key: 'kcal', label: 'Energia', unit: 'kcal' },
  { key: 'protein', label: 'Fehérje', unit: 'g' },
  { key: 'carbs', label: 'Szénhidrát', unit: 'g' },
  { key: 'fat', label: 'Zsír', unit: 'g' },
  { key: 'fiber', label: 'Rost', unit: 'g' },
  { key: 'sugar', label: 'Cukor (max.)', unit: 'g' },
  { key: 'salt', label: 'Só (max.)', unit: 'g' },
  { key: 'waterMl', label: 'Víz', unit: 'ml' },
];

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T | undefined;
  options: { id: T; label: string; desc?: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div
        className="grid gap-2"
        role="radiogroup"
        style={{ gridTemplateColumns: `repeat(${Math.min(options.length, 3)}, minmax(0,1fr))` }}
      >
        {options.map((o) => (
          <button
            type="button"
            key={o.id}
            role="radio"
            aria-checked={value === o.id}
            onClick={() => onChange(o.id)}
            className={cn(
              'rounded-2xl border p-2.5 text-left text-sm transition',
              value === o.id
                ? 'border-transparent bg-brand-900 text-white dark:bg-brand-400 dark:text-brand-900'
                : 'border-line',
            )}
          >
            <span className="block font-medium">{o.label}</span>
            {o.desc && <span className="block text-xs opacity-75">{o.desc}</span>}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function GoalsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['goals'], queryFn: () => api<GoalsResponse>('/goals') });

  const [p, setP] = useState<Partial<Record<keyof Profile, string>>>({});
  const [sex, setSex] = useState<'male' | 'female' | undefined>();
  const [activity, setActivity] = useState<ActivityLevel | undefined>();
  const [goalType, setGoalType] = useState<GoalType | undefined>();
  const [suggestion, setSuggestion] = useState<GoalSuggestion | null>(null);
  const [manual, setManual] = useState<Record<keyof Goal, string> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = q.data;
    if (!d) return;
    const pr = d.profile ?? {};
    setP({
      birthYear: pr.birthYear?.toString() ?? '',
      heightCm: pr.heightCm?.toString() ?? '',
      weightKg: pr.weightKg?.toString().replace('.', ',') ?? '',
      goalRate: (pr.goalRate ?? 0.5).toString().replace('.', ','),
    });
    setSex(pr.sex);
    setActivity(pr.activity);
    setGoalType(pr.goal);
    setSuggestion(d.suggestion);
    const g = d.goal ?? d.suggestion;
    if (g)
      setManual(
        Object.fromEntries(GOAL_FIELDS.map((f) => [f.key, g[f.key]?.toString() ?? ''])) as Record<
          keyof Goal,
          string
        >,
      );
  }, [q.data]);

  const calc = useMutation({
    mutationFn: async () => {
      const body = {
        sex,
        activity,
        goal: goalType,
        birthYear: parseNum(p.birthYear ?? ''),
        heightCm: parseNum(p.heightCm ?? ''),
        weightKg: parseNum(p.weightKg ?? ''),
        goalRate: parseNum(p.goalRate ?? '') ?? 0.5,
      };
      const v = ProfileSchema.safeParse(body);
      if (!v.success)
        throw new Error(
          'Tölts ki minden mezőt érvényes értékkel (nem, születési év, magasság, testsúly, aktivitás, cél).',
        );
      return api<{ suggestion: GoalSuggestion }>('/profile', { method: 'PUT', body: v.data });
    },
    onSuccess: (r) => {
      setError(null);
      setSuggestion(r.suggestion);
      setManual(
        Object.fromEntries(GOAL_FIELDS.map((f) => [f.key, r.suggestion[f.key]?.toString() ?? ''])) as Record<
          keyof Goal,
          string
        >,
      );
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const saveGoal = useMutation({
    mutationFn: async () => {
      if (!manual) throw new Error('Nincs cél');
      const g = Object.fromEntries(GOAL_FIELDS.map((f) => [f.key, parseNum(manual[f.key])])) as Goal;
      if (!g.kcal || g.kcal < 800) throw new Error('A napi energiacél legalább 800 kcal legyen.');
      const isManual = !suggestion || GOAL_FIELDS.some((f) => g[f.key] !== suggestion[f.key]);
      return api('/goals', {
        method: 'PUT',
        body: { ...g, protein: g.protein ?? 0, carbs: g.carbs ?? 0, fat: g.fat ?? 0, manual: isManual },
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['goals'] });
      void qc.invalidateQueries({ queryKey: ['day'] });
      toast('Cél elmentve – mától érvényes');
    },
    onError: (e) => setError(errorMessage(e)),
  });

  if (q.isLoading) return <Skeleton className="h-96" />;

  return (
    <div className="space-y-5">
      <PageHeader
        back="/profil"
        title="Célok"
        subtitle="Kezdő javaslat Mifflin–St Jeor alapján, kézzel módosítható"
      />
      {error && <Alert tone="error">{error}</Alert>}

      <Card className="space-y-4">
        <Segmented
          label="Nem"
          value={sex}
          onChange={setSex}
          options={[
            { id: 'female', label: 'Nő' },
            { id: 'male', label: 'Férfi' },
          ]}
        />
        <div className="grid grid-cols-3 gap-3">
          <Field
            label="Születési év"
            inputMode="numeric"
            value={p.birthYear ?? ''}
            onChange={(e) => setP({ ...p, birthYear: e.target.value })}
          />
          <Field
            label="Magasság"
            inputMode="decimal"
            suffix="cm"
            value={p.heightCm ?? ''}
            onChange={(e) => setP({ ...p, heightCm: e.target.value })}
          />
          <Field
            label="Testsúly"
            inputMode="decimal"
            suffix="kg"
            value={p.weightKg ?? ''}
            onChange={(e) => setP({ ...p, weightKg: e.target.value })}
          />
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Aktivitás</legend>
          <div className="space-y-1.5" role="radiogroup">
            {(Object.keys(ACTIVITY_LEVELS) as ActivityLevel[]).map((a) => (
              <button
                type="button"
                key={a}
                role="radio"
                aria-checked={activity === a}
                onClick={() => setActivity(a)}
                className={cn(
                  'flex w-full items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-sm',
                  activity === a ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : 'border-line',
                )}
              >
                <span>
                  <span className="block font-medium">{ACTIVITY_LEVELS[a].label}</span>
                  <span className="block text-xs text-muted">{ACTIVITY_LEVELS[a].desc}</span>
                </span>
                {activity === a && <Check className="h-4 w-4 text-brand-600" />}
              </button>
            ))}
          </div>
        </fieldset>
        <Segmented
          label="Cél"
          value={goalType}
          onChange={setGoalType}
          options={(Object.keys(GOAL_TYPES) as GoalType[]).map((g) => ({ id: g, label: GOAL_TYPES[g] }))}
        />
        {goalType && goalType !== 'maintain' && (
          <Field
            label="Tempó"
            inputMode="decimal"
            suffix="kg/hét"
            hint="Ajánlott: 0,25–0,75 kg/hét"
            value={p.goalRate ?? ''}
            onChange={(e) => setP({ ...p, goalRate: e.target.value })}
          />
        )}
        <Button
          block
          variant="secondary"
          icon={<Calculator className="h-4 w-4" />}
          loading={calc.isPending}
          onClick={() => calc.mutate()}
        >
          Javaslat számítása
        </Button>
      </Card>

      {suggestion && (
        <Card className="space-y-2 text-sm">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-muted">Alapanyagcsere</p>
              <p className="text-lg font-semibold tabular-nums">{num(suggestion.bmr)}</p>
            </div>
            <div>
              <p className="text-muted">Napi szükséglet</p>
              <p className="text-lg font-semibold tabular-nums">{num(suggestion.tdee)}</p>
            </div>
            <div>
              <p className="text-muted">Különbség</p>
              <p className="text-lg font-semibold tabular-nums">
                {suggestion.delta > 0 ? '+' : ''}
                {num(suggestion.delta)}
              </p>
            </div>
          </div>
          {suggestion.clamped && (
            <Alert tone="warn">
              A kért tempó túl nagy deficitet jelentene, ezért biztonságos szintre korlátoztuk.
            </Alert>
          )}
          <p className="flex gap-2 text-xs text-muted">
            <Info className="h-4 w-4 shrink-0" /> Tájékoztató becslés, nem orvosi tanács. Egészségügyi állapot
            esetén kérd szakember véleményét.
          </p>
        </Card>
      )}

      {manual && (
        <Card className="space-y-3">
          <p className="text-sm font-semibold uppercase tracking-wider text-muted">Napi célok</p>
          <div className="grid grid-cols-2 gap-3">
            {GOAL_FIELDS.map((f) => (
              <Field
                key={f.key}
                label={f.label}
                inputMode="decimal"
                suffix={f.unit}
                value={manual[f.key]}
                onChange={(e) => setManual({ ...manual, [f.key]: e.target.value.replace(/[^\d,.]/g, '') })}
              />
            ))}
          </div>
          <Button block size="lg" loading={saveGoal.isPending} onClick={() => saveGoal.mutate()}>
            Cél mentése
          </Button>
        </Card>
      )}
    </div>
  );
}
