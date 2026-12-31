CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TYPE "public"."merchant_review_status" AS ENUM('AUTO_MATCHED', 'NEEDS_REVIEW', 'CONFIRMED', 'MERGED');--> statement-breakpoint
CREATE TABLE "merchant_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"merchant_id" uuid,
	"alias_raw" text NOT NULL,
	"alias_normalized" text NOT NULL,
	"status" "merchant_review_status" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchant_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"action" text NOT NULL,
	"target_id" uuid NOT NULL,
	"source_id" uuid,
	"rule" text NOT NULL,
	"before_state" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchant_master" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"default_category_id" uuid,
	"trust_rank" integer DEFAULT 0 NOT NULL,
	"status" "merchant_review_status" DEFAULT 'NEEDS_REVIEW' NOT NULL,
	"merged_into_id" uuid
);
--> statement-breakpoint
ALTER TABLE "ingestion_staging_rows" ADD COLUMN "merchant_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "merchant_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "merchant_alias_id" uuid;--> statement-breakpoint
ALTER TABLE "merchant_aliases" ADD CONSTRAINT "merchant_aliases_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_aliases" ADD CONSTRAINT "merchant_aliases_merchant_id_merchant_master_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant_master"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_audit_logs" ADD CONSTRAINT "merchant_audit_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_audit_logs" ADD CONSTRAINT "merchant_audit_logs_target_id_merchant_master_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."merchant_master"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_audit_logs" ADD CONSTRAINT "merchant_audit_logs_source_id_merchant_master_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."merchant_master"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_master" ADD CONSTRAINT "merchant_master_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_master" ADD CONSTRAINT "merchant_master_default_category_id_categories_id_fk" FOREIGN KEY ("default_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_master" ADD CONSTRAINT "merchant_master_merged_into_id_merchant_master_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."merchant_master"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_alias_uidx" ON "merchant_aliases" USING btree ("user_id","alias_normalized");--> statement-breakpoint
CREATE INDEX "merchant_alias_trgm_idx" ON "merchant_aliases" USING gin ("alias_normalized" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "merchant_audit_owner_idx" ON "merchant_audit_logs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "merchant_owner_idx" ON "merchant_master" USING btree ("user_id","status");--> statement-breakpoint
ALTER TABLE "ingestion_staging_rows" ADD CONSTRAINT "ingestion_staging_rows_merchant_id_merchant_master_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant_master"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_merchant_id_merchant_master_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant_master"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_merchant_alias_id_merchant_aliases_id_fk" FOREIGN KEY ("merchant_alias_id") REFERENCES "public"."merchant_aliases"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION protect_merchant_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Permit only the owning user's FK cascade during account erasure.
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Merchant audit history is append-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER merchant_history_immutable BEFORE UPDATE OR DELETE ON merchant_audit_logs
FOR EACH ROW EXECUTE FUNCTION protect_merchant_audit();
--> statement-breakpoint
CREATE TRIGGER merchant_history_no_truncate BEFORE TRUNCATE ON merchant_audit_logs
FOR EACH STATEMENT EXECUTE FUNCTION protect_merchant_audit();
