/**
 * Offline-biztos kimenő sor (outbox) IndexedDB-ben.
 * A módosító kérések (napló, víz, mérések) ide kerülnek, és sorrendben mennek ki,
 * amint van kapcsolat. Az azonosítókat a kliens generálja, a szerver upsertel → idempotens.
 */
import { openDB, type IDBPDatabase } from 'idb';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { api, ApiError } from './api';

export interface OutboxOp {
  seq?: number;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  invalidate?: QueryKey[];
  createdAt?: number;
  attempts?: number;
}

type Listener = (s: OutboxState) => void;
export interface OutboxState {
  pending: number;
  syncing: boolean;
  lastError: string | null;
  lastSyncAt: number | null;
}

const DB_NAME = 'kaloria';
const STORE = 'outbox';
let dbp: Promise<IDBPDatabase> | null = null;
let memory: OutboxOp[] | null = null; // ha nincs IndexedDB (pl. privát mód egyes böngészőkben)
let memSeq = 0;
let qc: QueryClient | null = null;
let flushing: Promise<void> | null = null;
/** a futó szinkron alatt új művelet érkezett → utána még egy kör */
let again = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let backoff = 2000;
const listeners = new Set<Listener>();
let state: OutboxState = { pending: 0, syncing: false, lastError: null, lastSyncAt: null };

function db() {
  if (!dbp) {
    dbp = openDB(DB_NAME, 1, {
      upgrade(d) {
        if (!d.objectStoreNames.contains(STORE))
          d.createObjectStore(STORE, { keyPath: 'seq', autoIncrement: true });
        if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache');
      },
    }).catch((e) => {
      console.warn('IndexedDB nem elérhető, memóriában tárolom a sort', e);
      memory = [];
      throw e;
    });
  }
  return dbp;
}

async function all(): Promise<OutboxOp[]> {
  if (memory) return [...memory];
  try {
    return (await (await db()).getAll(STORE)) as OutboxOp[];
  } catch {
    return [...(memory ?? [])];
  }
}

async function put(op: OutboxOp) {
  if (memory) {
    if (op.seq === undefined) op.seq = ++memSeq;
    const i = memory.findIndex((x) => x.seq === op.seq);
    if (i >= 0) memory[i] = op;
    else memory.push(op);
    return;
  }
  try {
    await (await db()).put(STORE, op);
  } catch {
    memory ??= [];
    op.seq ??= ++memSeq;
    memory.push(op);
  }
}

async function remove(seq: number) {
  if (memory) {
    memory = memory.filter((x) => x.seq !== seq);
    return;
  }
  await (await db()).delete(STORE, seq);
}

function emit(patch: Partial<OutboxState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

async function refreshCount() {
  emit({ pending: (await all()).length });
}

export function subscribeOutbox(l: Listener) {
  listeners.add(l);
  l(state);
  return () => listeners.delete(l);
}

export const getOutboxState = () => state;

export function initOutbox(queryClient: QueryClient) {
  qc = queryClient;
  void refreshCount();
  window.addEventListener('online', () => void flushOutbox());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushOutbox();
  });
  // A service worker (Background Sync) jelezheti, hogy most érdemes szinkronizálni.
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if ((e.data as { type?: string })?.type === 'kaloria-sync') void flushOutbox();
  });
  void flushOutbox();
}

/** Művelet felvétele a sorba és azonnali próbálkozás. Offline állapotban sem dob hibát. */
export async function enqueue(op: OutboxOp) {
  await put({ ...op, createdAt: Date.now(), attempts: 0 });
  await refreshCount();
  void registerBackgroundSync();
  void flushOutbox();
}

async function registerBackgroundSync() {
  try {
    const reg = await navigator.serviceWorker?.ready;
    const sync = (reg as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } })
      ?.sync;
    await sync?.register('kaloria-outbox');
  } catch {
    /* nem támogatott (pl. Safari) – indításkor és "online" eseménykor szinkronizálunk */
  }
}

export function flushOutbox(): Promise<void> {
  if (flushing) {
    again = true;
    return flushing;
  }
  again = false;
  flushing = (async () => {
    if (!navigator.onLine) return;
    let ops = (await all()).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    if (!ops.length) return;
    emit({ syncing: true });
    const invalidate: QueryKey[] = [];
    const done = new Set<number>();
    let stopped = false;
    // a futás közben sorba került műveleteket is elküldjük (különben a következő eseményig ragadnának)
    while (ops.length && !stopped) {
      for (const op of ops) {
        try {
          await api(op.path, {
            method: op.method,
            body: op.body ?? (op.method === 'DELETE' ? undefined : {}),
          });
          await remove(op.seq!);
          invalidate.push(...(op.invalidate ?? []));
          backoff = 2000;
        } catch (e) {
          const err = e as ApiError;
          if (err instanceof ApiError && (err.offline || err.status >= 500 || err.status === 429)) {
            // átmeneti hiba – később újra
            emit({ lastError: err.message });
            scheduleRetry();
            stopped = true;
            break;
          }
          if (err instanceof ApiError && err.status === 401) {
            emit({ lastError: 'Lejárt a bejelentkezés – lépj be újra a szinkronizáláshoz.' });
            stopped = true;
            break;
          }
          // végleges hiba (pl. érvénytelen adat): eldobjuk, hogy ne blokkolja a sort
          await remove(op.seq!);
          emit({ lastError: `Egy offline rögzített tétel nem menthető: ${err.message}` });
          invalidate.push(...(op.invalidate ?? []));
        }
      }
      for (const op of ops) done.add(op.seq!);
      ops = stopped
        ? []
        : (await all()).filter((o) => !done.has(o.seq!)).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    }
    const left = (await all()).length;
    emit({
      syncing: false,
      pending: left,
      lastSyncAt: left === 0 ? Date.now() : state.lastSyncAt,
      ...(left === 0 ? { lastError: null } : {}),
    });
    for (const k of invalidate) void qc?.invalidateQueries({ queryKey: k });
  })().finally(() => {
    flushing = null;
    if (again) void flushOutbox();
  });
  return flushing;
}

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushOutbox();
  }, backoff);
  backoff = Math.min(backoff * 2, 60_000);
}

/** Tesztekhez / kijelentkezéskor. */
export async function clearOutbox() {
  if (memory) memory = [];
  else await (await db()).clear(STORE);
  await refreshCount();
}
