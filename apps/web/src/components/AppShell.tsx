import { NavLink, Outlet, useNavigate } from 'react-router';
import { BarChart3, BookOpen, Camera, Search, UserRound } from 'lucide-react';
import { cn } from '../lib/cn';
import { PwaBanners } from '../pwa';

const items = [
  { to: '/', label: 'Napló', icon: BookOpen, end: true },
  { to: '/kereses', label: 'Keresés', icon: Search },
  null,
  { to: '/statisztika', label: 'Statisztika', icon: BarChart3 },
  { to: '/profil', label: 'Profil', icon: UserRound },
] as const;

export function AppShell() {
  const nav = useNavigate();
  return (
    <div className="mx-auto min-h-dvh max-w-2xl">
      <PwaBanners />
      <main className="px-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <Outlet />
      </main>
      <nav
        aria-label="Fő navigáció"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
      >
        <ul className="mx-auto grid h-16 max-w-2xl grid-cols-5 items-center">
          {items.map((it, i) =>
            it === null ? (
              <li key="cam" className="flex justify-center">
                <button
                  onClick={() => nav('/rogzites')}
                  aria-label="Étel rögzítése kamerával"
                  className="-mt-7 flex h-16 w-16 items-center justify-center rounded-full bg-brand-900 text-white shadow-lg shadow-brand-900/30 ring-4 ring-surface transition active:scale-95 dark:bg-brand-400 dark:text-brand-900"
                >
                  <Camera className="h-7 w-7" />
                </button>
              </li>
            ) : (
              <li key={i}>
                <NavLink
                  to={it.to}
                  end={'end' in it ? it.end : false}
                  className={({ isActive }) =>
                    cn(
                      'flex flex-col items-center gap-0.5 py-1.5 text-[11px] font-medium transition',
                      isActive ? 'text-brand-700 dark:text-brand-300' : 'text-muted',
                    )
                  }
                >
                  <it.icon className="h-6 w-6" aria-hidden />
                  {it.label}
                </NavLink>
              </li>
            ),
          )}
        </ul>
      </nav>
    </div>
  );
}
