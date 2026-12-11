/// <reference types="vite-plugin-pwa/client" />
import { useEffect, useState, useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { CloudOff, Download, RefreshCw, Share, SquarePlus } from 'lucide-react';
import { getOutboxState, subscribeOutbox, flushOutbox, type OutboxState } from './lib/outbox';
import { Button, Card, Sheet } from './components/ui';
import { num } from './lib/format';

// ------------------------------------------------------------------ frissítés
type Listener = () => void;
let needRefresh = false;
/** a felhasználó a „Később”-et választotta – a következő előtérbe hozáskor újra kérdezünk */
let dismissed = false;
/** a szerveren futó (újabb) verzió, ha eltér a klienstől */
let serverVersion: string | null = null;
let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
let registration: ServiceWorkerRegistration | null = null;
const listeners = new Set<Listener>();
const notify = () => listeners.forEach((l) => l());

export const APP_VERSION = __APP_VERSION__;
const norm = (v: string) => v.replace(/^v/, '');

let lastCheck = 0;
/** Új verzió keresése: a szerver verziója + a service worker frissítése. Legfeljebb percenként egyszer. */
async function checkForUpdate(force = false) {
  if (!navigator.onLine || (!force && Date.now() - lastCheck < 60_000)) return;
  lastCheck = Date.now();
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    if (r.ok) {
      const { version } = (await r.json()) as { version?: string };
      if (version && !version.includes('dev') && norm(version) !== norm(APP_VERSION)) {
        serverVersion = norm(version);
        notify();
      }
    }
  } catch {
    /* offline / szerverhiba – később újra */
  }
  await registration?.update().catch(() => undefined);
}

export function initPwa() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      needRefresh = true;
      dismissed = false;
      notify();
    },
    onRegisteredSW(_url, reg) {
      registration = reg ?? null;
      void checkForUpdate(true);
      // 15 percenként, és amikor az app előtérbe kerül (a telefonos PWA ritkán fut sokáig)
      setInterval(() => void checkForUpdate(), 15 * 60 * 1000);
    },
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (needRefresh && dismissed) {
      dismissed = false;
      notify();
    }
    void checkForUpdate();
  });
  window.addEventListener('online', () => void checkForUpdate(true));
}

// ------------------------------------------------------------------ telepítés
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let deferred: BeforeInstallPromptEvent | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e as BeforeInstallPromptEvent;
  notify();
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  notify();
});

const subscribe = (l: Listener) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
export const isIos = () => document.documentElement.classList.contains('is-ios');

export function usePwa() {
  const snap = useSyncExternalStore(
    subscribe,
    () => `${needRefresh}|${dismissed}|${serverVersion}|${Boolean(deferred)}`,
  );
  void snap;
  return {
    needRefresh,
    /** a frissítés-kérő ablak látszik */
    showUpdate: needRefresh && !dismissed,
    newVersion: serverVersion,
    version: APP_VERSION,
    canInstall: Boolean(deferred),
    standalone: isStandalone(),
    ios: isIos(),
    install: async () => {
      if (!deferred) return false;
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      deferred = null;
      notify();
      return outcome === 'accepted';
    },
    update: () => updateSW?.(true),
    dismissUpdate: () => {
      dismissed = true;
      notify();
    },
  };
}

export function useOutbox(): OutboxState {
  return useSyncExternalStore((l) => subscribeOutbox(() => l()), getOutboxState);
}

function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return on;
}

/** Frissítési sáv + offline/szinkron jelző az app tetején. */
export function PwaBanners() {
  const pwa = usePwa();
  const ob = useOutbox();
  const online = useOnline();
  const [updating, setUpdating] = useState(false);
  return (
    <>
      <Sheet open={pwa.showUpdate} onClose={pwa.dismissUpdate} title="Frissítés elérhető">
        <div className="space-y-4 pb-2" data-testid="update-sheet">
          <div className="flex items-start gap-3">
            <div className="rounded-2xl bg-brand-100 p-2.5 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300">
              <RefreshCw className="h-5 w-5" aria-hidden />
            </div>
            <p className="flex-1 text-sm text-muted">
              Megjelent a Kalória új verziója{pwa.newVersion ? ` (${pwa.newVersion})` : ''}. A frissítés pár
              másodperc, az app újratöltődik.
              {ob.pending > 0 && ' A még nem szinkronizált tételeid megmaradnak.'}
            </p>
          </div>
          <Button
            block
            loading={updating}
            icon={<RefreshCw className="h-4 w-4" />}
            onClick={() => {
              setUpdating(true);
              void pwa.update();
            }}
          >
            Frissítés most
          </Button>
          <Button block variant="ghost" onClick={pwa.dismissUpdate}>
            Később
          </Button>
          <p className="text-center text-xs text-muted">Jelenlegi verzió: {pwa.version}</p>
        </div>
      </Sheet>
      <div className="pointer-events-none fixed inset-x-0 top-[max(0.5rem,env(safe-area-inset-top))] z-50 flex flex-col items-center gap-2 px-4">
        {pwa.needRefresh && !pwa.showUpdate && (
          <button
            onClick={() => void pwa.update()}
            className="pointer-events-auto flex items-center gap-2 rounded-full bg-brand-900 px-3 py-1.5 text-xs font-medium text-white shadow-sm dark:bg-brand-400 dark:text-brand-900"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Frissítés elérhető – koppints a telepítéshez
          </button>
        )}
        {(!online || ob.pending > 0) && (
          <button
            onClick={() => void flushOutbox()}
            className="pointer-events-auto flex items-center gap-2 rounded-full bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-900 shadow-sm dark:bg-amber-900/70 dark:text-amber-100"
            aria-live="polite"
          >
            <CloudOff className="h-3.5 w-3.5" aria-hidden />
            {!online ? 'Offline' : 'Szinkronizálás…'}
            {ob.pending > 0 && ` · ${num(ob.pending)} tétel vár`}
          </button>
        )}
      </div>
    </>
  );
}

/** Telepítés gomb (Android/asztali) vagy iOS-útmutató – a Profil oldalon. */
export function InstallCard() {
  const pwa = usePwa();
  const [guide, setGuide] = useState(false);
  if (pwa.standalone) return null;
  if (!pwa.canInstall && !pwa.ios) return null;
  return (
    <Card className="flex items-center gap-3">
      <div className="rounded-2xl bg-brand-100 p-2.5 text-brand-700 dark:bg-brand-900/60 dark:text-brand-300">
        <Download className="h-5 w-5" aria-hidden />
      </div>
      <div className="flex-1">
        <p className="font-medium">Telepítsd az alkalmazást</p>
        <p className="text-sm text-muted">Gyorsabb indulás, teljes képernyő, offline működés.</p>
      </div>
      <Button size="sm" onClick={() => (pwa.canInstall ? void pwa.install() : setGuide(true))}>
        Telepítés
      </Button>
      <Sheet open={guide} onClose={() => setGuide(false)} title="Telepítés iPhone-ra / iPadre">
        <ol className="space-y-4 pb-2 text-[15px]">
          <li className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface font-semibold">
              1
            </span>
            <span>
              Safariban koppints a <Share className="inline h-4 w-4 align-[-2px]" aria-label="Megosztás" />{' '}
              <strong>Megosztás</strong> gombra (alul vagy a címsorban).
            </span>
          </li>
          <li className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface font-semibold">
              2
            </span>
            <span>
              Görgess le, és válaszd: <SquarePlus className="inline h-4 w-4 align-[-2px]" aria-hidden />{' '}
              <strong>Főképernyőhöz adás</strong>.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface font-semibold">
              3
            </span>
            <span>
              Koppints a <strong>Hozzáadás</strong> gombra. Ezután a Kalória ikonjáról indítsd – a passkey-k
              ott is működnek.
            </span>
          </li>
        </ol>
      </Sheet>
    </Card>
  );
}
