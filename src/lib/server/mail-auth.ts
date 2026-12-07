import type { APIContext } from 'astro';
import { env as workerEnv } from 'cloudflare:workers';
import { getAdminSession } from '../admin-auth';
import { sameOrigin } from './http';

export type MailActor = { email: string; via: 'admin' | 'desktop' };

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Who may use the mailbox routes:
 *  - a signed-in website administrator (browser; writes must come from this site), or
 *  - the AscelStack One desktop API, server to server, with the MAIL_API_TOKEN secret. That API has already checked
 *    the member's own permission and passes their email in X-Ascel-Actor for the record.
 */
export async function mailActor(context: APIContext, write = false): Promise<MailActor | null> {
  const auth = context.request.headers.get('authorization') ?? '';
  const token = String((workerEnv as any)?.MAIL_API_TOKEN ?? '');
  if (auth.startsWith('Bearer ') && token.length >= 32) {
    if (!safeEqual(auth.slice(7).trim(), token)) return null;
    const actor = (context.request.headers.get('x-ascel-actor') ?? '').trim().toLowerCase().slice(0, 254);
    return { email: actor || 'desktop', via: 'desktop' };
  }
  if (write && !sameOrigin(context.request)) return null;
  const session = await getAdminSession(context);
  return session ? { email: session.email, via: 'admin' } : null;
}
