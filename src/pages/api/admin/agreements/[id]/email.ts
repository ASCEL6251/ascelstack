import type { APIRoute } from 'astro';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db, agreements, agreementAuditLogs } from '../../../../../db';
import { fail, json, readJson } from '../../../../../lib/server/http';
import { mailActor } from '../../../../../lib/server/mail-auth';
import { isAddress, mailboxes, MailError, notReady, sendMail, setupNeeded, canSend } from '../../../../../lib/server/mail';
import { agreementFileName, draftForAgreement, renderAgreementPdf, toBase64 } from '../../../../../lib/server/client-mail';
import { paymentSummary } from '../../../../../lib/agreement-payments';
import { logAdminAction } from '../../../../../lib/admin-auth';

export const prerender = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function load(id: string) {
  const [a] = await db.select().from(agreements).where(eq(agreements.id, id)).limit(1);
  if (!a) return null;
  const executed = Boolean(a.clientSignedAt && a.providerSignedAt) || a.status === 'signed';
  const pay = executed ? await paymentSummary(a.id, Number(a.totalAmount) || 0).catch(() => null) : null;
  let endReason = '';
  if (a.status === 'cancelled' || a.status === 'expired') {
    const [log] = await db.select({ details: agreementAuditLogs.details }).from(agreementAuditLogs)
      .where(and(eq(agreementAuditLogs.agreementId, a.id), inArray(agreementAuditLogs.action, ['status_changed'])))
      .orderBy(desc(agreementAuditLogs.createdAt)).limit(1);
    const d = log?.details as { newStatus?: string; note?: string } | null;
    if (d?.newStatus === a.status && d.note) endReason = d.note;
  }
  return { a, executed, draft: draftForAgreement(a, { pay, endReason }) };
}

/** The email to send now, written from the agreement's current state. Nothing is sent. */
export const GET: APIRoute = async (context) => {
  const actor = await mailActor(context, false);
  if (!actor) return fail(401, 'Unauthorized');
  const id = context.params.id ?? '';
  if (!UUID.test(id)) return fail(400, 'Invalid agreement.');
  const found = await load(id);
  if (!found) return fail(404, 'Agreement not found.');
  return json({ ...found.draft, from: mailboxes()[0], canSend: canSend(), fileName: agreementFileName(found.a, found.executed) });
};

/** Sends { to, subject, text, attachPdf } from the support mailbox. A draft agreement is marked sent first. */
export const POST: APIRoute = async (context) => {
  const actor = await mailActor(context, true);
  if (!actor) return fail(401, 'Unauthorized');
  const id = context.params.id ?? '';
  if (!UUID.test(id)) return fail(400, 'Invalid agreement.');
  const body = (await readJson(context.request)) as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object') return fail(400, 'Invalid request.');

  const to = String(body.to ?? '').trim().toLowerCase();
  if (!isAddress(to)) return fail(400, 'Enter a valid email address for the client.');
  const subject = String(body.subject ?? '').replace(/[\r\n\u0000-\u001f]+/g, ' ').trim().slice(0, 300);
  if (!subject) return fail(400, 'Add a subject.');
  const text = String(body.text ?? '').replace(/\r\n/g, '\n').slice(0, 20_000);
  if (!text.trim()) return fail(400, 'Write a message.');
  const attachPdf = body.attachPdf === true;

  try {
    const found = await load(id);
    if (!found) return fail(404, 'Agreement not found.');
    let { a } = found;

    // A draft is not visible to the client yet: sending it by email is the same as "Send to client".
    if (['draft', 'pending_review'].includes(a.status)) {
      [a] = await db.update(agreements).set({ status: 'sent', sentAt: a.sentAt ?? new Date(), updatedAt: new Date() }).where(eq(agreements.id, a.id)).returning();
      await db.insert(agreementAuditLogs).values({
        agreementId: a.id, action: 'sent', performedBy: actor.email, role: 'admin',
        description: `Agreement status updated from "${found.a.status}" to "sent" (emailed to client)`,
        details: { previousStatus: found.a.status, newStatus: 'sent' }, ipAddress: context.clientAddress || null,
      });
    }

    const attachments = attachPdf
      ? [{ filename: agreementFileName(a, found.executed), type: 'application/pdf', contentBase64: toBase64(await renderAgreementPdf(a.secureToken)) }]
      : [];

    const result = await sendMail({ mailbox: mailboxes()[0], to: [to], subject, text, attachments, sentBy: actor.email });
    await db.insert(agreementAuditLogs).values({
      agreementId: a.id, action: result.status === 'sent' ? 'emailed' : 'email_failed', performedBy: actor.email, role: 'admin',
      description: `${result.status === 'sent' ? 'Emailed' : 'Failed to email'} the client at ${to}: "${subject.slice(0, 120)}"${attachPdf ? ' (PDF attached)' : ''}`,
      details: { to, subject: subject.slice(0, 200), attachPdf, mailId: result.id, error: result.error ?? null }, ipAddress: context.clientAddress || null,
    });
    await logAdminAction({
      adminEmail: actor.email, action: result.status === 'sent' ? 'mail_sent' : 'mail_failed', targetType: 'agreement', targetId: a.id,
      description: `${result.status === 'sent' ? 'Emailed' : 'Failed to email'} ${a.agreementNumber} to the client`,
      details: { subject: subject.slice(0, 120), attachPdf },
    });
    if (result.status === 'failed') return json({ error: result.error || 'The email could not be sent.', id: result.id }, 502);
    return json({ ok: true, id: result.id, status: a.status });
  } catch (e) {
    if (e instanceof MailError) return fail(e.status, e.message);
    if (notReady(e)) return setupNeeded();
    console.error('[agreement email]', e instanceof Error ? e.message : e);
    return fail(500, 'The email could not be sent.');
  }
};
