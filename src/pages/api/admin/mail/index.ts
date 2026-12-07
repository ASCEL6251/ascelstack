import type { APIRoute } from 'astro';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db, mailMessages } from '../../../../db';
import { fail, json, readJson } from '../../../../lib/server/http';
import { mailActor } from '../../../../lib/server/mail-auth';
import { canSend, mailboxes, notReady, setupNeeded } from '../../../../lib/server/mail';

export const prerender = false;

const FOLDERS = ['inbox', 'sent', 'archive', 'trash', 'spam'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 30;


/** List one folder: ?folder=inbox&q=&page=1 */
export const GET: APIRoute = async (context) => {
  const actor = await mailActor(context);
  if (!actor) return fail(401, 'Unauthorized');
  const url = new URL(context.request.url);
  const folder = (FOLDERS as readonly string[]).includes(url.searchParams.get('folder') ?? '') ? url.searchParams.get('folder')! : 'inbox';
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const page = Math.max(1, Math.min(500, Number(url.searchParams.get('page')) || 1));
  const boxes = mailboxes();

  try {
    const where = [eq(mailMessages.folder, folder), inArray(mailMessages.mailbox, boxes)];
    if (url.searchParams.get('unread') === '1') where.push(eq(mailMessages.isRead, false));
    if (url.searchParams.get('starred') === '1') where.push(eq(mailMessages.isStarred, true));
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(or(ilike(mailMessages.subject, like), ilike(mailMessages.fromAddress, like), ilike(mailMessages.fromName, like), ilike(mailMessages.snippet, like), sql`${mailMessages.toAddresses}::text ilike ${like}`)!);
    }
    const rows = await db.select({
      id: mailMessages.id, mailbox: mailMessages.mailbox, folder: mailMessages.folder, direction: mailMessages.direction,
      threadId: mailMessages.threadId, fromAddress: mailMessages.fromAddress, fromName: mailMessages.fromName,
      toAddresses: mailMessages.toAddresses, subject: mailMessages.subject, snippet: mailMessages.snippet,
      hasAttachments: mailMessages.hasAttachments, isRead: mailMessages.isRead, isStarred: mailMessages.isStarred,
      status: mailMessages.status, receivedAt: mailMessages.receivedAt,
    }).from(mailMessages).where(and(...where)).orderBy(desc(mailMessages.receivedAt)).limit(PAGE + 1).offset((page - 1) * PAGE);

    const countRows = await db.select({ folder: mailMessages.folder, total: sql<number>`count(*)::int`, unread: sql<number>`count(*) filter (where not ${mailMessages.isRead})::int` })
      .from(mailMessages).where(inArray(mailMessages.mailbox, boxes)).groupBy(mailMessages.folder);
    const counts = Object.fromEntries(FOLDERS.map((f) => {
      const c = countRows.find((r) => r.folder === f);
      return [f, { total: Number(c?.total ?? 0), unread: Number(c?.unread ?? 0) }];
    }));
    const [latest] = await db.select({ v: sql<string>`max(${mailMessages.updatedAt})::text || ':' || count(*)::text` }).from(mailMessages).where(inArray(mailMessages.mailbox, boxes));

    return json({
      folder, page, hasMore: rows.length > PAGE, messages: rows.slice(0, PAGE), counts,
      version: latest?.v ?? '', mailboxes: boxes, canSend: canSend(),
    });
  } catch (e) {
    if (notReady(e)) return setupNeeded();
    console.error('mail list failed', e);
    return fail(500, 'Could not load the mailbox.');
  }
};

/** Update messages: { ids: string[], folder?, isRead?, isStarred? } */
export const PATCH: APIRoute = async (context) => {
  const actor = await mailActor(context, true);
  if (!actor) return fail(401, 'Unauthorized');
  const body = (await readJson(context.request)) as Record<string, unknown> | undefined;
  const ids = Array.isArray(body?.ids) ? (body!.ids as unknown[]).filter((v): v is string => typeof v === 'string' && UUID.test(v)).slice(0, 200) : [];
  if (!ids.length) return fail(400, 'Pick at least one message.');
  const set: Partial<typeof mailMessages.$inferInsert> = { updatedAt: new Date() };
  if (typeof body!.folder === 'string') {
    if (!(FOLDERS as readonly string[]).includes(body!.folder)) return fail(400, 'Unknown folder.');
    set.folder = body!.folder;
  }
  if (typeof body!.isRead === 'boolean') set.isRead = body!.isRead;
  if (typeof body!.isStarred === 'boolean') set.isStarred = body!.isStarred;
  if (Object.keys(set).length === 1) return fail(400, 'Nothing to change.');
  try {
    const where = and(inArray(mailMessages.id, ids), inArray(mailMessages.mailbox, mailboxes()));
    // Sent mail stays in Sent unless it is being deleted or restored from Trash.
    const updated = await db.update(mailMessages).set(set).where(where).returning({ id: mailMessages.id });
    if (set.folder === 'inbox') {
      await db.update(mailMessages).set({ folder: 'sent' }).where(and(where, eq(mailMessages.direction, 'out')));
    }
    return json({ ok: true, updated: updated.length });
  } catch (e) {
    if (notReady(e)) return setupNeeded();
    return fail(500, 'Could not update the messages.');
  }
};

/** Permanently delete messages that are already in Trash or Spam: { ids } */
export const DELETE: APIRoute = async (context) => {
  const actor = await mailActor(context, true);
  if (!actor) return fail(401, 'Unauthorized');
  const body = (await readJson(context.request)) as Record<string, unknown> | undefined;
  const ids = Array.isArray(body?.ids) ? (body!.ids as unknown[]).filter((v): v is string => typeof v === 'string' && UUID.test(v)).slice(0, 200) : [];
  if (!ids.length) return fail(400, 'Pick at least one message.');
  try {
    const gone = await db.delete(mailMessages)
      .where(and(inArray(mailMessages.id, ids), inArray(mailMessages.folder, ['trash', 'spam']), inArray(mailMessages.mailbox, mailboxes())))
      .returning({ id: mailMessages.id });
    return json({ ok: true, deleted: gone.length, skipped: ids.length - gone.length });
  } catch (e) {
    if (notReady(e)) return setupNeeded();
    return fail(500, 'Could not delete the messages.');
  }
};
