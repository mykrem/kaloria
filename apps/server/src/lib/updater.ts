/**
 * Frissítés az admin felületről.
 *
 * A konténer szándékosan csak olvasható és jogok nélküli, ezért önmagát nem frissíti, és a Docker socketet
 * sem kapja meg (az root-jogot adna a gép felett). Ehelyett:
 *   1. a GitHub Releases alapján jelezzük az új verziót;
 *   2. az admin kérésére egy kérésfájlt írunk a megosztott UPDATE_DIR/inbox mappába (`request.json`;
 *      a konténer csak ide írhat, a control mappa többi része a rooté);
 *   3. a hoston egy systemd path-unit ezt észleli, és lefuttatja a `scripts/update.sh`-t (mentés, új image,
 *      health-ellenőrzés, hiba esetén visszaállás), amely az állapotot `status.json`-ba, a naplót
 *      `update.log`-ba írja – ezeket olvassuk vissza.
 * A hoston futó szkript a kérés tartalmát nem bízza ránk: csak a szigorúan ellenőrzött verziószámot veszi át.
 */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { fetchWithRetry } from './http.js';

export const VERSION_RE = /^\d+\.\d+\.\d+$/;

export interface ReleaseInfo {
  version: string;
  name: string;
  notes: string;
  url: string;
  publishedAt: string | null;
}

export interface AgentStatus {
  state: 'queued' | 'running' | 'success' | 'failed' | 'rolled_back' | 'up_to_date';
  from?: string | null;
  to?: string | null;
  message?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

/** 1.2.10 > 1.2.9; előzetes kiadásokat nem kezelünk (a „latest” release sosem az) */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map(Number);
  const pb = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

const CACHE_MS = 6 * 3600_000;

export class Updater {
  private cache: { at: number; release: ReleaseInfo | null; error: string | null } | null = null;
  private dir: string;

  constructor(private app: FastifyInstance) {
    this.dir = resolve(app.config.UPDATE_DIR);
  }

  get current() {
    return this.app.appVersion.replace(/^v/, '');
  }

  /** a legutóbbi GitHub-kiadás (6 órára gyorsítótárazva; force: legfeljebb percenként) */
  async latest(
    force = false,
  ): Promise<{ release: ReleaseInfo | null; error: string | null; checkedAt: number }> {
    const c = this.cache;
    if (c && Date.now() - c.at < (force ? 60_000 : CACHE_MS)) return { ...c, checkedAt: c.at };
    let release: ReleaseInfo | null = null;
    let error: string | null = null;
    try {
      const res = await fetchWithRetry(
        `https://api.github.com/repos/${this.app.config.GITHUB_REPO}/releases/latest`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `Kaloria/${this.current} (self-hosted)`,
            'X-GitHub-Api-Version': '2022-11-28',
          },
          timeoutMs: 10_000,
          retries: 1,
          fetchImpl: this.app.overrides.fetch,
        },
      );
      if (res.status === 404) error = 'Még nincs kiadás a GitHubon.';
      else if (res.status === 403 || res.status === 429)
        error = 'A GitHub átmenetileg korlátozza a lekérdezést.';
      else if (!res.ok) error = `A GitHub hibát adott (HTTP ${res.status}).`;
      else {
        const j = (await res.json()) as {
          tag_name?: string;
          name?: string;
          body?: string;
          html_url?: string;
          published_at?: string;
        };
        const v = String(j.tag_name ?? '').replace(/^v/, '');
        if (!VERSION_RE.test(v)) error = 'A legutóbbi kiadás verziószáma nem értelmezhető.';
        else
          release = {
            version: v,
            name: String(j.name ?? `v${v}`).slice(0, 200),
            notes: String(j.body ?? '').slice(0, 20_000),
            url: String(j.html_url ?? ''),
            publishedAt: j.published_at ?? null,
          };
      }
    } catch {
      error = 'A GitHub nem érhető el.';
    }
    this.cache = { at: Date.now(), release, error };
    return { release, error, checkedAt: this.cache.at };
  }

  private read(name: string): string | null {
    try {
      return readFileSync(join(this.dir, name), 'utf8');
    } catch {
      return null;
    }
  }

  /** a hoston telepítették-e a frissítő ügynököt (az install.sh írja) */
  agent(): { installed: boolean; info: Record<string, unknown> | null } {
    const raw = this.read('agent.json');
    if (!raw) return { installed: false, info: null };
    try {
      return { installed: true, info: JSON.parse(raw) as Record<string, unknown> };
    } catch {
      return { installed: true, info: null };
    }
  }

  status(): AgentStatus | null {
    const raw = this.read('status.json');
    if (raw) {
      try {
        return JSON.parse(raw) as AgentStatus;
      } catch {
        /* félbeírt fájl – lent a kérés alapján */
      }
    }
    return this.pending() ? { state: 'queued' } : null;
  }

  pending(): boolean {
    try {
      statSync(join(this.dir, 'inbox', 'request.json'));
      return true;
    } catch {
      return false;
    }
  }

  log(lines = 60): string[] {
    const raw = this.read('update.log');
    return raw ? raw.split(/\r?\n/).filter(Boolean).slice(-lines) : [];
  }

  busy(): boolean {
    const s = this.status();
    return this.pending() || s?.state === 'running' || s?.state === 'queued';
  }

  /** a kérésfájl atomikus írása; a hoston futó ügynök ebből indul */
  request(version: string, by: string) {
    if (!VERSION_RE.test(version)) throw new Error('érvénytelen verzió');
    const inbox = join(this.dir, 'inbox');
    mkdirSync(inbox, { recursive: true });
    const tmp = join(inbox, `.request-${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify({ version, requestedBy: by, requestedAt: new Date().toISOString() }), {
      mode: 0o644,
    });
    renameSync(tmp, join(inbox, 'request.json'));
  }
}
