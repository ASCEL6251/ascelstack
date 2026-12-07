import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { db, agreements, agreementAuditLogs } from '../../../../../db';
import { getAdminSession } from '../../../../../lib/admin-auth';

export const prerender = false;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VALID_STATUSES = [
  'draft',
  'pending_review',
  'sent',
  'viewed',
  'pending_signature',
  'partially_signed',
  'signed',
  'rejected',
  'expired',
  'cancelled',
];

export const PUT: APIRoute = async (context) => {
  try {
    const session = await getAdminSession(context);
    if (!session) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { id } = context.params;
    if (!id || !UUID_REGEX.test(id)) {
      return new Response(JSON.stringify({ error: 'Valid Agreement UUID required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const [agreement] = await db.select().from(agreements).where(eq(agreements.id, id)).limit(1);

    if (!agreement) {
      return new Response(JSON.stringify({ error: 'Agreement not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const body = await context.request.json().catch(() => ({}));
    const { status } = body;
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';

    if (!status || !VALID_STATUSES.includes(status)) {
      return new Response(
        JSON.stringify({ error: `Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}` }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Once both parties have signed, the document stays locked. The agreement can only be
    // ended (expired or cancelled, for example when payment is not made on time) or reinstated.
    const fullySigned = Boolean(agreement.clientSignedAt && agreement.providerSignedAt) || agreement.status === 'signed';
    const ENDED = ['expired', 'cancelled'];
    if (fullySigned && !['signed', ...ENDED].includes(status)) {
      return new Response(
        JSON.stringify({ error: 'A signed agreement can only be marked expired or cancelled, or reinstated as signed.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (!fullySigned && status === 'signed') {
      return new Response(
        JSON.stringify({ error: 'An agreement becomes signed only when both parties sign it.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (fullySigned && ENDED.includes(status) && !note) {
      return new Response(
        JSON.stringify({ error: 'Add a reason before ending a signed agreement.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (status === agreement.status) {
      return new Response(JSON.stringify({ success: true, agreement }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    const updatePayload: Record<string, any> = {
      status,
      updatedAt: new Date(),
    };

    if (status === 'sent' && !agreement.sentAt) {
      updatePayload.sentAt = new Date();
    }

    const [updated] = await db
      .update(agreements)
      .set(updatePayload)
      .where(eq(agreements.id, id))
      .returning();

    // Audit log
    await db.insert(agreementAuditLogs).values({
      agreementId: id,
      action: status === 'sent' ? 'sent' : 'status_changed',
      performedBy: session.email,
      role: 'admin',
      description: `Agreement status updated from "${agreement.status}" to "${status}"${note ? `: ${note}` : ''}`,
      details: {
        previousStatus: agreement.status,
        newStatus: status,
        note: note || null,
      },
      ipAddress: context.clientAddress || null,
    });

    return new Response(
      JSON.stringify({ success: true, agreement: updated }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error: any) {
    console.error('API admin agreement status error:', error);
    return new Response(JSON.stringify({ error: error.message || 'Internal Server Error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
