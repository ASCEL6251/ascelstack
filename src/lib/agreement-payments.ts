import { and, inArray, asc } from 'drizzle-orm';
import { db, agreementAuditLogs } from '../db';

/**
 * Payments against a signed agreement are kept as an append-only ledger in the agreement's
 * history table: `payment_recorded` adds an entry, `payment_voided` cancels one (by id).
 */
export type AgreementPayment = {
  id: string;
  amount: number;
  method: string;
  reference: string;
  paidOn: string;
  note: string;
  recordedBy: string;
  recordedAt: string;
};
export type PaymentSummary = {
  payments: AgreementPayment[];
  received: number;
  total: number;
  outstanding: number;
  state: 'unpaid' | 'partial' | 'paid';
};

export const PAYMENT_METHODS = ['Bank transfer', 'UPI', 'Card', 'Cash', 'Cheque', 'Other'];

function summarise(rows: { id: string; action: string; details: unknown; performedBy: string; createdAt: Date }[], total: number): PaymentSummary {
  const voided = new Set(rows.filter((r) => r.action === 'payment_voided').map((r) => String((r.details as any)?.paymentId ?? '')));
  const payments = rows
    .filter((r) => r.action === 'payment_recorded' && !voided.has(r.id))
    .map((r) => {
      const d = (r.details ?? {}) as Record<string, any>;
      return {
        id: r.id,
        amount: Number(d.amount) || 0,
        method: String(d.method ?? ''),
        reference: String(d.reference ?? ''),
        paidOn: String(d.paidOn ?? r.createdAt.toISOString().slice(0, 10)),
        note: String(d.note ?? ''),
        recordedBy: r.performedBy,
        recordedAt: r.createdAt.toISOString(),
      };
    });
  const received = Math.round(payments.reduce((a, p) => a + p.amount, 0) * 100) / 100;
  const outstanding = Math.max(0, Math.round((total - received) * 100) / 100);
  const state = received <= 0 ? 'unpaid' : outstanding <= 0 ? 'paid' : 'partial';
  return { payments, received, total, outstanding, state };
}

/** Payment summaries for several agreements at once. `totals` maps agreement id → agreement value. */
export async function paymentSummaries(totals: Record<string, number>): Promise<Record<string, PaymentSummary>> {
  const ids = Object.keys(totals);
  const out: Record<string, PaymentSummary> = {};
  if (!ids.length) return out;
  const rows = await db
    .select({ id: agreementAuditLogs.id, agreementId: agreementAuditLogs.agreementId, action: agreementAuditLogs.action, details: agreementAuditLogs.details, performedBy: agreementAuditLogs.performedBy, createdAt: agreementAuditLogs.createdAt })
    .from(agreementAuditLogs)
    .where(and(inArray(agreementAuditLogs.agreementId, ids), inArray(agreementAuditLogs.action, ['payment_recorded', 'payment_voided'])))
    .orderBy(asc(agreementAuditLogs.createdAt));
  for (const id of ids) out[id] = summarise(rows.filter((r) => r.agreementId === id), totals[id]);
  return out;
}

export async function paymentSummary(agreementId: string, total: number): Promise<PaymentSummary> {
  return (await paymentSummaries({ [agreementId]: total }))[agreementId];
}

/** The quotation payment status that matches a summary, for agreements linked to a quotation. */
export const quotationPaymentStatus = (s: PaymentSummary) =>
  s.state === 'paid' ? 'Payment Completed' : s.state === 'partial' ? 'Partially Paid' : 'Payment Pending';
