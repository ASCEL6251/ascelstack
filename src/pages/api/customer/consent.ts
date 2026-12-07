import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getAuthenticatedUser } from '../../../lib/auth';
import { clientIp, fail, json, readJson, sameOrigin } from '../../../lib/server/http';
import { CONSENT_VERSION, hasCurrentConsent, recordConsent } from '../../../lib/consent';

export const prerender = false;

export const GET: APIRoute = async (context) => {
  const auth = await getAuthenticatedUser(context);
  if (!auth) return fail(401, 'Unauthorized');
  return json({ version: CONSENT_VERSION, accepted: await hasCurrentConsent(auth.user.id) });
};

/** POST { accept: true, version, method } — the client ticked both boxes (at sign-up or in the dashboard). */
export const POST: APIRoute = async (context) => {
  if (!sameOrigin(context.request)) return fail(403, 'Forbidden');
  const auth = await getAuthenticatedUser(context);
  if (!auth) return fail(401, 'Unauthorized');
  const parsed = z.strictObject({ accept: z.literal(true), version: z.string().max(20), method: z.enum(['sign_up', 'dashboard']) })
    .safeParse(await readJson(context.request));
  if (!parsed.success) return fail(400, 'Please tick both boxes to continue.');
  if (parsed.data.version !== CONSENT_VERSION) return fail(409, 'Our terms were just updated. Reload the page to read the latest version.');
  try {
    await recordConsent(auth.user.id, { method: parsed.data.method, ip: clientIp(context.request), userAgent: context.request.headers.get('user-agent') });
    return json({ ok: true, version: CONSENT_VERSION });
  } catch {
    return fail(500, 'We could not save that. Please try again.');
  }
};
