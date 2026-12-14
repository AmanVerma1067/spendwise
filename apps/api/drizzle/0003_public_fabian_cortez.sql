CREATE TYPE "public"."bucket_status" AS ENUM('BUILDING', 'FULL', 'PAUSED');--> statement-breakpoint
CREATE TYPE "public"."life_stage_mode" AS ENUM('TIGHT_MARGIN_INTERN', 'STABILIZING_EARLY_CAREER', 'FULL_TIME_WEALTH_BUILDING');--> statement-breakpoint
CREATE TABLE "buckets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"bucket_type" "bucket_type" NOT NULL,
	"name" text NOT NULL,
	"target_amount" numeric(18, 2) NOT NULL,
	"target_date" date,
	"status" "bucket_status" DEFAULT 'BUILDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "strategy_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"life_stage_mode" "life_stage_mode" DEFAULT 'STABILIZING_EARLY_CAREER' NOT NULL,
	"currency" char(3) DEFAULT 'INR' NOT NULL,
	"monthly_survival_baseline" numeric(18, 2) NOT NULL,
	"emergency_target_months" integer DEFAULT 6 NOT NULL,
	"emi_ceiling_pct" numeric(5, 2) DEFAULT '30.00' NOT NULL,
	"credit_utilization_alert_pct" numeric(5, 2) DEFAULT '30.00' NOT NULL,
	"auto_sweep_min_threshold" numeric(18, 2),
	"pe_low_band" numeric(6, 2),
	"pe_high_band" numeric(6, 2),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "buckets" ADD CONSTRAINT "buckets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_profiles" ADD CONSTRAINT "strategy_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "buckets_user_type_idx" ON "buckets" USING btree ("user_id","bucket_type");