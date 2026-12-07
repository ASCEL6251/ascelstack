import type { APIRoute } from 'astro';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { db, mailAttachments, mailMessages } from '../../../../db';
import { fail, json } from '../../../../lib/server/http';
import { mailActor } from '../../../../lib/server/mail-auth';
import { mailboxes, notReady, setupNeeded } from '../../../../lib/server/mail';

export const prerender = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INLINE_MAX = 2 * 1024 * 1024;

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The whole conversation a message belongs to, oldest first. Opening it marks incoming mail as read. */
export const GET: APIRoute = async (context) => {
  const actor = await mailActor(context);
  if (!actor) return fail(401, 'Unauthorized');
  const id = context.params.id ?? '';
  if (!UUID.test(id)) return fail(400, 'Invalid message');
  try {
    const boxes = mailboxes();
    const [m] = await db.select().from(mailMessages).where(and(eq(mailMessages.id, id), inArray(mailMessages.mailbox, boxes))).limit(1);
    if (!m) return fail(404, 'Message not found');

    const inTrash = m.folder === 'trash' || m.folder === 'spam';
    const thread = await db.select().from(mailMessages)
      .where(and(eq(mailMessages.threadId, m.threadId), eq(mailMessages.mailbox, m.mailbox), ...(inTrash ? [] : [ne(mailMessages.folder, 'trash'), ne(mailMessages.folder, 'spam')])))
      .orderBy(asc(mailMessages.receivedAt)).limit(100);
    const list = thread.some((t) => t.id === m.id) ? thread : [...thread, m];

    const files = await db.select({
      id: mailAttachments.id, messageId: mailAttachments.messageId, filename: mailAttachments.filename, contentType: mailAttachments.contentType,
      sizeBytes: mailAttachments.sizeBytes, contentId: mailAttachments.contentId, isInline: mailAttachments.isInline,
    }).from(mailAttachments).where(inArray(mailAttachments.messageId, list.map((t) => t.id)));

    // Inline images (cid:) are embedded as data: URLs so the sandboxed preview needs no network access to show them.
    const inline = files.filter((f) => f.contentId && f.sizeBytes <= INLINE_MAX && f.contentType.startsWith('image/'));
    const inlineData = new Map<string, string>();
    if (inline.length) {
      const rows = await db.select({ id: mailAttachments.id, data: mailAttachments.data, type: mailAttachments.contentType }).from(mailAttachments).where(inArray(mailAttachments.id, inline.map((f) => f.id)));
      for (const r of rows) inlineData.set(r.id, `data:${r.type};base64,${toBase64(r.data)}`);
    }

    const unread = list.filter((t) => !t.isRead && t.direction === 'in').map((t) => t.id);
    if (unread.length) await db.update(mailMessages).set({ isRead: true, updatedAt: new Date() }).where(inArray(mailMessages.id, unread));

    return json({
      id: m.id,
      subject: m.subject,
      mailbox: m.mailbox,
      folder: m.folder,
      messages: list.map((t) => {
        const own = files.filter((f) => f.messageId === t.id);
        let html = t.bodyHtml;
        if (html) {
          for (const f of own) {
            const data = inlineData.get(f.id);
            if (data && f.contentId) html = html.split(`cid:${f.contentId}`).join(data);
          }
        }
        return {
          id: t.id, folder: t.folder, direction: t.direction, fromAddress: t.fromAddress, fromName: t.fromName,
          toAddresses: t.toAddresses, ccAddresses: t.ccAddresses, replyTo: t.replyTo, subject: t.subject,
          bodyText: t.bodyText, bodyHtml: html, isStarred: t.isStarred, status: t.status, error: t.error, sentBy: t.sentBy,
          receivedAt: t.receivedAt, messageId: t.messageId,
          attachments: own.filter((f) => !(f.isInline && inlineData.has(f.id))).map(({ id, filename, contentType, sizeBytes }) => ({ id, filename, contentType, sizeBytes })),
        };
      }),
    });
  } catch (e) {
    if (notReady(e)) return setupNeeded();
    console.error('mail thread failed', e);
    return fail(500, 'Could not open the message.');
  }
};
