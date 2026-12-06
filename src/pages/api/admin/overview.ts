import type { APIRoute } from 'astro';
import { getAdminSession } from '../../../lib/admin-auth';
import { loadOverview } from '../../../lib/server/overview';
import { fail, json } from '../../../lib/server/http';

export const prerender = false;

/** Live data for the admin overview. Administrators only; read-only. */
export const GET: APIRoute = async (context) => {
  const session = await getAdminSession(context);
  if (!session) return fail(401, 'unauthorized');
  try {
    return json(await loadOverview());
  } catch {
    console.error('Admin overview failed to load');
    return fail(503, 'unavailable');
  }
};
