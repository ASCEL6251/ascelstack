import { and, eq, sql } from 'drizzle-orm';
import { db, activityLogs } from '../db';

/**
 * Consent to the Terms of Service and Privacy Policy.
 * Bump CONSENT_VERSION whenever either document changes materially: every client is then asked to accept again.
 * Each acceptance is stored with the version, time, method and network address, so it can be shown later
 * (DPDP Act 2023 s.6, GDPR Art. 7(1): the business must be able to prove consent was given).
 */
import { CONSENT_VERSION } from './consent-version';
export { CONSENT_VERSION };
export const CONSENT_TYPE = 'terms_accepted';

export async function hasCurrentConsent(userId: string): Promise<boolean> {
  try {
    const [row] = await db.select({ id: activityLogs.id }).from(activityLogs)
      .where(and(eq(activityLogs.userId, userId), eq(activityLogs.activityType, CONSENT_TYPE), sql`${activityLogs.metadata}->>'version' = ${CONSENT_VERSION}`))
      .limit(1);
    return Boolean(row);
  } catch {
    return true; // never lock a client out because the check itself failed
  }
}

export async function recordConsent(userId: string, info: { method: 'sign_up' | 'dashboard'; ip: string | null; userAgent: string | null }) {
  if (await hasCurrentConsent(userId)) return;
  await db.insert(activityLogs).values({
    userId,
    activityType: CONSENT_TYPE,
    description: `Accepted the Terms of Service and Privacy Policy (version ${CONSENT_VERSION})`,
    metadata: {
      version: CONSENT_VERSION,
      documents: ['/terms', '/privacy'],
      method: info.method,
      acceptedAt: new Date().toISOString(),
      ip: info.ip,
      userAgent: info.userAgent?.slice(0, 300) ?? null,
    },
  });
}
