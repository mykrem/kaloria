CREATE TABLE "food_reports" (
	"id" text PRIMARY KEY NOT NULL,
	"food_id" text NOT NULL,
	"user_id" text,
	"message" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text
);
--> statement-breakpoint
CREATE TABLE "meal_template_items" (
	"id" text PRIMARY KEY NOT NULL,
	"template_id" text NOT NULL,
	"food_id" text,
	"name" text NOT NULL,
	"brand" text,
	"source" text NOT NULL,
	"amount" double precision NOT NULL,
	"unit" text NOT NULL,
	"grams" double precision NOT NULL,
	"kcal" double precision DEFAULT 0 NOT NULL,
	"protein" double precision DEFAULT 0 NOT NULL,
	"carbs" double precision DEFAULT 0 NOT NULL,
	"sugar" double precision,
	"fat" double precision DEFAULT 0 NOT NULL,
	"sat_fat" double precision,
	"fiber" double precision,
	"salt" double precision,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meal_templates" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "food_reports" ADD CONSTRAINT "food_reports_food_id_foods_id_fk" FOREIGN KEY ("food_id") REFERENCES "public"."foods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_reports" ADD CONSTRAINT "food_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_reports" ADD CONSTRAINT "food_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meal_template_items" ADD CONSTRAINT "meal_template_items_template_id_meal_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."meal_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meal_template_items" ADD CONSTRAINT "meal_template_items_food_id_foods_id_fk" FOREIGN KEY ("food_id") REFERENCES "public"."foods"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meal_templates" ADD CONSTRAINT "meal_templates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "food_reports_status_idx" ON "food_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "food_reports_food_idx" ON "food_reports" USING btree ("food_id");--> statement-breakpoint
CREATE INDEX "meal_template_items_tpl_idx" ON "meal_template_items" USING btree ("template_id");--> statement-breakpoint
CREATE INDEX "meal_templates_user_idx" ON "meal_templates" USING btree ("user_id");--> statement-breakpoint
-- AI-ételek hibás adagmérete (pl. „1 db” → 1 g): a darabos ételnél a darab, a többinél 100 g az alapadag
UPDATE "foods" SET "serving_size" = NULL, "serving_label" = NULL WHERE "source" = 'ai' AND "serving_size" < 5;
