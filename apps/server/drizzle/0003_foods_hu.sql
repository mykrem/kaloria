ALTER TABLE `foods` ADD `hu` integer DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX `foods_hu_idx` ON `foods` (`hu`);--> statement-breakpoint
-- meglévő külső tételek besorolása: USDA soha, OFF ha magyar nyelvű vagy 599-es (magyar) vonalkódú
UPDATE `foods` SET `hu` = 0 WHERE `source` = 'usda' OR (`source` = 'off' AND coalesce(`lang`, '') <> 'hu' AND coalesce(`barcode`, '') NOT LIKE '599%');
