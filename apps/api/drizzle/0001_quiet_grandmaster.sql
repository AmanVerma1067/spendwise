CREATE TYPE "public"."account_type" AS ENUM('BANK_CHECKING', 'BANK_SAVINGS', 'CASH_WALLET', 'CREDIT_CARD_UNSECURED', 'CREDIT_CARD_FD_BACKED', 'FIXED_DEPOSIT', 'COLLATERAL_FD', 'DEBT_FUND', 'INDEX_FUND', 'RETIREMENT_EPF');--> statement-breakpoint
CREATE TYPE "public"."account_wall_tag" AS ENUM('INCOME_BILLS', 'EMERGENCY_SHIELD', 'INVESTMENTS', 'CREDIT_LIABILITY', 'COLLATERAL_LOCKED');--> statement-breakpoint
CREATE TYPE "public"."bucket_type" AS ENUM('EMERGENCY_SHIELD', 'NEAR_TERM_GOALS', 'LONG_TERM_WEALTH');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"institution_name" text,
	"account_type" "account_type" NOT NULL,
	"wall_tag" "account_wall_tag" NOT NULL,
	"bucket_type" "bucket_type",
	"currency" char(3) DEFAULT 'INR' NOT NULL,
	"current_balance" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"credit_limit" numeric(18, 2),
	"collateral_fd_account_id" uuid,
	"nominee_added" boolean DEFAULT false NOT NULL,
	"nominee_updated_at" timestamp with time zone,
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_credit_limit_positive_chk" CHECK ("accounts"."credit_limit" IS NULL OR "accounts"."credit_limit" > 0),
	CONSTRAINT "accounts_collateral_not_self_chk" CHECK ("accounts"."collateral_fd_account_id" IS NULL OR "accounts"."collateral_fd_account_id" <> "accounts"."id")
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_collateral_fd_account_id_accounts_id_fk" FOREIGN KEY ("collateral_fd_account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_user_archived_idx" ON "accounts" USING btree ("user_id","is_archived");--> statement-breakpoint
CREATE INDEX "accounts_user_wall_idx" ON "accounts" USING btree ("user_id","wall_tag");