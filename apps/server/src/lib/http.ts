/** fetch időtúllépéssel és újrapróbálással (exponenciális visszalépés + jitter). */
export class UpstreamError extends Error {
  constructor(
    message: string,
    public status?: number,
    public retryable = false,
  ) {
    super(message);
  }
}

export interface FetchOpts extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  /** alap várakozás ms-ban az első újrapróbálás előtt */
  backoffMs?: number;
  /** tesztekhez cserélhető fetch */
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchWithRetry(url: string, opts: FetchOpts = {}): Promise<Response> {
  const { timeoutMs = 10_000, retries = 2, backoffMs = 400, fetchImpl = fetch, ...init } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { ...init, signal: ctrl.signal });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new UpstreamError(`HTTP ${res.status}`, res.status, true);
        const ra = Number(res.headers.get('retry-after'));
        if (attempt < retries)
          await sleep(
            Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 10_000) : backoff(attempt, backoffMs),
          );
        continue;
      }
      return res;
    } catch (e) {
      lastErr =
        (e as Error).name === 'AbortError'
          ? new UpstreamError('Időtúllépés', undefined, true)
          : new UpstreamError((e as Error).message, undefined, true);
      if (attempt < retries) await sleep(backoff(attempt, backoffMs));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new UpstreamError('ismeretlen hálózati hiba');
}

const backoff = (attempt: number, base: number) => base * 2 ** attempt + Math.random() * base;

/** Egyszerű csúszóablakos korlátozó külső API-k felhasználási feltételeinek betartására. */
export class RateLimiter {
  private hits: number[] = [];
  constructor(
    private max: number,
    private windowMs: number,
  ) {}
  /** true, ha a kérés most elküldhető (és elkönyveli). */
  tryTake(): boolean {
    const now = Date.now();
    this.hits = this.hits.filter((t) => now - t < this.windowMs);
    if (this.hits.length >= this.max) return false;
    this.hits.push(now);
    return true;
  }
}

/** Kis LRU-gyorsítótár TTL-lel (memóriában, a Pi-n is kicsi marad). */
export class LruCache<V> {
  private map = new Map<string, { v: V; exp: number }>();
  constructor(
    private max = 200,
    private ttlMs = 3600_000,
  ) {}
  get(k: string): V | undefined {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (e.exp < Date.now()) {
      this.map.delete(k);
      return undefined;
    }
    this.map.delete(k);
    this.map.set(k, e);
    return e.v;
  }
  set(k: string, v: V) {
    this.map.delete(k);
    this.map.set(k, { v, exp: Date.now() + this.ttlMs });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
}
