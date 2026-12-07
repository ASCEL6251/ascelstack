import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { db, agreements } from '../../../../db';
import { isClientVisible } from '../../../../lib/agreement-load';
import { fail, json } from '../../../../lib/server/http';

export const prerender = false;

/** Tiny, read-only check the open agreement page polls, so a change made by the team shows up without a reload. */
export const GET: APIRoute = async ({ params }) => {
  const token = params.token ?? '';
  if (!/^[A-Za-z0-9_-]{16,255}$/.test(token)) return fail(400, 'Invalid link');
  try {
    const [a] = await db.select({ status: agreements.status, updatedAt: agreements.updatedAt }).from(agreements).where(eq(agreements.secureToken, token)).limit(1);
    if (!a || !isClientVisible(a.status)) return fail(404, 'Not found');
    return json({ status: a.status, v: a.updatedAt.toISOString() });
  } catch {
    return fail(500, 'Unavailable');
  }
};
