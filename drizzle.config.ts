import { defineConfig } from 'drizzle-kit';

// The schema is applied to the shared AscelStack database through the migrations in the ascelstack-api repository
// (supabase/migrations). WEB_DATABASE_URL must come from the environment; never commit a connection string.
export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['web'],
  dbCredentials: { url: process.env.WEB_DATABASE_URL ?? '' },
});
