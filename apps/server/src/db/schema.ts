import {
  pgTable,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const createdAt = () => timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();

/** 100 g-ra / 100 ml-re vetített tápértékek. */
const nutrients = () => ({
  kcal: doublePrecision('kcal').notNull().default(0),
  protein: doublePrecision('protein').notNull().default(0),
  carbs: doublePrecision('carbs').notNull().default(0),
  sugar: doublePrecision('sugar'),
  fat: doublePrecision('fat').notNull().default(0),
  satFat: doublePrecision('sat_fat'),
  fiber: doublePrecision('fiber'),
  salt: doublePrecision('salt'),
});

// ---------------------------------------------------------------- Auth

export const users = pgTable(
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
    disabled: boolean('disabled').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('users_username_norm_uq').on(t.usernameNorm),
    uniqueIndex('users_webauthn_uq').on(t.webauthnUserId),
  ],
);

export const credentials = pgTable(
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
    backedUp: boolean('backed_up').notNull().default(false),
    name: text('name').notNull(),
    aaguid: text('aaguid'),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [index('credentials_user_idx').on(t.userId)],
);

export const recoveryCodes = pgTable(
  'recovery_codes',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
  },
  (t) => [index('recovery_user_idx').on(t.userId), uniqueIndex('recovery_hash_uq').on(t.codeHash)],
);

export const invites = pgTable('invites', {
  id: id(),
  codeHash: text('code_hash').notNull().unique(),
  /** az első néhány karakter, hogy az admin felismerje */
  hint: text('hint').notNull(),
  note: text('note'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  maxUses: integer('max_uses').notNull().default(1),
  uses: integer('uses').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    /** a süti tokenjének SHA-256 hash-e */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    /** helyreállító kóddal belépett: csak passkey-regisztrációra jogosít */
    recovery: boolean('recovery').notNull().default(false),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_exp_idx').on(t.expiresAt)],
);

export const challenges = pgTable(
  'challenges',
  {
    id: id(),
    challenge: text('challenge').notNull(),
    purpose: text('purpose', { enum: ['register', 'login', 'add-passkey'] }).notNull(),
    userId: text('user_id'),
    /** regisztrációnál a még nem létező felhasználó adatai (JSON) */
    payload: text('payload'),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [index('challenges_exp_idx').on(t.expiresAt)],
);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------- Élelmiszerek

export const FOOD_SOURCES = ['own', 'label', 'off', 'usda', 'ai', 'recipe'] as const;
export type FoodSource = (typeof FOOD_SOURCES)[number];

export const foods = pgTable(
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
    confidence: doublePrecision('confidence').notNull().default(0.5),
    /** g vagy ml – a tápértékek erre a 100 egységre vonatkoznak */
    basis: text('basis', { enum: ['g', 'ml'] })
      .notNull()
      .default('g'),
    ...nutrients(),
    servingSize: doublePrecision('serving_size'),
    servingLabel: text('serving_label'),
    /** g/ml – ml→g átváltáshoz */
    density: doublePrecision('density'),
    ingredients: text('ingredients'),
    allergens: text('allergens'),
    /** elkészítés módja (pl. nyers, roston sült, panírozott, olajban sült) – főleg AI-ételeknél */
    preparation: text('preparation'),
    externalId: text('external_id'),
    lang: text('lang'),
    /** ellenőrzött tápérték: felhasználó vitte fel / ellenőrizte (a külső tételek ellenőrzés után másolatként) */
    verified: boolean('verified').notNull().default(false),
    /** közösségi: a szerver többi felhasználója is látja */
    shared: boolean('shared').notNull().default(true),
    imageUrl: text('image_url'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('foods_barcode_idx').on(t.barcode),
    index('foods_name_idx').on(t.nameNorm),
    index('foods_owner_idx').on(t.ownerId),
    index('foods_verified_idx').on(t.verified),
    uniqueIndex('foods_ext_uq').on(t.source, t.externalId),
  ],
);

/** Egyedi mértékegységek egy élelmiszerhez (pl. 1 db = 55 g, 1 szelet = 30 g). */
export const foodUnits = pgTable(
  'food_units',
  {
    id: id(),
    foodId: text('food_id')
      .notNull()
      .references(() => foods.id, { onDelete: 'cascade' }),
    unit: text('unit').notNull(),
    label: text('label'),
    grams: doublePrecision('grams').notNull(),
  },
  (t) => [uniqueIndex('food_units_uq').on(t.foodId, t.unit)],
);

// ---------------------------------------------------------------- Receptek

export const recipes = pgTable(
  'recipes',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    servings: doublePrecision('servings').notNull().default(1),
    /** főzés utáni tömeg (g); null = az összetevők összege */
    cookedWeight: doublePrecision('cooked_weight'),
    notes: text('notes'),
    /** a hozzá tartozó, automatikusan frissített foods sor (source=recipe) */
    foodId: text('food_id').references(() => foods.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('recipes_user_idx').on(t.userId)],
);

export const recipeItems = pgTable(
  'recipe_items',
  {
    id: id(),
    recipeId: text('recipe_id')
      .notNull()
      .references(() => recipes.id, { onDelete: 'cascade' }),
    foodId: text('food_id')
      .notNull()
      .references(() => foods.id, { onDelete: 'restrict' }),
    amount: doublePrecision('amount').notNull(),
    unit: text('unit').notNull(),
    grams: doublePrecision('grams').notNull(),
    sort: integer('sort').notNull().default(0),
  },
  (t) => [index('recipe_items_recipe_idx').on(t.recipeId)],
);

// ---------------------------------------------------------------- Napló

export const mealTypes = pgTable(
  'meal_types',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sort: integer('sort').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
  },
  (t) => [index('meal_types_user_idx').on(t.userId)],
);

export const logEntries = pgTable(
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
    amount: doublePrecision('amount').notNull(),
    unit: text('unit').notNull(),
    grams: doublePrecision('grams').notNull(),
    ...nutrients(),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [index('log_user_date_idx').on(t.userId, t.date), index('log_user_food_idx').on(t.userId, t.foodId)],
);

export const favorites = pgTable(
  'favorites',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    foodId: text('food_id')
      .notNull()
      .references(() => foods.id, { onDelete: 'cascade' }),
    defaultAmount: doublePrecision('default_amount'),
    defaultUnit: text('default_unit'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.foodId] })],
);

/** Mentett étkezés („menü”): több tétel egyben rögzíthető. A tételek pillanatképek, élelmiszer-hivatkozással. */
export const mealTemplates = pgTable(
  'meal_templates',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('meal_templates_user_idx').on(t.userId)],
);

export const mealTemplateItems = pgTable(
  'meal_template_items',
  {
    id: id(),
    templateId: text('template_id')
      .notNull()
      .references(() => mealTemplates.id, { onDelete: 'cascade' }),
    foodId: text('food_id').references(() => foods.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    brand: text('brand'),
    source: text('source', { enum: FOOD_SOURCES }).notNull(),
    amount: doublePrecision('amount').notNull(),
    unit: text('unit').notNull(),
    grams: doublePrecision('grams').notNull(),
    ...nutrients(),
    sort: integer('sort').notNull().default(0),
  },
  (t) => [index('meal_template_items_tpl_idx').on(t.templateId)],
);

/** Hibás tápérték / adat jelzése egy élelmiszernél – az admin ellenőrzési sorába kerül. */
export const foodReports = pgTable(
  'food_reports',
  {
    id: id(),
    foodId: text('food_id')
      .notNull()
      .references(() => foods.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    message: text('message').notNull(),
    status: text('status', { enum: ['open', 'resolved', 'rejected'] })
      .notNull()
      .default('open'),
    createdAt: createdAt(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true, mode: 'date' }),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('food_reports_status_idx').on(t.status, t.createdAt),
    index('food_reports_food_idx').on(t.foodId),
  ],
);

// ---------------------------------------------------------------- Célok, mérések

export const profiles = pgTable('profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  sex: text('sex', { enum: ['male', 'female'] }),
  birthYear: integer('birth_year'),
  heightCm: doublePrecision('height_cm'),
  activity: text('activity', { enum: ['sedentary', 'light', 'moderate', 'active', 'very_active'] }),
  goal: text('goal', { enum: ['lose', 'maintain', 'gain'] }),
  /** kg/hét */
  goalRate: doublePrecision('goal_rate'),
  updatedAt: updatedAt(),
});

export const goals = pgTable(
  'goals',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** YYYY-MM-DD – ettől a naptól érvényes */
    effectiveFrom: text('effective_from').notNull(),
    kcal: doublePrecision('kcal').notNull(),
    protein: doublePrecision('protein').notNull(),
    carbs: doublePrecision('carbs').notNull(),
    fat: doublePrecision('fat').notNull(),
    fiber: doublePrecision('fiber'),
    sugar: doublePrecision('sugar'),
    salt: doublePrecision('salt'),
    waterMl: doublePrecision('water_ml'),
    manual: boolean('manual').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('goals_user_from_uq').on(t.userId, t.effectiveFrom)],
);

export const bodyMetrics = pgTable(
  'body_metrics',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    weightKg: doublePrecision('weight_kg'),
    waistCm: doublePrecision('waist_cm'),
    hipCm: doublePrecision('hip_cm'),
    chestCm: doublePrecision('chest_cm'),
    armCm: doublePrecision('arm_cm'),
    thighCm: doublePrecision('thigh_cm'),
    bodyFatPct: doublePrecision('body_fat_pct'),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [index('body_user_date_idx').on(t.userId, t.date)],
);

export const waterLogs = pgTable(
  'water_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    ml: doublePrecision('ml').notNull(),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [index('water_user_date_idx').on(t.userId, t.date)],
);

// ---------------------------------------------------------------- AI

export const aiCalls = pgTable(
  'ai_calls',
  {
    id: id(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind', {
      enum: ['photo', 'label', 'text', 'generate', 'portion', 'dedupe', 'summary', 'translate', 'test'],
    }).notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    costUsd: doublePrecision('cost_usd').notNull().default(0),
    ok: boolean('ok').notNull(),
    error: text('error'),
    latencyMs: integer('latency_ms'),
    /** a felhasználó saját kulcsával ment-e */
    ownKey: boolean('own_key').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('ai_calls_user_created_idx').on(t.userId, t.createdAt),
    index('ai_calls_created_idx').on(t.createdAt),
  ],
);

export const aiSummaries = pgTable(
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
export const images = pgTable(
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
