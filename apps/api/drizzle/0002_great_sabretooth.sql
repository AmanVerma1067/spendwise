CREATE TYPE "public"."category_kind" AS ENUM('INCOME', 'EXPENSE');--> statement-breakpoint
CREATE TYPE "public"."transaction_type" AS ENUM('INCOME', 'EXPENSE', 'TRANSFER', 'CREDIT_CARD_PAYMENT', 'INVESTMENT_CONTRIBUTION', 'INVESTMENT_REDEMPTION', 'ADJUSTMENT');--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" "category_kind" NOT NULL,
	"is_essential" boolean DEFAULT false NOT NULL,
	"monthly_budget_limit" numeric(18, 2),
	"icon" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_method" text NOT NULL,
	"request_path" text NOT NULL,
	"request_hash" text NOT NULL,
	"response_status" integer NOT NULL,
	"response_body" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"counterparty_account_id" uuid,
	"category_id" uuid,
	"transaction_type" "transaction_type" NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"currency" char(3) DEFAULT 'INR' NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"merchant_raw" text,
	"notes" text,
	"external_ref_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_amount_positive_chk" CHECK ("transactions"."amount" > 0),
	CONSTRAINT "transactions_counterparty_differs_chk" CHECK ("transactions"."counterparty_account_id" IS NULL OR "transactions"."counterparty_account_id" <> "transactions"."account_id"),
	CONSTRAINT "transactions_transfer_requires_counterparty_chk" CHECK ("transactions"."transaction_type" NOT IN ('TRANSFER', 'CREDIT_CARD_PAYMENT') OR "transactions"."counterparty_account_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_counterparty_account_id_accounts_id_fk" FOREIGN KEY ("counterparty_account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "categories_user_name_kind_uidx" ON "categories" USING btree ("user_id",lower("name"),"kind");--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_user_key_uidx" ON "idempotency_keys" USING btree ("user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "transactions_user_occurred_id_idx" ON "transactions" USING btree ("user_id","occurred_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "transactions_user_account_occurred_idx" ON "transactions" USING btree ("user_id","account_id","occurred_at" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_external_ref_uidx" ON "transactions" USING btree ("user_id","account_id","external_ref_hash") WHERE "transactions"."external_ref_hash" IS NOT NULL;