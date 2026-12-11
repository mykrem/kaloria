import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, real, index, uniqueIndex, primaryKey } from 'drizzle-orm/sqlite-core';

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch('subsec') * 1000)`);
const updatedAt = () =>
  integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch('subsec') * 1000)`);

/** 100 g-ra / 100 ml-re vetített tápértékek. */
const nutrients = () => ({
  kcal: real('kcal').notNull().default(0),
  protein: real('protein').notNull().default(0),
  carbs: real('carbs').notNull().default(0),
  sugar: real('sugar'),
  fat: real('fat').notNull().default(0),
  satFat: real('sat_fat'),
  fiber: real('fiber'),
  salt: real('salt'),
});

// ---------------------------------------------------------------- Auth

export const users = sqliteTable(
  'users',
  {
    id: id(),
    username: text('username').notNull(),
    /** kisbetűs, normalizált – egyediség és keresés */
    usernameNorm: text('username_norm').notNull(),
    displayName: text('display_name'),
    role: text('role', { enum: ['admin', 'user'] })
      .notNull()
      .default('user'),
    /** WebAuthn user handle (véletlen, base64url) – nem a belső id */
    webauthnUserId: text('webauthn_user_id').notNull(),
    /** A felhasználó saját Groq-kulcsa, a MASTER_KEY-jel titkosítva (lásd lib/crypto.ts).
     *  Az oszlopnév történeti: az 1.0.0 még xAI-t használt. */
    aiKeyEnc: text('xai_key_enc'),
    /** napi AI-hívás limit (null = globális alapérték) */
    aiDailyLimit: integer('ai_daily_limit'),
    storeImages: integer('store_images', { mode: 'boolean' }).notNull().default(false),
    disabled: integer('disabled', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('users_username_norm_uq').on(t.usernameNorm),
    uniqueIndex('users_webauthn_uq').on(t.webauthnUserId),
  ],
);

export const credentials = sqliteTable(
  'credentials',
  {
    /** credential ID, base64url */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    transports: text('transports'),
    deviceType: text('device_type'),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull().default(false),
    name: text('name').notNull(),
    aaguid: text('aaguid'),
    createdAt: createdAt(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('credentials_user_idx').on(t.userId)],
);

export const recoveryCodes = sqliteTable(
  'recovery_codes',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: integer('used_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
  },
  (t) => [index('recovery_user_idx').on(t.userId), uniqueIndex('recovery_hash_uq').on(t.codeHash)],
);

export const invites = sqliteTable('invites', {
  id: id(),
  codeHash: text('code_hash').notNull().unique(),
  /** az első néhány karakter, hogy az admin felismerje */
  hint: text('hint').notNull(),
  note: text('note'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  maxUses: integer('max_uses').notNull().default(1),
  uses: integer('uses').notNull().default(0),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
  createdAt: createdAt(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    /** a süti tokenjének SHA-256 hash-e */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    /** helyreállító kóddal belépett: csak passkey-regisztrációra jogosít */
    recovery: integer('recovery', { mode: 'boolean' }).notNull().default(false),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastSeenAt: integer('last_seen_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_exp_idx').on(t.expiresAt)],
);

export const challenges = sqliteTable(
  'challenges',
  {
    id: id(),
    challenge: text('challenge').notNull(),
    purpose: text('purpose', { enum: ['register', 'login', 'add-passkey'] }).notNull(),
    userId: text('user_id'),
    /** regisztrációnál a még nem létező felhasználó adatai (JSON) */
    payload: text('payload'),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('challenges_exp_idx').on(t.expiresAt)],
);

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------- Élelmiszerek

export const FOOD_SOURCES = ['own', 'label', 'off', 'usda', 'ai', 'recipe'] as const;
export type FoodSource = (typeof FOOD_SOURCES)[number];

export const foods = sqliteTable(
  'foods',
  {
    id: id(),
    /** null = közösségi/gyorsítótárazott külső tétel */
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    nameNorm: text('name_norm').notNull(),
    brand: text('brand'),
    barcode: text('barcode'),
    source: text('source', { enum: FOOD_SOURCES }).notNull(),
    /** 0..1 – a forrás és az adat teljessége alapján */
    confidence: real('confidence').notNull().default(0.5),
    /** g vagy ml – a tápértékek erre a 100 egységre vonatkoznak */
    basis: text('basis', { enum: ['g', 'ml'] })
      .notNull()
      .default('g'),
    ...nutrients(),
    servingSize: real('serving_size'),
    servingLabel: text('serving_label'),
    /** g/ml – ml→g átváltáshoz */
    density: real('density'),
    ingredients: text('ingredients'),
    allergens: text('allergens'),
    externalId: text('external_id'),
    lang: text('lang'),
    /** magyar termék/étel: a felhasználók saját tételei mindig, az OFF-termékek ha Magyarországon kaphatók
     *  (countries_tags, magyar név, 599-es vonalkód), az USDA-tételek soha */
    hu: integer('hu', { mode: 'boolean' }).notNull().default(true),
    /** közösségi: a szerver többi felhasználója is látja */
    shared: integer('shared', { mode: 'boolean' }).notNull().default(true),
    imageUrl: text('image_url'),
    fetchedAt: integer('fetched_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('foods_barcode_idx').on(t.barcode),
    index('foods_name_idx').on(t.nameNorm),
    index('foods_owner_idx').on(t.ownerId),
    index('foods_hu_idx').on(t.hu),
    uniqueIndex('foods_ext_uq').on(t.source, t.externalId),
  ],
);

/** Egyedi mértékegységek egy élelmiszerhez (pl. 1 db = 55 g, 1 szelet = 30 g). */
export const foodUnits = sqliteTable(
  'food_units',
  {
    id: id(),
    foodId: text('food_id')
      .notNull()
      .references(() => foods.id, { onDelete: 'cascade' }),
    unit: text('unit').notNull(),
    label: text('label'),
    grams: real('grams').notNull(),
  },
  (t) => [uniqueIndex('food_units_uq').on(t.foodId, t.unit)],
);

// ---------------------------------------------------------------- Receptek

export const recipes = sqliteTable(
  'recipes',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    servings: real('servings').notNull().default(1),
    /** főzés utáni tömeg (g); null = az összetevők összege */
    cookedWeight: real('cooked_weight'),
    notes: text('notes'),
    /** a hozzá tartozó, automatikusan frissített foods sor (source=recipe) */
    foodId: text('food_id').references(() => foods.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('recipes_user_idx').on(t.userId)],
);

export const recipeItems = sqliteTable(
  'recipe_items',
  {
    id: id(),
    recipeId: text('recipe_id')
      .notNull()
      .references(() => recipes.id, { onDelete: 'cascade' }),
    foodId: text('food_id')
      .notNull()
      .references(() => foods.id, { onDelete: 'restrict' }),
    amount: real('amount').notNull(),
    unit: text('unit').notNull(),
    grams: real('grams').notNull(),
    sort: integer('sort').notNull().default(0),
  },
  (t) => [index('recipe_items_recipe_idx').on(t.recipeId)],
);

// ---------------------------------------------------------------- Napló

export const mealTypes = sqliteTable(
  'meal_types',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sort: integer('sort').notNull().default(0),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('meal_types_user_idx').on(t.userId)],
);

export const logEntries = sqliteTable(
  'log_entries',
  {
    /** kliens generálja (UUID) – az offline szinkron idempotens */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** YYYY-MM-DD, a felhasználó helyi napja */
    date: text('date').notNull(),
    mealTypeId: text('meal_type_id').references(() => mealTypes.id, { onDelete: 'set null' }),
    foodId: text('food_id').references(() => foods.id, { onDelete: 'set null' }),
    /** pillanatkép: a napló akkor is helyes marad, ha a termék később változik */
    name: text('name').notNull(),
    brand: text('brand'),
    source: text('source', { enum: FOOD_SOURCES }).notNull(),
    amount: real('amount').notNull(),
    unit: text('unit').notNull(),
    grams: real('grams').notNull(),
    ...nutrients(),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('log_user_date_idx').on(t.userId, t.date), index('log_user_food_idx').on(t.userId, t.foodId)],
);

export const favorites = sqliteTable(
  'favorites',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    foodId: text('food_id')
      .notNull()
      .references(() => foods.id, { onDelete: 'cascade' }),
    defaultAmount: real('default_amount'),
    defaultUnit: text('default_unit'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.foodId] })],
);

// ---------------------------------------------------------------- Célok, mérések

export const profiles = sqliteTable('profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  sex: text('sex', { enum: ['male', 'female'] }),
  birthYear: integer('birth_year'),
  heightCm: real('height_cm'),
  activity: text('activity', { enum: ['sedentary', 'light', 'moderate', 'active', 'very_active'] }),
  goal: text('goal', { enum: ['lose', 'maintain', 'gain'] }),
  /** kg/hét */
  goalRate: real('goal_rate'),
  updatedAt: updatedAt(),
});

export const goals = sqliteTable(
  'goals',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** YYYY-MM-DD – ettől a naptól érvényes */
    effectiveFrom: text('effective_from').notNull(),
    kcal: real('kcal').notNull(),
    protein: real('protein').notNull(),
    carbs: real('carbs').notNull(),
    fat: real('fat').notNull(),
    fiber: real('fiber'),
    sugar: real('sugar'),
    salt: real('salt'),
    waterMl: real('water_ml'),
    manual: integer('manual', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('goals_user_from_uq').on(t.userId, t.effectiveFrom)],
);

export const bodyMetrics = sqliteTable(
  'body_metrics',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    weightKg: real('weight_kg'),
    waistCm: real('waist_cm'),
    hipCm: real('hip_cm'),
    chestCm: real('chest_cm'),
    armCm: real('arm_cm'),
    thighCm: real('thigh_cm'),
    bodyFatPct: real('body_fat_pct'),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('body_user_date_idx').on(t.userId, t.date)],
);

export const waterLogs = sqliteTable(
  'water_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    ml: real('ml').notNull(),
    createdAt: createdAt(),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('water_user_date_idx').on(t.userId, t.date)],
);

// ---------------------------------------------------------------- AI

export const aiCalls = sqliteTable(
  'ai_calls',
  {
    id: id(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind', { enum: ['photo', 'label', 'text', 'summary', 'translate', 'test'] }).notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    costUsd: real('cost_usd').notNull().default(0),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    error: text('error'),
    latencyMs: integer('latency_ms'),
    /** a felhasználó saját kulcsával ment-e */
    ownKey: integer('own_key', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('ai_calls_user_created_idx').on(t.userId, t.createdAt),
    index('ai_calls_created_idx').on(t.createdAt),
  ],
);

export const aiSummaries = sqliteTable(
  'ai_summaries',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** a hét hétfője, YYYY-MM-DD */
    weekStart: text('week_start').notNull(),
    content: text('content').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('ai_summaries_uq').on(t.userId, t.weekStart)],
);

/** Csak akkor kerül ide kép, ha a felhasználó bekapcsolja a tárolást. */
export const images = sqliteTable(
  'images',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    kind: text('kind', { enum: ['photo', 'label'] }).notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('images_user_idx').on(t.userId)],
);
