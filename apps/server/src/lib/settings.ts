import { eq } from 'drizzle-orm';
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

  /** induláskor (és visszaállítás után) betölti az adatbázisból; utána a gyorsítótárból olvasunk */
  async load(): Promise<Settings> {
    const rows = await this.db.select().from(appSettings);
    const s: Settings = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      if (r.key in s) (s as unknown as Record<string, unknown>)[r.key] = JSON.parse(r.value);
    }
    this.cache = s;
    return s;
  }

  all(): Settings {
    if (!this.cache) throw new Error('A beállítások még nincsenek betöltve.');
    return this.cache;
  }

  get<K extends keyof Settings>(key: K): Settings[K] {
    return this.all()[key];
  }

  async set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
    const v = JSON.stringify(value);
    await this.db
      .insert(appSettings)
      .values({ key, value: v })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: v, updatedAt: new Date() },
      });
    this.cache = { ...this.all(), [key]: value };
  }

  async delete(key: keyof Settings): Promise<void> {
    await this.db.delete(appSettings).where(eq(appSettings.key, key));
    this.cache = { ...this.all(), [key]: DEFAULT_SETTINGS[key] };
  }
}
