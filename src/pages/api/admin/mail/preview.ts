import type { APIRoute } from 'astro';
import { fail, json, readJson } from '../../../../lib/server/http';
import { mailActor } from '../../../../lib/server/mail-auth';
import { brandedHtml } from '../../../../lib/server/mail-layout';

export const prerender = false;

/** Shows how { subject, text } will look when sent, in the branded layout. Sends nothing. */
export const POST: APIRoute = async (context) => {
  const actor = await mailActor(context, true);
  if (!actor) return fail(401, 'Unauthorized');
  const body = (await readJson(context.request, 200_000)) as Record<string, unknown> | undefined;
  const text = String(body?.text ?? '').slice(0, 100_000);
  const subject = String(body?.subject ?? '').slice(0, 300);
  const html = brandedHtml(text || ' ', subject);
  if ((context.request.headers.get('accept') ?? '').includes('application/json')) return json({ html });
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src https://ascelstack.com data:; style-src 'unsafe-inline'; sandbox",
    },
  });
};
