import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { appSettings } from '../db/schema.js';
import type { RegistrationMode } from '@kaloria/shared';

/** Az admin által állítható, adatbázisban tárolt beállítások és alapértékeik. */
export interface Settings {
  registrationMode: RegistrationMode;
  /** felhasználónkénti napi AI-hívás limit alapértéke */
  aiDailyLimit: number;
  /** a globális xAI kulcs titkosítva (felülírja az env-et) */
  xaiKeyEnc: string | null;
  grokVisionModel: string | null;
  grokTextModel: string | null;
  /** USD / 1M token – becsült költséghez */
  aiPriceInput: number;
  aiPriceOutput: number;
  /** a felhasználók megadhatnak-e saját xAI kulcsot */
  allowUserKeys: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  registrationMode: 'invite',
  aiDailyLimit: 40,
  xaiKeyEnc: null,
  grokVisionModel: null,
  grokTextModel: null,
  aiPriceInput: 2,
  aiPriceOutput: 6,
  allowUserKeys: true,
};

export class SettingsStore {
  private cache: Settings | null = null;
  constructor(private db: Db) {}

  all(): Settings {
    if (this.cache) return this.cache;
    const rows = this.db.select().from(appSettings).all();
    const s: Settings = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      if (r.key in s) (s as unknown as Record<string, unknown>)[r.key] = JSON.parse(r.value);
    }
    this.cache = s;
    return s;
  }

  get<K extends keyof Settings>(key: K): Settings[K] {
    return this.all()[key];
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    const v = JSON.stringify(value);
    this.db
      .insert(appSettings)
      .values({ key, value: v })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: v, updatedAt: sql`(unixepoch('subsec') * 1000)` },
      })
      .run();
    this.cache = null;
  }

  delete(key: keyof Settings): void {
    this.db.delete(appSettings).where(eq(appSettings.key, key)).run();
    this.cache = null;
  }
}
