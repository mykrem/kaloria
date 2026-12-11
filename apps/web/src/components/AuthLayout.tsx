import type { ReactNode } from 'react';

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="relative mx-auto flex min-h-dvh max-w-md flex-col px-5 pb-10 pt-[max(2.5rem,env(safe-area-inset-top))]">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-72 bg-gradient-to-b from-brand-100/70 to-transparent dark:from-brand-900/30"
        aria-hidden
      />
      <div className="mb-8 flex items-center gap-3">
        <img src="/favicon.svg" alt="" className="h-11 w-11 rounded-2xl shadow-sm" />
        <div>
          <p className="text-lg font-semibold leading-tight">Kalória</p>
          <p className="text-sm text-muted">Étel-analizátor és kalóriakövető</p>
        </div>
      </div>
      {children}
    </main>
  );
}
