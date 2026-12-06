import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getAuthenticatedUser } from '../../../lib/auth';
import { cancelCustomerRequest, createQuotationRequest, listCustomerRequests, requestSchema } from '../../../lib/server/requests';
import { fail, json, readJson, sameOrigin } from '../../../lib/server/http';

export const prerender = false;

export const GET: APIRoute = async (context) => {
  const auth = await getAuthenticatedUser(context);
  if (!auth) return fail(401, 'sign_in_required');
  return json({ requests: await listCustomerRequests(auth.user.id) });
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

const cancelSchema = z.strictObject({ id: z.uuid() });
export const PATCH: APIRoute = async (context) => {
  if (!sameOrigin(context.request)) return fail(403, 'origin_denied');
  const auth = await getAuthenticatedUser(context);
  if (!auth) return fail(401, 'sign_in_required');
  const parsed = cancelSchema.safeParse(await readJson(context.request));
  if (!parsed.success) return fail(400, 'invalid_input');
  const result = await cancelCustomerRequest(auth.user.id, parsed.data.id);
  if (result === 'not_found') return fail(404, 'not_found');
  if (result === 'locked') return fail(409, 'This request is already being worked on. Message the team to change it.');
  return json({ status: 'cancelled' });
};
