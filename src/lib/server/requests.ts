import { z } from 'zod';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { paymentSummaries } from '../agreement-payments';
import { db, businesses, quotations, serviceRequests, services, servicePricing, quotationHistory, agreements, activityLogs } from '../../db';
import { CLIENT_VISIBLE_STATUSES } from '../agreement-load';
import { dbRowToPricing, GST_RATE, quote, type BizSize } from '../pricing';
import type { AuthenticatedContext } from '../auth';
import { logActivity } from '../auth';

/** What a signed-in customer sends when they turn their cart into a quotation request. */
export const requestSchema = z.strictObject({
  size: z.enum(['small', 'mid']).default('small'),
  items: z.array(z.strictObject({
    id: z.string().regex(/^ASC-\d{4}$/),
    pkg: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
    qty: z.number().int().min(1).max(99),
  })).min(1).max(40),
  inquiry: z.strictObject({
    company: z.string().trim().max(160).optional(),
    phone: z.string().trim().max(32).regex(/^[0-9+()\-\s]*$/).optional(),
    city: z.string().trim().max(80).optional(),
    timeline: z.enum(['asap', '1-month', '1-3-months', 'flexible']).optional(),
    budget: z.string().trim().max(60).optional(),
    contact: z.enum(['email', 'phone', 'whatsapp']).optional(),
    message: z.string().trim().max(3000).optional(),
  }).default({}),
});
export type RequestInput = z.infer<typeof requestSchema>;

const TIMELINE: Record<string, string> = { asap: 'As soon as possible', '1-month': 'Within a month', '1-3-months': 'In 1–3 months', flexible: 'Flexible' };

async function nextQuotationNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const [row] = await db.select({
    n: sql<number>`coalesce(max(nullif(substring(${quotations.quotationNumber} from '(\\d+)$'), '')::int), 0)`,
  }).from(quotations).where(sql`${quotations.quotationNumber} like ${`QUO-${year}-%`}`);
  return `QUO-${year}-${String((row?.n ?? 0) + 1).padStart(4, '0')}`;
}

/**
 * Creates one quotation (with priced lines) and a service request per line. Prices come from the database, never
 * from the browser. The database then mirrors the quotation into the workspace CRM as a new lead.
 */
export async function createQuotationRequest(auth: AuthenticatedContext, input: RequestInput) {
  const codes = [...new Set(input.items.map((i) => i.id))];
  const catalogue = await db.select().from(services).where(inArray(services.code, codes));
  const prices = await db.select().from(servicePricing).where(inArray(servicePricing.serviceCode, codes));
  const byCode = new Map(catalogue.map((s) => [s.code, s]));
  const priceByCode = new Map(prices.map((p) => [p.serviceCode, dbRowToPricing(p)]));

  const lines = input.items.flatMap((item) => {
    const service = byCode.get(item.id);
    const pricing = priceByCode.get(item.id);
    if (!service || !pricing || pricing.status !== 'open' || service.availabilityStatus !== 'live') return [];
    const q = quote(pricing, input.size as BizSize, item.pkg);
    return [{
      code: item.id, serviceId: service.id, name: service.name, pkg: item.pkg ?? null, label: q.label, qty: item.qty,
      unitPrice: q.price, recurrence: q.recurrence, total: q.price === null ? null : q.price * item.qty, starting: q.isStarting,
    }];
  });
  if (!lines.length) return { error: 'none_available' as const };

  const subtotal = lines.reduce((n, l) => n + (l.total ?? 0), 0);
  const tax = Math.round(subtotal * GST_RATE);
  const inq = input.inquiry;

  // Business profile: reuse the latest one, filling in details the customer just gave us.
  let business = auth.business;
  if (!business) {
    [business] = await db.insert(businesses).values({
      ownerUserId: auth.user.id, businessName: inq.company || `${auth.user.fullName || 'My'} business`,
      email: auth.user.email, phone: inq.phone || null, city: inq.city || null,
    }).returning();
  } else if ((inq.company && inq.company !== business.businessName) || (inq.phone && !business.phone) || (inq.city && !business.city)) {
    [business] = await db.update(businesses).set({
      businessName: inq.company || business.businessName, phone: business.phone || inq.phone || null,
      city: business.city || inq.city || null, updatedAt: new Date(),
    }).where(eq(businesses.id, business.id)).returning();
  }

  const title = lines.length === 1 ? lines[0].name : `${lines[0].name} + ${lines.length - 1} more service${lines.length > 2 ? 's' : ''}`;
  const requirements = [
    inq.message ? `Message: ${inq.message}` : null,
    inq.timeline ? `Timeline: ${TIMELINE[inq.timeline]}` : null,
    inq.budget ? `Budget: ${inq.budget}` : null,
    inq.contact ? `Preferred contact: ${inq.contact}` : null,
    inq.phone ? `Phone: ${inq.phone}` : null,
    `Business size: ${input.size === 'mid' ? 'Mid-size' : 'Small business'}`,
  ].filter(Boolean).join('\n');
  const description = lines.map((l) => `• ${l.name} — ${l.label}${l.qty > 1 ? ` × ${l.qty}` : ''}`).join('\n');

  let quotation: typeof quotations.$inferSelect | undefined;
  for (let attempt = 0; attempt < 4 && !quotation; attempt++) {
    try {
      [quotation] = await db.insert(quotations).values({
        quotationNumber: await nextQuotationNumber(),
        userId: auth.user.id,
        businessId: business!.id,
        projectTitle: title.slice(0, 255),
        projectDescription: description,
        requirements,
        quotationStatus: 'New Inquiry',
        paymentStatus: 'Not Required',
        currency: 'INR',
        initialEstimatedCost: subtotal.toFixed(2),
        finalQuotationAmount: '0',
        taxAmount: tax.toFixed(2),
        pricingBreakdown: lines.map((l) => ({ code: l.code, name: l.name, option: l.label, qty: l.qty, unitPrice: l.unitPrice, total: l.total, billing: l.recurrence, from: l.starting })),
      }).returning();
    } catch (err: any) {
      if (err?.code !== '23505') throw err; // unique number taken by a concurrent request: try the next one
    }
  }
  if (!quotation) throw new Error('Could not allocate a quotation number');

  await db.insert(serviceRequests).values(lines.map((l) => ({
    businessId: business!.id, userId: auth.user.id, serviceId: l.serviceId, quotationId: quotation!.id,
    requirements: `${l.label}${l.qty > 1 ? ` × ${l.qty}` : ''}`, status: 'pending',
  })));
  await db.insert(quotationHistory).values({
    quotationId: quotation.id, userId: auth.user.id, adminEmail: auth.user.email, fieldChanged: 'created',
    previousValue: null, newValue: 'New Inquiry', description: `Request submitted from the customer dashboard (${lines.length} service${lines.length > 1 ? 's' : ''})`,
  });
  await logActivity({
    userId: auth.user.id, businessId: business!.id, activityType: 'quotation_requested',
    description: `Requested a quotation for ${title}`, metadata: { quotationNumber: quotation.quotationNumber, services: lines.map((l) => l.code) },
  });

  return { quotation, lines, subtotal, tax, skipped: input.items.length - lines.length };
}

/** A customer's requests with their lines, newest first. Never includes internal notes. */
export async function listCustomerRequests(userId: string) {
  const rows = await db.select({
    id: quotations.id, number: quotations.quotationNumber, title: quotations.projectTitle, description: quotations.projectDescription,
    status: quotations.quotationStatus, paymentStatus: quotations.paymentStatus, progress: quotations.projectProgress,
    estimate: quotations.initialEstimatedCost, finalAmount: quotations.finalQuotationAmount, tax: quotations.taxAmount,
    currency: quotations.currency, lines: quotations.pricingBreakdown, notes: quotations.customerNotes,
    createdAt: quotations.createdAt, updatedAt: quotations.updatedAt,
  }).from(quotations).where(eq(quotations.userId, userId)).orderBy(desc(quotations.createdAt)).limit(100);
  return rows;
}

/** Lets a customer withdraw a request that the team has not started on yet. */
export async function cancelCustomerRequest(userId: string, id: string) {
  const [row] = await db.select().from(quotations).where(and(eq(quotations.id, id), eq(quotations.userId, userId))).limit(1);
  if (!row) return 'not_found';
  if (!['New Inquiry', 'Under Review', 'On Hold'].includes(row.quotationStatus)) return 'locked';
  await db.update(quotations).set({ quotationStatus: 'Cancelled', updatedAt: new Date() }).where(eq(quotations.id, id));
  await db.update(serviceRequests).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(serviceRequests.quotationId, id));
  await db.insert(quotationHistory).values({ quotationId: id, userId, adminEmail: 'customer', fieldChanged: 'quotation_status',
    previousValue: row.quotationStatus, newValue: 'Cancelled', description: 'Cancelled by the customer' });
  return 'ok';
}

/** Quotation states in which the customer is asked to approve or decline. */
export const AWAITING_CUSTOMER = ['Quotation Sent', 'Awaiting Customer Approval'];

/**
 * The customer's answer to a quotation the team has sent. Only their own quotation, only while it is waiting on them,
 * and only once a final amount exists. Records the decision in the history the admin panel shows.
 */
export async function respondToQuotation(auth: AuthenticatedContext, id: string, decision: 'approve' | 'decline', note?: string) {
  const userId = auth.user.id;
  const [row] = await db.select().from(quotations).where(and(eq(quotations.id, id), eq(quotations.userId, userId))).limit(1);
  if (!row) return 'not_found' as const;
  if (!AWAITING_CUSTOMER.includes(row.quotationStatus) || !(Number(row.finalQuotationAmount) > 0)) return 'locked' as const;
  const next = decision === 'approve' ? 'Approved' : 'Rejected';
  const now = new Date();
  const updated = await db.update(quotations).set({ quotationStatus: next, updatedAt: now })
    .where(and(eq(quotations.id, id), inArray(quotations.quotationStatus, AWAITING_CUSTOMER))).returning({ id: quotations.id });
  if (!updated.length) return 'locked' as const; // answered in another tab a moment ago
  await db.update(serviceRequests).set({ status: decision === 'approve' ? 'approved' : 'rejected', updatedAt: now }).where(eq(serviceRequests.quotationId, id));
  const said = note ? ` Note: ${note}` : '';
  await db.insert(quotationHistory).values({ quotationId: id, userId, adminEmail: 'customer', fieldChanged: 'quotation_status',
    previousValue: row.quotationStatus, newValue: next, description: `${decision === 'approve' ? 'Approved' : 'Declined'} by the customer.${said}`.slice(0, 2000) });
  await logActivity({ userId, businessId: row.businessId, activityType: decision === 'approve' ? 'quotation_approved' : 'quotation_declined',
    description: `${decision === 'approve' ? 'Approved' : 'Declined'} quotation ${row.quotationNumber}`, metadata: { quotationNumber: row.quotationNumber } });
  return next;
}

/** Agreements the team has sent to this customer (never drafts), newest first. */
export async function listCustomerAgreements(auth: AuthenticatedContext) {
  const rows = await db.select({
    id: agreements.id, number: agreements.agreementNumber, token: agreements.secureToken, title: agreements.title,
    project: agreements.projectName, status: agreements.status, currency: agreements.currency, total: agreements.totalAmount,
    quotationId: agreements.quotationId, clientSignedAt: agreements.clientSignedAt, signedAt: agreements.signedAt,
    createdAt: agreements.createdAt, updatedAt: agreements.updatedAt,
  }).from(agreements).where(and(
    inArray(agreements.status, CLIENT_VISIBLE_STATUSES),
    or(eq(agreements.userId, auth.user.id), sql`lower(${agreements.clientEmail}) = lower(${auth.user.email})`,
      auth.business ? eq(agreements.businessId, auth.business.id) : undefined),
  )).orderBy(desc(agreements.createdAt)).limit(50);
  // Payment state for signed agreements (amounts only; internal notes stay with the team)
  const signed = Object.fromEntries(rows.filter((r) => r.status === 'signed' || r.signedAt).map((r) => [r.id, Number(r.total) || 0]));
  const sums = await paymentSummaries(signed).catch(() => ({} as Awaited<ReturnType<typeof paymentSummaries>>));
  return rows.map((r) => {
    const p = sums[r.id];
    return { ...r, payment: p ? { state: p.state, received: p.received, outstanding: p.outstanding } : null };
  });
}

/** The customer's own recent activity, for the dashboard timeline. */
export async function listCustomerActivity(userId: string, limit = 8) {
  return db.select({ type: activityLogs.activityType, text: activityLogs.description, at: activityLogs.createdAt })
    .from(activityLogs).where(eq(activityLogs.userId, userId)).orderBy(desc(activityLogs.createdAt)).limit(limit);
}
