import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getAuthenticatedUser } from '../../../lib/auth';
import { cancelCustomerRequest, createQuotationRequest, listCustomerActivity, listCustomerAgreements, listCustomerRequests, requestSchema, respondToQuotation } from '../../../lib/server/requests';
import { fail, json, readJson, sameOrigin } from '../../../lib/server/http';

export const prerender = false;

export const GET: APIRoute = async (context) => {
  const auth = await getAuthenticatedUser(context);
  if (!auth) return fail(401, 'sign_in_required');
  const [requests, agreements, activity] = await Promise.all([listCustomerRequests(auth.user.id), listCustomerAgreements(auth), listCustomerActivity(auth.user.id)]);
  return json({ requests, agreements, activity });
};

export const POST: APIRoute = async (context) => {
  if (!sameOrigin(context.request)) return fail(403, 'origin_denied');
  const auth = await getAuthenticatedUser(context);
  if (!auth) return fail(401, 'sign_in_required');
  const parsed = requestSchema.safeParse(await readJson(context.request));
  if (!parsed.success) return fail(400, 'invalid_input');
  try {
    const result = await createQuotationRequest(auth, parsed.data);
    if ('error' in result) return fail(409, 'Those services are not available to request right now.');
    return json({ number: result.quotation.quotationNumber, id: result.quotation.id, skipped: result.skipped }, 201);
  } catch (err) {
    console.error('Quotation request failed');
    return fail(500, 'We could not send your request. Please try again.');
  }
};

const actionSchema = z.strictObject({
  id: z.uuid(),
  action: z.enum(['cancel', 'approve', 'decline']).default('cancel'),
  note: z.string().trim().max(1000).optional(),
});
export const PATCH: APIRoute = async (context) => {
  if (!sameOrigin(context.request)) return fail(403, 'origin_denied');
  const auth = await getAuthenticatedUser(context);
  if (!auth) return fail(401, 'sign_in_required');
  const parsed = actionSchema.safeParse(await readJson(context.request));
  if (!parsed.success) return fail(400, 'invalid_input');
  const { id, action, note } = parsed.data;
  if (action === 'cancel') {
    const result = await cancelCustomerRequest(auth.user.id, id);
    if (result === 'not_found') return fail(404, 'not_found');
    if (result === 'locked') return fail(409, 'This request is already being worked on. Message the team to change it.');
    return json({ status: 'Cancelled' });
  }
  const result = await respondToQuotation(auth, id, action, note);
  if (result === 'not_found') return fail(404, 'not_found');
  if (result === 'locked') return fail(409, 'This quotation is no longer waiting for your answer.');
  return json({ status: result });
};
