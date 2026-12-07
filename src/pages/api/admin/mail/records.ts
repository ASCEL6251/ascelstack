import type { APIRoute } from 'astro';
import { desc, eq, ilike, or } from 'drizzle-orm';
import { db, agreements, quotations, users } from '../../../../db';
import { fail, json } from '../../../../lib/server/http';
import { mailActor } from '../../../../lib/server/mail-auth';

export const prerender = false;

/**
 * Recent agreements and requests to write a client update about (used by AscelStack One's Team mail).
 * ?q= filters by number, client or project. The draft itself comes from /api/admin/{agreements|quotations}/:id/email.
 */
export const GET: APIRoute = async (context) => {
  const actor = await mailActor(context, false);
  if (!actor) return fail(401, 'Unauthorized');
  const q = (context.url.searchParams.get('q') ?? '').trim().slice(0, 80).replace(/[%_\\]/g, '');
  const like = `%${q}%`;
  const [agr, req] = await Promise.all([
    db.select({ id: agreements.id, number: agreements.agreementNumber, client: agreements.clientName, email: agreements.clientEmail, title: agreements.projectName, status: agreements.status, updatedAt: agreements.updatedAt })
      .from(agreements)
      .where(q ? or(ilike(agreements.agreementNumber, like), ilike(agreements.clientName, like), ilike(agreements.projectName, like), ilike(agreements.clientEmail, like)) : undefined)
      .orderBy(desc(agreements.updatedAt)).limit(25),
    db.select({ id: quotations.id, number: quotations.quotationNumber, client: users.fullName, email: users.email, title: quotations.projectTitle, status: quotations.quotationStatus, payment: quotations.paymentStatus, updatedAt: quotations.updatedAt })
      .from(quotations).leftJoin(users, eq(users.id, quotations.userId))
      .where(q ? or(ilike(quotations.quotationNumber, like), ilike(users.fullName, like), ilike(quotations.projectTitle, like), ilike(users.email, like)) : undefined)
      .orderBy(desc(quotations.updatedAt)).limit(25),
  ]);
  return json({
    records: [
      ...agr.map((r) => ({ kind: 'agreement' as const, ...r })),
      ...req.map((r) => ({ kind: 'quotation' as const, ...r })),
    ].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)).slice(0, 40),
  });
};
