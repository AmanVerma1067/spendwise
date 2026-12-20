import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/database/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      'postgresql://spendwise_user:change_me_local_only@localhost:5432/spendwise_db',
  },
  strict: true,
  verbose: true,
});
