-- 1.1.0: xAI Grok → Groq. A tárolt xAI-kulcsok és -modellek a Groqnál nem érvényesek, ezért töröljük őket;
-- az árak is a Groq-árlista alapértékeire állnak vissza.
DELETE FROM `app_settings` WHERE `key` IN ('xaiKeyEnc', 'grokVisionModel', 'grokTextModel', 'aiPriceInput', 'aiPriceOutput');
--> statement-breakpoint
UPDATE `users` SET `xai_key_enc` = NULL WHERE `xai_key_enc` IS NOT NULL;
