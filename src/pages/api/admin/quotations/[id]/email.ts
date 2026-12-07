import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { db, quotations, quotationHistory, users } from '../../../../../db';
import { fail, json, readJson } from '../../../../../lib/server/http';
import { mailActor } from '../../../../../lib/server/mail-auth';
import { isAddress, mailboxes, MailError, notReady, sendMail, setupNeeded, canSend } from '../../../../../lib/server/mail';
import { draftForQuotation } from '../../../../../lib/server/client-mail';
import { logAdminAction } from '../../../../../lib/admin-auth';

export const prerender = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function load(id: string) {
  const [q] = await db.select().from(quotations).where(eq(quotations.id, id)).limit(1);
  if (!q) return null;
  const [customer] = await db.select({ email: users.email, fullName: users.fullName }).from(users).where(eq(users.id, q.userId)).limit(1);
  return { q, draft: draftForQuotation(q, customer ?? { email: '', fullName: null }) };
}

/** The status update email to send now, written from the request's saved status. Nothing is sent. */
export const GET: APIRoute = async (context) => {
  const actor = await mailActor(context, false);
  if (!actor) return fail(401, 'Unauthorized');
  const id = context.params.id ?? '';
  if (!UUID.test(id)) return fail(400, 'Invalid request.');
  const found = await load(id);
  if (!found) return fail(404, 'Request not found.');
  return json({ ...found.draft, from: mailboxes()[0], canSend: canSend() });
};

/** Sends { to, subject, text } from the support mailbox. */
export const POST: APIRoute = async (context) => {
  const actor = await mailActor(context, true);
  if (!actor) return fail(401, 'Unauthorized');
  const id = context.params.id ?? '';
  if (!UUID.test(id)) return fail(400, 'Invalid request.');
  const body = (await readJson(context.request)) as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object') return fail(400, 'Invalid request.');

  const to = String(body.to ?? '').trim().toLowerCase();
  if (!isAddress(to)) return fail(400, 'Enter a valid email address for the client.');
  const subject = String(body.subject ?? '').replace(/[\r\n\u0000-\u001f]+/g, ' ').trim().slice(0, 300);
  if (!subject) return fail(400, 'Add a subject.');
  const text = String(body.text ?? '').replace(/\r\n/g, '\n').slice(0, 20_000);
  if (!text.trim()) return fail(400, 'Write a message.');

  try {
    const found = await load(id);
    if (!found) return fail(404, 'Request not found.');
    const { q } = found;
    const result = await sendMail({ mailbox: mailboxes()[0], to: [to], subject, text, sentBy: actor.email });
    if (result.status === 'sent') {
      await db.insert(quotationHistory).values({
        quotationId: q.id, userId: q.userId, adminEmail: actor.email, fieldChanged: 'email',
        previousValue: null, newValue: subject.slice(0, 200),
        description: `Emailed the client an update (${q.quotationStatus} · ${q.paymentStatus})`,
      });
    }
    await logAdminAction({
      adminEmail: actor.email, action: result.status === 'sent' ? 'mail_sent' : 'mail_failed', targetType: 'quotation', targetId: q.id,
      description: `${result.status === 'sent' ? 'Emailed' : 'Failed to email'} ${q.quotationNumber} update to the client`,
      details: { subject: subject.slice(0, 120), quotationStatus: q.quotationStatus, paymentStatus: q.paymentStatus },
    });
    if (result.status === 'failed') return json({ error: result.error || 'The email could not be sent.', id: result.id }, 502);
    return json({ ok: true, id: result.id });
  } catch (e) {
    if (e instanceof MailError) return fail(e.status, e.message);
    if (notReady(e)) return setupNeeded();
    console.error('[quotation email]', e instanceof Error ? e.message : e);
    return fail(500, 'The email could not be sent.');
  }
};
