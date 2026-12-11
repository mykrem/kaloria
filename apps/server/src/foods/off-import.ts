/**
 * Magyar termékek importja az Open Food Facts-ből a helyi adatbázisba (admin indítja).
 * Népszerűség szerint lapoz, 100 termék/oldal; az OFF keresési korlátja (10/perc) miatt
 * oldalanként ~7 mp szünetet tart. Egyszerre csak egy import futhat; leállítható.
 * Az adatok ODbL-licencűek – a felület forrásmegjelöléssel mutatja őket.
 */
import type { FastifyInstance } from 'fastify';
import { conflict } from '../lib/errors.js';

export interface OffImportState {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** az OFF szerint ennyi magyar termék van */
  total: number | null;
  max: number;
  pages: number;
  /** feldolgozott (tápértékkel rendelkező) termékek */
  imported: number;
  /** tápérték vagy név hiányában kihagyva */
  skipped: number;
  error: string | null;
  cancelled: boolean;
}

const PAGE_SIZE = 100;

export class OffImporter {
  private cancelRequested = false;
  state: OffImportState = {
    running: false,
    startedAt: null,
    finishedAt: null,
    total: null,
    max: 0,
    pages: 0,
    imported: 0,
    skipped: 0,
    error: null,
    cancelled: false,
  };

  constructor(
    private app: FastifyInstance,
    private delayMs = 7000,
  ) {}

  /** az utolsó befejezett import (újraindítás után is) vagy a futó állapota */
  view(): OffImportState & { last: OffImportState | null } {
    return { ...this.state, last: this.app.settings.get('offImportLast') };
  }

  start(max: number): OffImportState {
    if (this.state.running) throw conflict('Már fut egy import.');
    this.cancelRequested = false;
    this.state = {
      running: true,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      total: null,
      max,
      pages: 0,
      imported: 0,
      skipped: 0,
      error: null,
      cancelled: false,
    };
    void this.run();
    return this.state;
  }

  cancel() {
    if (this.state.running) this.cancelRequested = true;
  }

  private sleep(ms: number) {
    return new Promise<void>((r) => {
      const t = setTimeout(r, ms);
      t.unref?.();
    });
  }

  private async run() {
    const s = this.state;
    const log = this.app.log.child({ job: 'off-import' });
    log.info({ max: s.max }, 'OFF magyar termékimport indul');
    try {
      for (let page = 1; s.imported + s.skipped < s.max; page++) {
        if (this.cancelRequested) {
          s.cancelled = true;
          break;
        }
        const r = await this.app.foods.importOffPage(page, PAGE_SIZE);
        s.total = r.count;
        s.pages = page;
        s.imported += r.imported;
        s.skipped += r.received - r.imported;
        if (r.received < PAGE_SIZE || page * PAGE_SIZE >= r.count) break;
        await this.sleep(this.delayMs);
      }
    } catch (e) {
      s.error = (e as Error).message.slice(0, 300);
      log.warn({ err: e }, 'OFF import hiba');
    } finally {
      s.running = false;
      s.finishedAt = new Date().toISOString();
      await this.app.settings.set('offImportLast', { ...s });
      log.info({ imported: s.imported, skipped: s.skipped, pages: s.pages }, 'OFF import vége');
    }
  }
}
