import type { APIRoute } from 'astro';
import { z } from 'zod';
import { eq, inArray, or, sql } from 'drizzle-orm';
import { clerkClient, createClerkClient } from '@clerk/astro/server';
import { db, users, businesses, agreements, agreementAuditLogs, inquiries, adminActivityLogs } from '../../../db';
import { getAuthenticatedUser } from '../../../lib/auth';
import { getEnvVariable, isAuthorizedAdminEmail } from '../../../lib/admin-auth';
import { fail, json, readJson, sameOrigin } from '../../../lib/server/http';

export const prerender = false;

function accounts(context: any) {
  try {
    return clerkClient(context);
  } catch {
    return createClerkClient({ secretKey: getEnvVariable('CLERK_SECRET_KEY') });
  }
}

/**
 * DELETE { confirm: <your email> } — the signed-in client permanently deletes their own account.
 *
 * Erased: profile, business details, requests, quotations and their history, activity (including consent records),
 * enquiries sent with this email, and every agreement that was not signed by both parties. Then the sign-in itself.
 *
 * Kept, because the law requires it (DPDP Act 2023 s.8(7), GDPR Art. 17(3)(b), CCPA §1798.105(d), Income Tax Act and
 * GST record-keeping): agreements signed by both parties and the payments recorded against them. They are unlinked
 * from the deleted account and used for nothing else.
 *
 * The deletion log stores no name or email: only the deleted account's random id and counts.
 */
export const DELETE: APIRoute = async (context) => {
  if (!sameOrigin(context.request)) return fail(403, 'Forbidden');
  const auth = await getAuthenticatedUser(context);
  if (!auth) return fail(401, 'Please sign in again to delete your account.');
  const parsed = z.strictObject({ confirm: z.string().max(254) }).safeParse(await readJson(context.request));
  if (!parsed.success) return fail(400, 'Invalid request.');
  const { user } = auth;
  const email = user.email.trim().toLowerCase();
  if (parsed.data.confirm.trim().toLowerCase() !== email) return fail(400, 'Type your account email exactly to confirm.');
  if (auth.role === 'admin' || isAuthorizedAdminEmail(email, context)) {
    return fail(409, 'Team accounts cannot be deleted here. Ask another administrator to remove your access first.');
  }

  let counts = { agreementsDeleted: 0, agreementsKept: 0, enquiriesDeleted: 0 };
  try {
    await db.transaction(async (tx) => {
      const bizIds = (await tx.select({ id: businesses.id }).from(businesses).where(eq(businesses.ownerUserId, user.id))).map((b) => b.id);
      const mine = or(
        eq(agreements.userId, user.id),
        sql`lower(${agreements.clientEmail}) = ${email}`,
        bizIds.length ? inArray(agreements.businessId, bizIds) : undefined,
      );
      const linked = await tx.select({ id: agreements.id, clientSignedAt: agreements.clientSignedAt, providerSignedAt: agreements.providerSignedAt, status: agreements.status })
        .from(agreements).where(mine);
      const signed = linked.filter((a) => (a.clientSignedAt && a.providerSignedAt) || a.status === 'signed').map((a) => a.id);
      const unsigned = linked.filter((a) => !signed.includes(a.id)).map((a) => a.id);

      if (unsigned.length) await tx.delete(agreements).where(inArray(agreements.id, unsigned)); // signatures and history cascade
      if (signed.length) {
        await tx.update(agreements).set({ userId: null, businessId: null, updatedAt: new Date() }).where(inArray(agreements.id, signed));
        await tx.insert(agreementAuditLogs).values(signed.map((id) => ({
          agreementId: id, action: 'client_account_deleted', performedBy: 'system', role: 'system',
          description: 'The client deleted their account. This signed agreement is kept only as a legal and tax record.',
          details: { retention: 'legal_obligation' },
        })));
      }
      const enq = await tx.delete(inquiries).where(or(eq(inquiries.userId, user.id), sql`lower(${inquiries.email}) = ${email}`)).returning({ id: inquiries.id });
      // Removes businesses, requests, quotations (and their history) and activity, which all cascade from the user.
      await tx.delete(users).where(eq(users.id, user.id));
      counts = { agreementsDeleted: unsigned.length, agreementsKept: signed.length, enquiriesDeleted: enq.length };
    });
  } catch (err) {
    console.error('[customer/account] delete failed');
    return fail(500, 'We could not delete your account just now. Nothing was removed. Please try again.');
  }

  // Remove the sign-in last: if this fails the data is already gone, and a retry finishes the job.
  let signInRemoved = true;
  try {
    await accounts(context).users.deleteUser(auth.userId);
  } catch (err: any) {
    if (err?.status !== 404) signInRemoved = false;
  }

  try {
    await db.insert(adminActivityLogs).values({
      adminEmail: 'self-service', action: 'account_self_deleted', targetType: 'user', targetId: user.id,
      description: 'A client deleted their own account',
      details: { ...counts, signInRemoved },
    });
  } catch {}

  if (!signInRemoved) return fail(502, 'Your data was deleted, but we could not close your sign-in. Please try again in a minute.');
  return json({ ok: true, ...counts });
};
