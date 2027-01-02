// Local development against the real database: passes WEB_DATABASE_URL from the git-ignored .env to the
// local Hyperdrive emulation (session pooler). Nothing secret is printed.
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const line = readFileSync(`${root}.env`, 'utf8').split('\n').find((l) => l.startsWith('WEB_DATABASE_URL='));
const url = line?.slice('WEB_DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');
if (!url) { console.error('WEB_DATABASE_URL missing in .env'); process.exit(1); }
// One registry folder for both projects, so the admin panel finds the local review server.
const env = { ...process.env, CLOUDFLARE_DEV_REGISTRY_PATH: join(tmpdir(), 'ascelstack-dev-registry'), CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: url.replace(':6543/', ':5432/') };
const child = spawn('npx', ['astro', 'dev', ...process.argv.slice(2)], { cwd: root, env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
