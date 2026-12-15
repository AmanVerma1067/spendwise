CREATE TYPE "public"."insurance_policy_type" AS ENUM('HEALTH_EMPLOYER', 'HEALTH_PERSONAL', 'TERM_LIFE');--> statement-breakpoint
CREATE TYPE "public"."tax_regime" AS ENUM('NEW', 'OLD');--> statement-breakpoint
CREATE TABLE "epf_accounts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"uan_number_masked" text,
	"current_balance" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"nominee_added" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insurance_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"policy_type" "insurance_policy_type" NOT NULL,
	"insurer_name" text NOT NULL,
	"sum_insured" numeric(18, 2) NOT NULL,
	"annual_premium" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"room_rent_cap" text,
	"copay_pct" numeric(5, 2),
	"waiting_period_months" integer,
	"renewal_date" date,
	"nominee_added" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "salary_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"pay_month" date NOT NULL,
	"gross_pay" numeric(18, 2) NOT NULL,
	"basic_pay" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"allowances" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"epf_employee" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"epf_employer" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"professional_tax" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tds_deducted" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"conditional_bonus" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"net_credited" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tax_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"tax_year" text DEFAULT '2026-27' NOT NULL,
	"preferred_regime" "tax_regime" DEFAULT 'NEW' NOT NULL,
	"checklist_json" jsonb DEFAULT '{"form16Verified":false,"form26asReconciled":false,"aisVerified":false}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "epf_accounts" ADD CONSTRAINT "epf_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_records" ADD CONSTRAINT "salary_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_profiles" ADD CONSTRAINT "tax_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "insurance_policies_user_idx" ON "insurance_policies" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "salary_records_user_month_idx" ON "salary_records" USING btree ("user_id","pay_month");