// @ts-check
import { defineConfig } from 'astro/config';
import { loadEnv } from 'vite';
import clerk from '@clerk/astro';
import cloudflare from '@astrojs/cloudflare';
import sitemap from './integrations/sitemap.mjs';

// Production builds must not see secret settings: libraries that read import.meta.env would copy them into the
// bundle. Secrets belong in the Worker's encrypted settings (wrangler secret put), never in .env or the build shell.
if (process.argv.includes('build')) {
  const env = { ...loadEnv('production', process.cwd(), ''), ...process.env };
  const leaked = ['CLERK_SECRET_KEY', 'ADMIN_SESSION_SECRET', 'DATABASE_URL'].filter((k) => env[k]);
  if (leaked.length) throw new Error(`Refusing to build with secret settings present: ${leaked.join(', ')}. Remove them from .env / the shell.`);
}

export default defineConfig({
  site: 'https://ascelstack.com',
  output: 'static',
  adapter: cloudflare(),
  integrations: [clerk(), sitemap()],
});
