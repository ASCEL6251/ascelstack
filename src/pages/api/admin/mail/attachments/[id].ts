import type { APIRoute } from 'astro';
import { and, eq, inArray } from 'drizzle-orm';
import { db, mailAttachments, mailMessages } from '../../../../../db';
import { fail } from '../../../../../lib/server/http';
import { mailActor } from '../../../../../lib/server/mail-auth';
import { mailboxes, notReady, setupNeeded } from '../../../../../lib/server/mail';

export const prerender = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Downloads an attachment. Always as a download, never rendered by the browser on this site. */
export const GET: APIRoute = async (context) => {
  const actor = await mailActor(context);
  if (!actor) return fail(401, 'Unauthorized');
  const id = context.params.id ?? '';
  if (!UUID.test(id)) return fail(400, 'Invalid attachment');
  try {
    const [f] = await db.select({ filename: mailAttachments.filename, data: mailAttachments.data })
      .from(mailAttachments).innerJoin(mailMessages, eq(mailMessages.id, mailAttachments.messageId))
      .where(and(eq(mailAttachments.id, id), inArray(mailMessages.mailbox, mailboxes()))).limit(1);
    if (!f) return fail(404, 'Attachment not found');
    const ascii = f.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return new Response(f.data, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } catch (e) {
    if (notReady(e)) return setupNeeded();
    return fail(500, 'Could not download the attachment.');
  }
};
