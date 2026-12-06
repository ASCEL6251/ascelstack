import { clerkMiddleware } from '@clerk/astro/server';
import { defineMiddleware, sequence } from 'astro:middleware';
import { withDatabase } from './db';

const database = defineMiddleware((context, next) => {
  const cf = (context.locals as any)?.cfContext;
  const waitUntil = typeof cf?.waitUntil === 'function' ? (p: Promise<unknown>) => cf.waitUntil(p) : undefined;
  return withDatabase(() => next(), waitUntil);
});

// Local UI previews without a sign-in secret: everyone is signed out. Never active in production builds.
const signedOutPreview = defineMiddleware((context, next) => {
  (context.locals as any).auth = () => ({ userId: null, sessionId: null, getToken: async () => null });
  return next();
});

const previewOnly = import.meta.env.DEV && String(import.meta.env.CLERK_SECRET_KEY ?? '').startsWith('sk_test_local_preview');

export const onRequest = sequence(database, previewOnly ? signedOutPreview : clerkMiddleware());
