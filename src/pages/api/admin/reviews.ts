import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { db, reviewSettings } from '../../../db';
import { getAdminSession, logAdminAction } from '../../../lib/admin-auth';
import { fail, json, readJson, sameOrigin } from '../../../lib/server/http';
import { isGoogleReviewUrl } from '../../../lib/review-config';

export const prerender = false;

const settingsSchema = z.strictObject({
  enabled: z.boolean(),
  googleReviewUrl: z.string().trim().max(600).refine((v) => v === '' || isGoogleReviewUrl(v), 'Use the review link from your Google Business Profile.'),
  businessName: z.string().trim().min(1, 'Enter the business name.').max(120),
  businessContext: z.string().trim().max(400),
  topics: z.array(z.string().trim().min(1).max(40, 'Keep each topic under 40 characters.')).min(1, 'Add at least one topic.').max(12, 'Use 12 topics or fewer.'),
  languages: z.array(z.enum(['en', 'bn', 'hi'])).min(1, 'Choose at least one language.'),
  tone: z.enum(['natural', 'short', 'detailed', 'formal']),
  instructions: z.string().trim().max(500),
  aiDailyLimit: z.number('Enter a daily AI limit.').int().min(0).max(20000, 'Use a daily AI limit of 20,000 or less.'),
  askTitle: z.string().trim().max(120),
  printHeadline: z.string().trim().min(1, 'Enter a headline.').max(80),
  printSubline: z.string().trim().max(140),
}).refine((v) => !v.enabled || v.googleReviewUrl !== '', 'Add your Google review link before turning the page on.');

export const PUT: APIRoute = async (context) => {
  const session = await getAdminSession(context);
  if (!session) return fail(401, 'Unauthorized');
  if (!sameOrigin(context.request)) return fail(403, 'origin_denied');
  const parsed = settingsSchema.safeParse(await readJson(context.request));
  if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? 'Check the form and try again.');
  const data = { ...parsed.data, topics: [...new Set(parsed.data.topics)], languages: [...new Set(parsed.data.languages)], updatedBy: session.email, updatedAt: new Date() };
  try {
    await db.insert(reviewSettings).values({ id: 1, ...data }).onConflictDoUpdate({ target: reviewSettings.id, set: data });
  } catch {
    console.error('reviews: settings save failed');
    return fail(500, 'Could not save. Please try again.');
  }
  await logAdminAction({ adminEmail: session.email, action: 'update_review_settings', targetType: 'system', targetId: 'reviews', description: `Updated Google review settings (page ${data.enabled ? 'on' : 'off'})` });
  return json({ success: true });
};

/** Test drafts, or `{ refill }` to add ready-made ones. Test drafts run with the saved settings, even while the public page is off. The review server validates the input. */
export const POST: APIRoute = async (context) => {
  if (!(await getAdminSession(context))) return fail(401, 'Unauthorized');
  if (!sameOrigin(context.request)) return fail(403, 'origin_denied');
  const input = await readJson(context.request, 4096);
  const refill = (input as { refill?: { language?: unknown } } | undefined)?.refill;
  try {
    if (refill) {
      const result = await (env as any).REVIEWS.refill(refill.language);
      return 'added' in result ? json({ added: result.added }) : fail(502, 'The AI could not write new ones right now. Try again later.');
    }
    const result = await (env as any).REVIEWS.preview(input);
    return 'reviews' in result ? json({ reviews: result.reviews })
      : result.error === 'invalid_input' ? fail(400, 'Pick a topic or write a few words first.')
        : fail(502, 'The AI is not answering or today’s allowance is used up. Customers get ready-made drafts meanwhile.');
  } catch (error) {
    console.error('reviews: test failed', error instanceof Error ? error.message : 'unknown');
    return fail(502, 'The AI did not answer. Please try again.');
  }
};
