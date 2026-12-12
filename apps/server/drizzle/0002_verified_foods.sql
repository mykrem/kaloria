ALTER TABLE "foods" ADD COLUMN "verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "foods_verified_idx" ON "foods" USING btree ("verified");--> statement-breakpoint
-- a felhasználók saját tételei és receptjei ellenőrzöttnek számítanak (a külső és az AI-tételek nem)
UPDATE "foods" SET "verified" = true WHERE "owner_id" IS NOT NULL AND "source" IN ('own', 'label', 'recipe');
