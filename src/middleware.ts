import { clerkMiddleware } from '@clerk/astro/server';
import { defineMiddleware, sequence } from 'astro:middleware';
import { withDatabase } from './db';

const database = defineMiddleware((context, next) => {
  const cf = (context.locals as any)?.cfContext;
  const waitUntil = typeof cf?.waitUntil === 'function' ? (p: Promise<unknown>) => cf.waitUntil(p) : undefined;
  return withDatabase(() => next(), waitUntil);
});

// Local UI previews without a sign-in secret. Never active in production builds (import.meta.env.DEV is false there).
// Visitors are signed out unless the local-only "ascel_preview" cookie picks a stand-in identity:
//   customer → the existing account named by PREVIEW_CUSTOMER_CLERK_ID (read-only)
//   admin    → a placeholder administrator that must also be listed in the local ADMIN_EMAILS
const signedOutPreview = import.meta.env.DEV ? defineMiddleware((context, next) => {
  const locals = context.locals as any;
  const as = context.cookies.get('ascel_preview')?.value;
  let userId: string | null = null;
  if (as === 'customer') userId = String(import.meta.env.PREVIEW_CUSTOMER_CLERK_ID || '') || null;
  if (as === 'admin') {
    userId = 'preview_admin';
    locals.__previewAdmin = { email: 'preview-admin@ascelstack.test', name: 'Preview Admin', avatarUrl: '', userId };
  }
  locals.auth = () => ({ userId, sessionId: userId ? 'preview' : null, isAuthenticated: !!userId, getToken: async () => null });
  return next();
}) : null;

const previewOnly = import.meta.env.DEV && String(import.meta.env.CLERK_SECRET_KEY ?? '').startsWith('sk_test_local_preview');

export const onRequest = sequence(database, previewOnly && signedOutPreview ? signedOutPreview : clerkMiddleware());
