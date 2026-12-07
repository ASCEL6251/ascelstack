import type { APIRoute } from 'astro';
import { and, eq } from 'drizzle-orm';
import { db, agreements, agreementAuditLogs, quotations } from '../../../../../db';
import { getAdminSession } from '../../../../../lib/admin-auth';
import { clientIp, fail, json, readJson, sameOrigin } from '../../../../../lib/server/http';
import { PAYMENT_METHODS, paymentSummary, quotationPaymentStatus } from '../../../../../lib/agreement-payments';

export const prerender = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');

async function load(id: string) {
  const [a] = await db.select().from(agreements).where(eq(agreements.id, id)).limit(1);
  return a ?? null;
}

/** Keeps the agreement (and its quotation, if linked) in step with the ledger, so both portals refresh. */
async function afterChange(a: NonNullable<Awaited<ReturnType<typeof load>>>) {
  const summary = await paymentSummary(a.id, Number(a.totalAmount) || 0);
  await db.update(agreements).set({ updatedAt: new Date() }).where(eq(agreements.id, a.id));
  if (a.quotationId) {
    await db.update(quotations).set({ paymentStatus: quotationPaymentStatus(summary), updatedAt: new Date() }).where(eq(quotations.id, a.quotationId));
  }
  return summary;
}

export const GET: APIRoute = async (context) => {
  const session = await getAdminSession(context);
  if (!session) return fail(401, 'Unauthorized');
  const id = context.params.id ?? '';
  if (!UUID.test(id)) return fail(400, 'Invalid agreement');
  const a = await load(id);
  if (!a) return fail(404, 'Agreement not found');
  return json({ summary: await paymentSummary(a.id, Number(a.totalAmount) || 0) });
};

/**
 * Record a payment: { amount, method, paidOn, reference?, note? }
 * Void a payment entered by mistake: { voidId, reason }
 */
export const POST: APIRoute = async (context) => {
  if (!sameOrigin(context.request)) return fail(403, 'Forbidden');
  const session = await getAdminSession(context);
  if (!session) return fail(401, 'Unauthorized');
  const id = context.params.id ?? '';
  if (!UUID.test(id)) return fail(400, 'Invalid agreement');

  try {
    const a = await load(id);
    if (!a) return fail(404, 'Agreement not found');
    const fullySigned = Boolean(a.clientSignedAt && a.providerSignedAt) || a.status === 'signed';
    if (!fullySigned) return fail(409, 'Payments can be recorded once both parties have signed.');

    const body = (await readJson(context.request)) as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') return fail(400, 'Invalid request');

    if (body.voidId !== undefined) {
      const voidId = clean(body.voidId, 36);
      const reason = clean(body.reason, 300);
      if (!UUID.test(voidId)) return fail(400, 'Invalid payment');
      if (!reason) return fail(400, 'Add a reason for removing this payment.');
      const [entry] = await db.select().from(agreementAuditLogs)
        .where(and(eq(agreementAuditLogs.id, voidId), eq(agreementAuditLogs.agreementId, id), eq(agreementAuditLogs.action, 'payment_recorded'))).limit(1);
      if (!entry) return fail(404, 'Payment not found');
      const amount = Number((entry.details as any)?.amount) || 0;
      await db.insert(agreementAuditLogs).values({
        agreementId: id, action: 'payment_voided', performedBy: session.email, role: 'admin',
        description: `Payment of ${a.currency} ${amount.toLocaleString('en-IN')} removed: ${reason}`,
        details: { paymentId: voidId, amount, reason }, ipAddress: clientIp(context.request),
      });
      return json({ success: true, summary: await afterChange(a) });
    }

    const amount = Math.round(Number(body.amount) * 100) / 100;
    const method = clean(body.method, 40);
    const paidOn = clean(body.paidOn, 10);
    const reference = clean(body.reference, 120);
    const note = clean(body.note, 500);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e10) return fail(400, 'Enter an amount greater than zero.');
    if (!PAYMENT_METHODS.includes(method)) return fail(400, 'Choose how the payment was made.');
    if (!DATE.test(paidOn) || Number.isNaN(Date.parse(paidOn)) || Date.parse(paidOn) > Date.now() + 86_400_000) return fail(400, 'Enter the date the payment was received.');

    const before = await paymentSummary(id, Number(a.totalAmount) || 0);
    if (amount > before.outstanding + 0.005 && before.total > 0) {
      return fail(400, `That is more than the outstanding ${a.currency} ${before.outstanding.toLocaleString('en-IN')}.`);
    }

    await db.insert(agreementAuditLogs).values({
      agreementId: id, action: 'payment_recorded', performedBy: session.email, role: 'admin',
      description: `Payment of ${a.currency} ${amount.toLocaleString('en-IN')} received by ${method}${reference ? ` (ref ${reference})` : ''}`,
      details: { amount, method, paidOn, reference, note, currency: a.currency }, ipAddress: clientIp(context.request),
    });
    return json({ success: true, summary: await afterChange(a) });
  } catch (err) {
    console.error('[admin/agreements/payments] failed');
    return fail(500, 'Could not save the payment. Try again.');
  }
};
