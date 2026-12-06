import { AsyncLocalStorage } from 'node:async_hooks';
import postgres from 'postgres';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema';
import { env as workerEnv } from 'cloudflare:workers';

/**
 * Database access for the website. The site connects to the shared AscelStack database as the restricted
 * `ascel_web` role through Cloudflare Hyperdrive. On Cloudflare Workers a connection cannot be shared between
 * requests, so the middleware opens one client per request (`withDatabase`) and closes it when the response is done.
 */
type Database = PostgresJsDatabase<typeof schema>;
type Scope = { db: Database; client: postgres.Sql };

const storage = new AsyncLocalStorage<Scope>();

/** Connection settings: Hyperdrive in production (pooled, TLS handled by Cloudflare); a direct URL for local tools. */
function connection(): { url: string; viaHyperdrive: boolean } {
  const hyperdrive = (workerEnv as any)?.HYPERDRIVE?.connectionString as string | undefined;
  if (hyperdrive) return { url: hyperdrive, viaHyperdrive: true };
  // WEB_DATABASE_URL: the website's restricted login on the shared database (local development and scripts).
  // Read at runtime only. Never via import.meta.env: the build would copy the value into the bundle.
  const env = (typeof process !== 'undefined' && process.env) || {};
  const url = (workerEnv as any)?.WEB_DATABASE_URL || env.WEB_DATABASE_URL;
  if (!url) throw new Error('Database is not configured.');
  return { url, viaHyperdrive: false };
}

function open(): Scope {
  const { url, viaHyperdrive } = connection();
  const client = postgres(url, {
    prepare: false, // safe with both Hyperdrive and the transaction pooler
    max: viaHyperdrive ? 5 : 3,
    idle_timeout: 10,
    connect_timeout: 10,
    ssl: viaHyperdrive ? false : 'require', // Hyperdrive's local hop is inside Cloudflare; it encrypts to the database itself
    fetch_types: false,
  });
  return { client, db: drizzle(client, { schema }) };
}

/**
 * Runs a request handler with its own lazily opened database client. The client is closed after the response body
 * has been fully sent (Astro streams pages, so components may still query while the body is being written).
 */
export async function withDatabase(handle: () => Promise<Response>, waitUntil?: (promise: Promise<unknown>) => void): Promise<Response> {
  if (storage.getStore()) return handle();
  let scope: Scope | undefined;
  const lazy = new Proxy({} as Scope, {
    get(_target, prop) {
      scope ??= open();
      return scope[prop as keyof Scope];
    },
  });
  const close = () => {
    if (!scope) return Promise.resolve();
    const closing = scope.client.end({ timeout: 5 }).catch(() => undefined);
    waitUntil?.(closing);
    return closing;
  };
  let response: Response;
  try {
    response = await storage.run(lazy, handle);
  } catch (error) {
    await close();
    throw error;
  }
  if (!response.body) {
    await close();
    return response;
  }
  const body = response.body.pipeThrough(new TransformStream({ flush: () => { void close(); } }));
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

// Outside a request (build scripts, local tools) a single shared client is fine.
let shared: Scope | null = null;

export const getDb = (): Database => {
  const scope = storage.getStore();
  if (scope) return scope.db;
  shared ??= open();
  return shared.db;
};

export const db = new Proxy({} as Database, {
  get(_target, prop) {
    const target = getDb() as any;
    const value = target[prop];
    return typeof value === 'function' ? value.bind(target) : value;
  },
});

export * from './schema';
