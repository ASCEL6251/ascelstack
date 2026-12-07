import type { APIRoute } from 'astro';
import { fail, json } from '../../../../lib/server/http';
import { mailActor } from '../../../../lib/server/mail-auth';
import { notReady, unreadCount } from '../../../../lib/server/mail';

export const prerender = false;

/** Unread messages in the team inbox, for the menu badge. */
export const GET: APIRoute = async (context) => {
  const actor = await mailActor(context);
  if (!actor) return fail(401, 'Unauthorized');
  try {
    return json({ unread: await unreadCount() });
  } catch (e) {
    if (notReady(e)) return json({ unread: 0, setup: true });
    return fail(500, 'Could not check mail.');
  }
};
