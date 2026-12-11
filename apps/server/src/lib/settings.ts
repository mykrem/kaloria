import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { appSettings } from '../db/schema.js';
import type { RegistrationMode } from '@kaloria/shared';
import type { OffImportState } from '../foods/off-import.js';

/** Az admin által állítható, adatbázisban tárolt beállítások és alapértékeik. */
export interface Settings {
  registrationMode: RegistrationMode;
  /** felhasználónkénti napi AI-hívás limit alapértéke */
  aiDailyLimit: number;
  /** a globális Groq-kulcs titkosítva (felülírja az env-et) */
  aiKeyEnc: string | null;
  aiVisionModel: string | null;
  aiTextModel: string | null;
  /** USD / 1M token – becsült költséghez (szöveges modell) */
  aiPriceInput: number;
  aiPriceOutput: number;
  /** USD / 1M token – vision modell */
  aiPriceVisionInput: number;
  aiPriceVisionOutput: number;
  /** a felhasználók megadhatnak-e saját Groq-kulcsot */
  allowUserKeys: boolean;
  /** az utolsó Open Food Facts magyar termékimport eredménye */
  offImportLast: OffImportState | null;
}

export const DEFAULT_SETTINGS: Settings = {
  registrationMode: 'invite',
  aiDailyLimit: 40,
  aiKeyEnc: null,
  aiVisionModel: null,
  aiTextModel: null,
  // Groq-árlista (2026-12): openai/gpt-oss-120b, ill. qwen/qwen3.8-27b
  aiPriceInput: 0.33,
  aiPriceOutput: 0.71,
  aiPriceVisionInput: 0.8,
  aiPriceVisionOutput: 4,
  allowUserKeys: true,
  offImportLast: null,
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
