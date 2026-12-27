CREATE TYPE "public"."ingestion_status" AS ENUM('RAW_UPLOADED', 'STAGING_PARSED', 'PARTIAL_WITH_QUARANTINE', 'CURATED_APPLIED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."quarantine_resolution" AS ENUM('OPEN', 'FIXED', 'DISMISSED');--> statement-breakpoint
CREATE TABLE "ingestion_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"file_sha256" text NOT NULL,
	"parser_version" text NOT NULL,
	"status" "ingestion_status" DEFAULT 'RAW_UPLOADED' NOT NULL,
	"currency" char(3) NOT NULL,
	"opening_balance" numeric(18, 2),
	"closing_balance" numeric(18, 2),
	"failure" text,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"staged_rows" integer DEFAULT 0 NOT NULL,
	"quarantined_rows" integer DEFAULT 0 NOT NULL,
	"curated_rows" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion_quarantine_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"raw_row" jsonb NOT NULL,
	"fields" jsonb NOT NULL,
	"error_code" text NOT NULL,
	"error_message" text NOT NULL,
	"resolution" "quarantine_resolution" DEFAULT 'OPEN' NOT NULL,
	"reason" text,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ingestion_staging_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"description" text NOT NULL,
	"reference_no" text NOT NULL,
	"direction" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"running_balance" numeric(18, 2),
	"external_ref_hash" text NOT NULL,
	"legacy_hash" text,
	"is_duplicate" boolean DEFAULT false NOT NULL,
	"transaction_id" uuid,
	"transaction_type" text,
	CONSTRAINT "staged_positive" CHECK ("ingestion_staging_rows"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "ingestion_batches" ADD CONSTRAINT "ingestion_batches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_batches" ADD CONSTRAINT "ingestion_batches_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_batches" ADD CONSTRAINT "ingestion_batches_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_quarantine_rows" ADD CONSTRAINT "ingestion_quarantine_rows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_quarantine_rows" ADD CONSTRAINT "ingestion_quarantine_rows_batch_id_ingestion_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."ingestion_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_staging_rows" ADD CONSTRAINT "ingestion_staging_rows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_staging_rows" ADD CONSTRAINT "ingestion_staging_rows_batch_id_ingestion_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."ingestion_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_staging_rows" ADD CONSTRAINT "ingestion_staging_rows_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ingestion_file_uidx" ON "ingestion_batches" USING btree ("user_id","account_id","file_sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "quarantine_row_uidx" ON "ingestion_quarantine_rows" USING btree ("user_id","batch_id","row_number");--> statement-breakpoint
CREATE UNIQUE INDEX "staging_row_uidx" ON "ingestion_staging_rows" USING btree ("user_id","batch_id","row_number");--> statement-breakpoint
CREATE INDEX "staging_hash_idx" ON "ingestion_staging_rows" USING btree ("user_id","external_ref_hash");--> statement-breakpoint
CREATE INDEX "staging_link_idx" ON "ingestion_staging_rows" USING btree ("user_id","transaction_id");