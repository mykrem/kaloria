import { useEffect, useState } from 'react';
import type { Health } from '@kaloria/shared';

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <img src="/favicon.svg" alt="" className="h-16 w-16" />
      <h1 className="text-3xl font-semibold tracking-tight">Kalória</h1>
      <p className="text-muted">Étel-analizátor és kalóriakövető</p>
      <p className="text-sm text-muted" aria-live="polite">
        {health
          ? `Szerver: ${health.status === 'ok' ? 'rendben' : 'hibás'} · v${health.version}`
          : 'Kapcsolódás…'}
      </p>
    </main>
  );
}
