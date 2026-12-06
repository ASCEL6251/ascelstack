import type { APIRoute } from 'astro';
import { z } from 'zod';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { db, inquiries } from '../../../db';
import { getAdminSession, logAdminAction } from '../../../lib/admin-auth';
import { clientIp, fail, json, readJson, sameOrigin } from '../../../lib/server/http';

export const prerender = false;

const STATUSES = ['new', 'contacted', 'qualified', 'closed', 'spam'] as const;

/** GET /api/admin/inquiries?q=&status=&page= — enquiries sent from the contact form. */
export const GET: APIRoute = async (context) => {
  const session = await getAdminSession(context);
  if (!session) return fail(401, 'Unauthorized');
  const url = context.url;
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const status = url.searchParams.get('status') ?? '';
  const page = Math.max(1, Math.min(1000, parseInt(url.searchParams.get('page') ?? '1', 10) || 1));
  const limit = 20;
  const conditions = [];
  if (q) {
    const like = `%${q}%`;
    conditions.push(or(ilike(inquiries.name, like), ilike(inquiries.email, like), ilike(inquiries.company, like), ilike(inquiries.reference, like), ilike(inquiries.message, like)));
  }
  if ((STATUSES as readonly string[]).includes(status)) conditions.push(eq(inquiries.status, status));
  const where = conditions.length ? and(...conditions) : undefined;
  try {
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(inquiries).where(where);
    const rows = await db
      .select({
        id: inquiries.id, reference: inquiries.reference, name: inquiries.name, email: inquiries.email, phone: inquiries.phone,
        company: inquiries.company, category: inquiries.category, budget: inquiries.budget, areas: inquiries.areas,
        serviceCode: inquiries.serviceCode, message: inquiries.message, page: inquiries.page, status: inquiries.status,
        adminNotes: inquiries.adminNotes, userId: inquiries.userId, createdAt: inquiries.createdAt, updatedAt: inquiries.updatedAt,
      })
      .from(inquiries)
      .where(where)
      .orderBy(desc(inquiries.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);
    const counts = await db.select({ status: inquiries.status, n: sql<number>`count(*)::int` }).from(inquiries).groupBy(inquiries.status);
    return json({ inquiries: rows, total, page, pages: Math.max(1, Math.ceil(total / limit)), counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) });
  } catch {
    return fail(500, 'Could not load enquiries.');
  }
};

const patchSchema = z.strictObject({
  id: z.string().uuid(),
  status: z.enum(STATUSES).optional(),
  adminNotes: z.string().max(4000).optional(),
});

/** PATCH — change an enquiry's status or internal notes. */
export const PATCH: APIRoute = async (context) => {
  if (!sameOrigin(context.request)) return fail(403, 'Forbidden');
  const session = await getAdminSession(context);
  if (!session) return fail(401, 'Unauthorized');
  const parsed = patchSchema.safeParse(await readJson(context.request));
  if (!parsed.success) return fail(400, 'Invalid request.');
  const { id, status, adminNotes } = parsed.data;
  if (status === undefined && adminNotes === undefined) return fail(400, 'Nothing to change.');
  try {
    const [row] = await db
      .update(inquiries)
      .set({ ...(status ? { status } : {}), ...(adminNotes !== undefined ? { adminNotes: adminNotes.trim() || null } : {}), updatedAt: new Date() })
      .where(eq(inquiries.id, id))
      .returning({ id: inquiries.id, reference: inquiries.reference, status: inquiries.status });
    if (!row) return fail(404, 'Enquiry not found.');
    await logAdminAction({
      adminEmail: session.email, action: 'inquiry_updated', targetType: 'request', targetId: row.id,
      description: `Updated enquiry ${row.reference}${status ? ` → ${status}` : ''}`, ipAddress: clientIp(context.request) ?? undefined,
    });
    return json({ ok: true, inquiry: row });
  } catch {
    return fail(500, 'Could not update the enquiry.');
  }
};

/** DELETE — permanently remove an enquiry. */
export const DELETE: APIRoute = async (context) => {
  if (!sameOrigin(context.request)) return fail(403, 'Forbidden');
  const session = await getAdminSession(context);
  if (!session) return fail(401, 'Unauthorized');
  const parsed = z.strictObject({ id: z.string().uuid() }).safeParse(await readJson(context.request));
  if (!parsed.success) return fail(400, 'Invalid request.');
  try {
    const [row] = await db.delete(inquiries).where(eq(inquiries.id, parsed.data.id)).returning({ id: inquiries.id, reference: inquiries.reference });
    if (!row) return fail(404, 'Enquiry not found.');
    await logAdminAction({
      adminEmail: session.email, action: 'inquiry_deleted', targetType: 'request', targetId: row.id,
      description: `Deleted enquiry ${row.reference}`, ipAddress: clientIp(context.request) ?? undefined,
    });
    return json({ ok: true });
  } catch {
    return fail(500, 'Could not delete the enquiry.');
  }
};
