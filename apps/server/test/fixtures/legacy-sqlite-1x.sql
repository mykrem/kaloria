CREATE TABLE `ai_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`kind` text NOT NULL,
	`model` text NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cached_tokens` integer DEFAULT 0 NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`ok` integer NOT NULL,
	`error` text,
	`latency_ms` integer,
	`own_key` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
;
CREATE INDEX `ai_calls_user_created_idx` ON `ai_calls` (`user_id`,`created_at`);;
CREATE INDEX `ai_calls_created_idx` ON `ai_calls` (`created_at`);;
CREATE TABLE `ai_summaries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`week_start` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE UNIQUE INDEX `ai_summaries_uq` ON `ai_summaries` (`user_id`,`week_start`);;
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL
);
;
CREATE TABLE `body_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`weight_kg` real,
	`waist_cm` real,
	`hip_cm` real,
	`chest_cm` real,
	`arm_cm` real,
	`thigh_cm` real,
	`body_fat_pct` real,
	`note` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE INDEX `body_user_date_idx` ON `body_metrics` (`user_id`,`date`);;
CREATE TABLE `challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`challenge` text NOT NULL,
	`purpose` text NOT NULL,
	`user_id` text,
	`payload` text,
	`expires_at` integer NOT NULL
);
;
CREATE INDEX `challenges_exp_idx` ON `challenges` (`expires_at`);;
CREATE TABLE `credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`public_key` text NOT NULL,
	`counter` integer DEFAULT 0 NOT NULL,
	`transports` text,
	`device_type` text,
	`backed_up` integer DEFAULT false NOT NULL,
	`name` text NOT NULL,
	`aaguid` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`last_used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE INDEX `credentials_user_idx` ON `credentials` (`user_id`);;
CREATE TABLE `favorites` (
	`user_id` text NOT NULL,
	`food_id` text NOT NULL,
	`default_amount` real,
	`default_unit` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	PRIMARY KEY(`user_id`, `food_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE TABLE `food_units` (
	`id` text PRIMARY KEY NOT NULL,
	`food_id` text NOT NULL,
	`unit` text NOT NULL,
	`label` text,
	`grams` real NOT NULL,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE UNIQUE INDEX `food_units_uq` ON `food_units` (`food_id`,`unit`);;
CREATE TABLE `foods` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text,
	`name` text NOT NULL,
	`name_norm` text NOT NULL,
	`brand` text,
	`barcode` text,
	`source` text NOT NULL,
	`confidence` real DEFAULT 0.5 NOT NULL,
	`basis` text DEFAULT 'g' NOT NULL,
	`kcal` real DEFAULT 0 NOT NULL,
	`protein` real DEFAULT 0 NOT NULL,
	`carbs` real DEFAULT 0 NOT NULL,
	`sugar` real,
	`fat` real DEFAULT 0 NOT NULL,
	`sat_fat` real,
	`fiber` real,
	`salt` real,
	`serving_size` real,
	`serving_label` text,
	`density` real,
	`ingredients` text,
	`allergens` text,
	`external_id` text,
	`lang` text,
	`shared` integer DEFAULT true NOT NULL,
	`image_url` text,
	`fetched_at` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
;
CREATE INDEX `foods_barcode_idx` ON `foods` (`barcode`);;
CREATE INDEX `foods_name_idx` ON `foods` (`name_norm`);;
CREATE INDEX `foods_owner_idx` ON `foods` (`owner_id`);;
CREATE UNIQUE INDEX `foods_ext_uq` ON `foods` (`source`,`external_id`);;
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`effective_from` text NOT NULL,
	`kcal` real NOT NULL,
	`protein` real NOT NULL,
	`carbs` real NOT NULL,
	`fat` real NOT NULL,
	`fiber` real,
	`sugar` real,
	`salt` real,
	`water_ml` real,
	`manual` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE UNIQUE INDEX `goals_user_from_uq` ON `goals` (`user_id`,`effective_from`);;
CREATE TABLE `images` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`path` text NOT NULL,
	`kind` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE INDEX `images_user_idx` ON `images` (`user_id`);;
CREATE TABLE `invites` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`hint` text NOT NULL,
	`note` text,
	`created_by` text,
	`max_uses` integer DEFAULT 1 NOT NULL,
	`uses` integer DEFAULT 0 NOT NULL,
	`expires_at` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
;
CREATE UNIQUE INDEX `invites_code_hash_unique` ON `invites` (`code_hash`);;
CREATE TABLE `log_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`meal_type_id` text,
	`food_id` text,
	`name` text NOT NULL,
	`brand` text,
	`source` text NOT NULL,
	`amount` real NOT NULL,
	`unit` text NOT NULL,
	`grams` real NOT NULL,
	`kcal` real DEFAULT 0 NOT NULL,
	`protein` real DEFAULT 0 NOT NULL,
	`carbs` real DEFAULT 0 NOT NULL,
	`sugar` real,
	`fat` real DEFAULT 0 NOT NULL,
	`sat_fat` real,
	`fiber` real,
	`salt` real,
	`note` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meal_type_id`) REFERENCES `meal_types`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE set null
);
;
CREATE INDEX `log_user_date_idx` ON `log_entries` (`user_id`,`date`);;
CREATE INDEX `log_user_food_idx` ON `log_entries` (`user_id`,`food_id`);;
CREATE TABLE `meal_types` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE INDEX `meal_types_user_idx` ON `meal_types` (`user_id`);;
CREATE TABLE `profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`sex` text,
	`birth_year` integer,
	`height_cm` real,
	`activity` text,
	`goal` text,
	`goal_rate` real,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE TABLE `recipe_items` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`food_id` text NOT NULL,
	`amount` real NOT NULL,
	`unit` text NOT NULL,
	`grams` real NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE restrict
);
;
CREATE INDEX `recipe_items_recipe_idx` ON `recipe_items` (`recipe_id`);;
CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`servings` real DEFAULT 1 NOT NULL,
	`notes` text,
	`food_id` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE set null
);
;
CREATE INDEX `recipes_user_idx` ON `recipes` (`user_id`);;
CREATE TABLE `recovery_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`used_at` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE INDEX `recovery_user_idx` ON `recovery_codes` (`user_id`);;
CREATE UNIQUE INDEX `recovery_hash_uq` ON `recovery_codes` (`code_hash`);;
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`recovery` integer DEFAULT false NOT NULL,
	`ip` text,
	`user_agent` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`last_seen_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);;
CREATE INDEX `sessions_exp_idx` ON `sessions` (`expires_at`);;
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`username_norm` text NOT NULL,
	`display_name` text,
	`role` text DEFAULT 'user' NOT NULL,
	`webauthn_user_id` text NOT NULL,
	`xai_key_enc` text,
	`ai_daily_limit` integer,
	`store_images` integer DEFAULT false NOT NULL,
	`disabled` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL
);
;
CREATE UNIQUE INDEX `users_username_norm_uq` ON `users` (`username_norm`);;
CREATE UNIQUE INDEX `users_webauthn_uq` ON `users` (`webauthn_user_id`);;
CREATE TABLE `water_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`ml` real NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
;
CREATE INDEX `water_user_date_idx` ON `water_logs` (`user_id`,`date`);
ALTER TABLE `recipes` ADD `cooked_weight` real;
-- 1.1.0: xAI Grok → Groq. A tárolt xAI-kulcsok és -modellek a Groqnál nem érvényesek, ezért töröljük őket;
-- az árak is a Groq-árlista alapértékeire állnak vissza.
DELETE FROM `app_settings` WHERE `key` IN ('xaiKeyEnc', 'grokVisionModel', 'grokTextModel', 'aiPriceInput', 'aiPriceOutput');
;
UPDATE `users` SET `xai_key_enc` = NULL WHERE `xai_key_enc` IS NOT NULL;

ALTER TABLE `foods` ADD `hu` integer DEFAULT true NOT NULL;;
CREATE INDEX `foods_hu_idx` ON `foods` (`hu`);;
-- meglévő külső tételek besorolása: USDA soha, OFF ha magyar nyelvű vagy 599-es (magyar) vonalkódú
UPDATE `foods` SET `hu` = 0 WHERE `source` = 'usda' OR (`source` = 'off' AND coalesce(`lang`, '') <> 'hu' AND coalesce(`barcode`, '') NOT LIKE '599%');

