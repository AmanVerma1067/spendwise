import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Foundational schema root for Drizzle ORM.
 * Full Phase 1-2 tables (accounts, ledger_transactions, strategy_profiles,
 * buckets, ingestion_batches, merchant_master) are specified in
 * docs/database/schema-design.md and will be added in Phase 1 feature PRs.
 */
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  defaultCurrency: text('default_currency').notNull().default('INR'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
