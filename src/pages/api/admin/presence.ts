import type { APIRoute } from 'astro';
import { env as workerEnv } from 'cloudflare:workers';
import { getAdminSession } from '../../../lib/admin-auth';

export const prerender = false;

/**
 * Who is working in the admin right now.
 *
 * Each open admin tab sends a heartbeat (POST) about every 45 seconds while it is visible. The heartbeat stores a
 * short-lived key in the Worker's KV namespace that expires on its own after two minutes, so a closed tab or a
 * lost connection drops out without any cleanup. Nothing is written to the database. Only administrators can
 * send heartbeats or read the list, and the list only ever holds administrator names, emails and the page open.
 */

const PREFIX = 'admin-presence:';
const TTL_SECONDS = 120;
const ACTIVE_MS = 100_000;

interface Presence {
  email: string;
  name: string;
  avatar: string;
  page: string;
  at: number;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });

function kv(): KVNamespace | null {
  const ns = (workerEnv as any)?.SESSION;
  return ns && typeof ns.list === 'function' ? (ns as KVNamespace) : null;
}

async function activeList(store: KVNamespace | null, self: Presence): Promise<Presence[]> {
  const now = Date.now();
  const people = new Map<string, Presence>();
  if (store) {
    try {
      const { keys } = await store.list<Presence>({ prefix: PREFIX, limit: 100 });
      for (const k of keys) {
        const p = k.metadata;
        if (p && typeof p.email === 'string' && now - Number(p.at) < ACTIVE_MS) people.set(p.email, p);
      }
    } catch {
      console.warn('Presence list unavailable');
    }
  }
  people.set(self.email, self);
  return [...people.values()].sort((a, b) => (a.email === self.email ? -1 : b.email === self.email ? 1 : a.name.localeCompare(b.name)));
}

function sameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  return !origin || origin === url.origin;
}

function cleanPage(value: unknown): string {
  const page = typeof value === 'string' ? value.trim().slice(0, 40) : '';
  return /^[\w &,.'/-]*$/.test(page) ? page : '';
}

function me(session: { email: string; name: string; avatarUrl?: string }, page: string): Presence {
  const avatar = session.avatarUrl && /^https:\/\//.test(session.avatarUrl) && session.avatarUrl.length < 600 ? session.avatarUrl : '';
  return { email: session.email, name: (session.name || session.email).slice(0, 80), avatar, page, at: Date.now() };
}

export const GET: APIRoute = async (context) => {
  const session = await getAdminSession(context);
  if (!session) return json({ error: 'Unauthorized' }, 401);
  return json({ active: await activeList(kv(), me(session, '')), me: session.email });
};

export const POST: APIRoute = async (context) => {
  if (!sameOrigin(context.request, context.url)) return json({ error: 'Forbidden' }, 403);
  const session = await getAdminSession(context);
  if (!session) return json({ error: 'Unauthorized' }, 401);

  let body: any = {};
  try {
    body = await context.request.json();
  } catch {}
  const store = kv();
  const key = PREFIX + session.email;
  const self = me(session, cleanPage(body?.page));

  if (body?.leave === true) {
    if (store) await store.delete(key).catch(() => {});
    return json({ ok: true });
  }

  if (store) {
    try {
      await store.put(key, '1', { expirationTtl: TTL_SECONDS, metadata: self });
    } catch {
      console.warn('Presence heartbeat not stored');
    }
  }
  return json({ active: await activeList(store, self), me: session.email });
};
