import type { APIContext } from 'astro';
import { clerkClient, createClerkClient } from '@clerk/astro/server';
import { env as workerEnv } from 'cloudflare:workers';
import { db, adminActivityLogs } from '../db';

/**
 * Administrator access.
 *
 * An administrator is a signed-in account whose primary email address is verified and listed in the
 * ADMIN_EMAILS setting (set in the hosting dashboard, never in the repository). Every privileged request
 * re-checks the live allowlist, so removing an address revokes access immediately. There is no separate
 * admin password or cookie: sign-in, MFA and session security are handled by the account provider.
 */
export interface AdminSession {
  email: string;
  name: string;
  avatarUrl?: string;
  sub?: string;
  provider: 'clerk';
  iat: number;
  exp: number;
}

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const LEGACY_COOKIE = '__asc_admin_session';

/** Reads a server setting from the Worker environment (Cloudflare), process.env or Vite. */
export function getEnvVariable(name: string, context?: APIContext | any): string | undefined {
  try {
    const cfEnv = context?.locals?.cfContext?.env ?? context?.locals?.runtime?.env;
    if (cfEnv && typeof cfEnv[name] === 'string' && cfEnv[name]) return cfEnv[name];
  } catch {}
  // Runtime sources only. import.meta.env is never used for settings: the build would copy values into the bundle.
  const runtime = (workerEnv as any)?.[name];
  if (typeof runtime === 'string' && runtime) return runtime;
  if (typeof process !== 'undefined' && process.env?.[name]) return process.env[name];
  // Local development only (.env.development.local); this branch is removed from production builds.
  if (import.meta.env.DEV) return (import.meta as any).env?.[name] || undefined;
  return undefined;
}

/** The administrator allowlist. Fails closed: an empty or missing setting means nobody is an administrator. */
export function getAuthorizedAdminEmails(context?: APIContext | any): string[] {
  const raw = getEnvVariable('ADMIN_EMAILS', context) ?? '';
  return Array.from(new Set(
    raw.split(',').map((e) => e.trim().toLowerCase()).filter((e) => e.length > 0 && EMAIL_REGEX.test(e)),
  ));
}

export function isAuthorizedAdminEmail(email: string | null | undefined, context?: APIContext | any): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  return EMAIL_REGEX.test(normalized) && getAuthorizedAdminEmails(context).includes(normalized);
}

export const isAdminAuthorized = isAuthorizedAdminEmail;

function clerk(context: APIContext | any) {
  try {
    return clerkClient(context);
  } catch {
    return createClerkClient({ secretKey: getEnvVariable('CLERK_SECRET_KEY', context) });
  }
}

/**
 * The signed-in account's verified primary email, read from the account provider (never from a database row or
 * a client-supplied claim). Returns null when signed out or when the primary email is not verified.
 */
export async function getClerkAdminUser(
  context: APIContext | any,
): Promise<{ email: string; name: string; avatarUrl: string; userId: string } | null> {
  const auth = typeof context?.locals?.auth === 'function' ? context.locals.auth() : null;
  if (!auth?.userId) return null;
  if (import.meta.env.DEV && context.locals?.__previewAdmin) return context.locals.__previewAdmin;
  const cache = (context.locals.__adminLookup ??= new Map<string, unknown>()) as Map<string, any>;
  if (cache.has(auth.userId)) return cache.get(auth.userId);
  let result: { email: string; name: string; avatarUrl: string; userId: string } | null = null;
  try {
    const account = await clerk(context).users.getUser(auth.userId);
    const primary = account.emailAddresses?.find((e: any) => e.id === account.primaryEmailAddressId);
    if (primary && primary.verification?.status === 'verified' && !account.banned && !account.locked) {
      const email = primary.emailAddress.trim().toLowerCase();
      result = {
        email,
        name: `${account.firstName || ''} ${account.lastName || ''}`.trim() || account.username || email.split('@')[0],
        avatarUrl: account.imageUrl || '',
        userId: auth.userId,
      };
    }
  } catch (err) {
    console.warn('Account lookup failed while checking administrator access');
  }
  cache.set(auth.userId, result);
  return result;
}

/** The current administrator, or null. Re-validated against the allowlist on every call. */
export async function getAdminSession(context: APIContext | { request: Request; locals?: any }): Promise<AdminSession | null> {
  const user = await getClerkAdminUser(context);
  if (!user || !isAuthorizedAdminEmail(user.email, context)) return null;
  const now = Math.floor(Date.now() / 1000);
  return { email: user.email, name: user.name, avatarUrl: user.avatarUrl, sub: user.userId, provider: 'clerk', iat: now, exp: now + 600 };
}

export async function requireAdminSession(context: APIContext): Promise<AdminSession> {
  const session = await getAdminSession(context);
  if (!session) throw new Error('Unauthorized');
  return session;
}

/** Removes the cookie used by the retired standalone admin sign-in, if a browser still has it. */
export function clearAdminSessionCookie(headers: Headers, _request?: Request): void {
  headers.append('Set-Cookie', `${LEGACY_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}

/** Records an administrator action in the admin activity log. */
export async function logAdminAction(params: {
  adminEmail: string;
  action: string;
  targetType: 'user' | 'quotation' | 'pricing' | 'payment' | 'system' | 'request' | 'agreement';
  targetId?: string;
  description: string;
  details?: Record<string, any>;
  ipAddress?: string;
}): Promise<void> {
  try {
    await db.insert(adminActivityLogs).values({
      adminEmail: params.adminEmail,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      description: params.description,
      details: params.details ?? null,
      ipAddress: params.ipAddress ?? null,
    });
  } catch (err) {
    console.error('Failed to log admin action');
  }
}
