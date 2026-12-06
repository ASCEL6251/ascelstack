import { eq } from 'drizzle-orm';
import { db, agreements, agreementSignatures } from '../db';
import { mergeClauses, fingerprint } from './agreement-document';

/** Statuses a client may see. Drafts and agreements still in internal review stay private to the team. */
export const CLIENT_VISIBLE_STATUSES = ['sent', 'viewed', 'pending_signature', 'partially_signed', 'signed', 'rejected', 'expired', 'cancelled'];
export const isClientVisible = (status: string) => CLIENT_VISIBLE_STATUSES.includes(status);

/** Everything the client page and the PDF page need to render one agreement. Only the secret link token opens it. */
export async function loadAgreementByToken(token: string, opts: { allowDraft?: boolean } = {}) {
  if (!/^[A-Za-z0-9_-]{16,255}$/.test(token)) return null;
  const [agreement] = await db.select().from(agreements).where(eq(agreements.secureToken, token)).limit(1);
  if (!agreement) return null;
  if (!opts.allowDraft && !isClientVisible(agreement.status)) return null;

  const signatures = await db
    .select()
    .from(agreementSignatures)
    .where(eq(agreementSignatures.agreementId, agreement.id));

  const clauses = mergeClauses(agreement);
  const hash = await fingerprint(agreement, clauses);

  return {
    agreement,
    clauses,
    hash,
    clientSig: signatures.find((s) => s.signerRole === 'client') ?? null,
    providerSig: signatures.find((s) => s.signerRole === 'provider') ?? null,
  };
}

export type LoadedAgreement = NonNullable<Awaited<ReturnType<typeof loadAgreementByToken>>>;
