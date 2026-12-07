import type { APIRoute } from 'astro';
import { fail, json } from '../../../../lib/server/http';
import { mailActor } from '../../../../lib/server/mail-auth';
import { mailUsage, mailLimits, notReady } from '../../../../lib/server/mail';

export const prerender = false;

/** Emails sent today and this month against the Resend plan limits, for the inbox widget. */
export const GET: APIRoute = async (context) => {
  const actor = await mailActor(context);
  if (!actor) return fail(401, 'Unauthorized');
  try {
    return json(await mailUsage());
  } catch (e) {
    if (notReady(e)) return json({ limits: mailLimits(), today: 0, month: 0, source: 'sent-folder', setup: true });
    return fail(500, 'Could not check mail usage.');
  }
};
