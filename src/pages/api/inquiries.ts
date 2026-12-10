import type { APIRoute } from 'astro';
import { z } from 'zod';
import { and, eq, gt, sql } from 'drizzle-orm';
import { db, inquiries, users } from '../../db';
import { clientIp, fail, json, readJson, sameOrigin } from '../../lib/server/http';

export const prerender = false;

/** Public contact-form enquiries. No account needed; protected by origin checks, a honeypot, a fill-time check and per-IP limits. */
const schema = z.strictObject({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  phone: z.string().trim().max(32).regex(/^[0-9+()\-\s]*$/).optional(),
  company: z.string().trim().max(160).optional(),
  category: z.enum(['startup', 'ecommerce', 'restaurant', 'retail', 'services', 'other', '']).optional(),
  budget: z.enum(['under50k', '50k-200k', '200k-1m', '1m-plus', '']).optional(),
  areas: z.array(z.string().regex(/^[a-z0-9-]{1,60}$/)).max(20).optional(),
  service: z.string().regex(/^(ASC-\d{4})?$/).optional(),
  message: z.string().trim().min(6).max(3000),
  page: z.string().max(200).regex(/^\/[A-Za-z0-9\-._~/]*$/).optional(),
  website: z.string().max(200).optional(), // honeypot: people never see or fill this
  startedAt: z.number().int().optional(),
});

// Sister products whose contact forms post enquiries into the same inbox. Browsers enforce this with CORS;
// no cookies are accepted from them, so a signed-in Ascelstack session is never attached.
const PARTNER_ORIGINS = new Set(['https://asceltable.com', 'https://www.asceltable.com', ...(import.meta.env.DEV ? ['http://localhost:4321'] : [])]);
const partner = (request: Request) => {
  const origin = request.headers.get('origin') ?? '';
  return PARTNER_ORIGINS.has(origin) ? origin : null;
};
const cors = (origin: string) => ({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' });
const withCors = (res: Response, origin: string | null) => {
  if (origin) for (const [k, v] of Object.entries(cors(origin))) res.headers.set(k, v);
  return res;
};

export const OPTIONS: APIRoute = ({ request }) => {
  const origin = partner(request);
  return origin ? new Response(null, { status: 204, headers: cors(origin) }) : new Response(null, { status: 403 });
};

async function hash(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ascel-enquiry:${value}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const POST: APIRoute = async (context) => {
  const origin = partner(context.request);
  return withCors(await handle(context, origin), origin);
};

const handle = async (context: Parameters<APIRoute>[0], fromPartner: string | null): Promise<Response> => {
  if (!context.request.headers.get('origin') || (!fromPartner && !sameOrigin(context.request))) return fail(403, 'origin_denied');
  const parsed = schema.safeParse(await readJson(context.request, 16_384));
  if (!parsed.success) return fail(400, 'invalid_input');
  const input = parsed.data;
  const reference = `ENQ-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  // Bots: same answer as a person, but nothing is stored.
  if (input.website || (input.startedAt && Date.now() - input.startedAt < 2500)) return json({ reference }, 202);

  const ipHash = await hash(clientIp(context.request) ?? 'unknown');
  const [recent] = await db.select({ n: sql<number>`count(*)::int` }).from(inquiries)
    .where(and(eq(inquiries.ipHash, ipHash), gt(inquiries.createdAt, new Date(Date.now() - 15 * 60_000))));
  if ((recent?.n ?? 0) >= 5) return fail(429, 'Too many enquiries from this connection. Please try again later or email support@ascelstack.com.');

  let userId: string | null = null;
  const auth = !fromPartner && typeof context.locals.auth === 'function' ? context.locals.auth() : null;
  if (auth?.userId) {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.clerkUserId, auth.userId)).limit(1);
    userId = u?.id ?? null;
  }

  try {
    await db.insert(inquiries).values({
      reference, name: input.name, email: input.email, phone: input.phone || null, company: input.company || null,
      category: input.category || null, budget: input.budget || null, areas: input.areas ?? [], serviceCode: input.service || null,
      message: input.message, page: fromPartner ? `${new URL(fromPartner).host}${input.page ?? '/contact'}` : input.page ?? '/contact', userId, ipHash,
    });
  } catch {
    console.error('Enquiry insert failed');
    return fail(500, 'We could not send your message. Please email support@ascelstack.com.');
  }
  return json({ reference }, 201);
};
