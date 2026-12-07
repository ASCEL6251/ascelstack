/**
 * Team mailbox.
 *
 * Receiving: Cloudflare Email Routing sends mail for each mailbox address to this Worker (`email` handler in
 * src/worker.ts). We parse it, store it for the admin inbox and, if MAIL_FORWARD_TO is set, forward a copy there
 * as a backup so nothing is lost while the inbox is new.
 *
 * Sending: through Resend's HTTP API with the RESEND_API_KEY Worker secret. Sent mail is stored in the Sent folder.
 *
 * Settings (Worker secrets or vars, read at runtime only, never via import.meta.env):
 *   RESEND_API_KEY   required to send
 *   MAIL_MAILBOXES   optional, comma-separated addresses we receive and send as (default support@ascelstack.com)
 *   MAIL_FORWARD_TO  optional backup copy for incoming mail (must be a verified Email Routing destination)
 *   MAIL_API_TOKEN   optional, lets the AscelStack One desktop API use the mail routes server-to-server
 */
import PostalMime from 'postal-mime';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { env as workerEnv } from 'cloudflare:workers';
import { db, mailAttachments, mailMessages, type MailAddress } from '../../db';
import { json } from './http';
import { brandedHtml } from './mail-layout';

export const MAIL_DOMAIN = 'ascelstack.com';
const DEFAULT_MAILBOX = `support@${MAIL_DOMAIN}`;
const MAX_ATTACHMENT = 10 * 1024 * 1024; // per file kept in the database
const MAX_ATTACHMENTS_TOTAL = 20 * 1024 * 1024;
const MAX_BODY = 1_000_000; // characters of text / html kept

const setting = (name: string): string => {
  const v = (workerEnv as any)?.[name] ?? (typeof process !== 'undefined' ? process.env?.[name] : undefined);
  return typeof v === 'string' ? v.trim() : '';
};

export const MAILBOX_NAMES: Record<string, string> = { [DEFAULT_MAILBOX]: 'AscelStack Support' };

export function mailboxes(): string[] {
  const list = setting('MAIL_MAILBOXES').split(',').map((s) => s.trim().toLowerCase()).filter((s) => /^[^@\s]+@[^@\s]+$/.test(s));
  return list.length ? list : [DEFAULT_MAILBOX];
}

export const mailboxName = (address: string) => MAILBOX_NAMES[address] ?? 'AscelStack';
export const canSend = () => Boolean(setting('RESEND_API_KEY'));

const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
export const isAddress = (s: string) => ADDRESS.test(s) && s.length <= 254;

const clip = (s: string | undefined | null, n: number) => (s ? (s.length > n ? s.slice(0, n) : s) : null);
const oneLine = (s: string | undefined | null) => (s ?? '').replace(/[\r\n\t\u0000-\u001f]+/g, ' ').trim();

export function snippetOf(text: string | null | undefined, html: string | null | undefined): string {
  let t = text || '';
  if (!t && html) t = html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
  // Drop quoted history so the preview shows the new part of a reply.
  t = t.split(/\r?\n/).filter((l) => !l.startsWith('>')).join(' ');
  return t.replace(/\s+/g, ' ').trim().slice(0, 200);
}

const baseSubject = (s: string) => s.replace(/^\s*((re|fwd?|aw|wg)\s*(\[\d+\])?\s*:\s*)+/i, '').trim().toLowerCase();

/** Finds the conversation a message belongs to: by its reply headers, else by subject with the same person recently. */
async function findThread(mailbox: string, ids: string[], subject: string, counterpart: string): Promise<string | null> {
  const wanted = ids.filter(Boolean);
  if (wanted.length) {
    const [hit] = await db.select({ t: mailMessages.threadId }).from(mailMessages)
      .where(and(eq(mailMessages.mailbox, mailbox), inArray(mailMessages.messageId, wanted))).limit(1);
    if (hit) return hit.t;
  }
  const base = baseSubject(subject);
  if (!base || base === subject.trim().toLowerCase()) return null; // only a "Re:" subject joins by subject
  const since = new Date(Date.now() - 60 * 86400_000);
  const rows = await db.select({ t: mailMessages.threadId, s: mailMessages.subject, from: mailMessages.fromAddress, to: mailMessages.toAddresses })
    .from(mailMessages)
    .where(and(eq(mailMessages.mailbox, mailbox), gte(mailMessages.receivedAt, since)))
    .orderBy(desc(mailMessages.receivedAt)).limit(200);
  const who = counterpart.toLowerCase();
  const hit = rows.find((r) => baseSubject(r.s) === base && (r.from.toLowerCase() === who || (r.to ?? []).some((a) => a.address?.toLowerCase() === who)));
  return hit?.t ?? null;
}

const addr = (list: { address?: string; name?: string }[] | undefined): MailAddress[] =>
  (list ?? []).filter((a) => a?.address).slice(0, 100).map((a) => ({ address: String(a.address).toLowerCase(), ...(a.name ? { name: oneLine(a.name).slice(0, 200) } : {}) }));

/** Stores one incoming message. Returns false when it was already stored (Email Routing can retry). */
export async function storeIncoming(raw: ArrayBuffer, envelope: { from: string; to: string }): Promise<boolean> {
  const mailbox = envelope.to.toLowerCase();
  const parsed = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer' } as any);
  const messageId = clip(parsed.messageId?.trim(), 998) || null;

  if (messageId) {
    const [dupe] = await db.select({ id: mailMessages.id }).from(mailMessages)
      .where(and(eq(mailMessages.mailbox, mailbox), eq(mailMessages.messageId, messageId))).limit(1);
    if (dupe) return false;
  }

  const refs = (parsed.references ?? '').split(/\s+/).filter((r) => r.startsWith('<')).slice(-50);
  const inReplyTo = clip(parsed.inReplyTo?.trim(), 998);
  const fromAddress = (parsed.from?.address || envelope.from || 'unknown').toLowerCase();
  const subject = oneLine(parsed.subject).slice(0, 998);
  const thread = (await findThread(mailbox, [inReplyTo ?? '', ...refs], subject, fromAddress)) ?? refs[0] ?? inReplyTo ?? messageId ?? `<${crypto.randomUUID()}@${MAIL_DOMAIN}>`;

  let kept = 0;
  const files = (parsed.attachments ?? []).filter((a) => {
    const size = (a.content as ArrayBuffer).byteLength;
    if (size > MAX_ATTACHMENT || kept + size > MAX_ATTACHMENTS_TOTAL) return false;
    kept += size;
    return true;
  });
  const dropped = (parsed.attachments?.length ?? 0) - files.length;

  const text = clip(parsed.text, MAX_BODY);
  const html = clip(parsed.html, MAX_BODY);
  const replyTo = parsed.replyTo?.[0]?.address?.toLowerCase() ?? null;

  const [row] = await db.insert(mailMessages).values({
    mailbox,
    folder: 'inbox',
    direction: 'in',
    messageId,
    inReplyTo,
    refs,
    threadId: thread,
    fromAddress,
    fromName: parsed.from?.name ? oneLine(parsed.from.name).slice(0, 200) : null,
    toAddresses: addr(parsed.to as any),
    ccAddresses: addr(parsed.cc as any),
    replyTo,
    subject,
    snippet: snippetOf(text, html),
    bodyText: dropped ? `${text ?? ''}\n\n[${dropped} attachment(s) were too large to keep. Ask the sender to share them another way.]` : text,
    bodyHtml: html,
    hasAttachments: files.some((f) => f.disposition !== 'inline'),
    sizeBytes: raw.byteLength,
    receivedAt: parsed.date && !Number.isNaN(Date.parse(parsed.date)) && Date.parse(parsed.date) < Date.now() + 86400_000 ? new Date(parsed.date) : new Date(),
  }).returning({ id: mailMessages.id });

  for (const f of files) {
    await db.insert(mailAttachments).values({
      messageId: row.id,
      filename: oneLine(f.filename || 'attachment').slice(0, 255) || 'attachment',
      contentType: oneLine(f.mimeType || 'application/octet-stream').slice(0, 255),
      sizeBytes: (f.content as ArrayBuffer).byteLength,
      contentId: f.contentId ? f.contentId.replace(/^<|>$/g, '').slice(0, 255) : null,
      isInline: f.disposition === 'inline',
      data: new Uint8Array(f.content as ArrayBuffer),
    });
  }
  return true;
}

export type OutgoingAttachment = { filename: string; type: string; contentBase64: string };
export type Outgoing = {
  mailbox: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  replyToMessageId?: string; // our row id of the message being answered
  attachments?: OutgoingAttachment[];
  sentBy: string;
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text to a simple, readable HTML body (links kept clickable). */
export function textToHtml(text: string): string {
  const body = esc(text)
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1">$1</a>')
    .split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px">${p.replace(/\n/g, '<br>')}</p>`).join('');
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1f2328">${body}</div>`;
}

export class MailError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Sends through Resend and stores the result in Sent. Returns the stored row id. */
export async function sendMail(m: Outgoing): Promise<{ id: string; status: 'sent' | 'failed'; error?: string }> {
  const key = setting('RESEND_API_KEY');
  if (!key) throw new MailError('Sending is not set up yet. Add the Resend API key to the website settings.', 503);
  const mailbox = m.mailbox.toLowerCase();
  if (!mailboxes().includes(mailbox)) throw new MailError('You can only send from a team mailbox.');

  let parent: typeof mailMessages.$inferSelect | undefined;
  if (m.replyToMessageId) {
    [parent] = await db.select().from(mailMessages).where(eq(mailMessages.id, m.replyToMessageId)).limit(1);
    if (!parent) throw new MailError('The message you are replying to no longer exists.', 404);
  }

  const messageId = `<${crypto.randomUUID()}@${MAIL_DOMAIN}>`;
  const refs = parent ? [...(parent.refs ?? []), ...(parent.messageId ? [parent.messageId] : [])].slice(-50) : [];
  const threadId = parent?.threadId ?? messageId;
  const html = brandedHtml(m.text, m.subject);
  const text = m.text;
  const files = m.attachments ?? [];

  const [row] = await db.insert(mailMessages).values({
    mailbox,
    folder: 'sent',
    direction: 'out',
    messageId,
    inReplyTo: parent?.messageId ?? null,
    refs,
    threadId,
    fromAddress: mailbox,
    fromName: mailboxName(mailbox),
    toAddresses: m.to.map((address) => ({ address })),
    ccAddresses: (m.cc ?? []).map((address) => ({ address })),
    subject: m.subject,
    snippet: snippetOf(text, null),
    bodyText: text,
    bodyHtml: html,
    hasAttachments: files.length > 0,
    isRead: true,
    status: 'sending',
    sentBy: m.sentBy,
  }).returning({ id: mailMessages.id });

  for (const f of files) {
    const bytes = Uint8Array.from(atob(f.contentBase64), (c) => c.charCodeAt(0));
    await db.insert(mailAttachments).values({ messageId: row.id, filename: f.filename, contentType: f.type || 'application/octet-stream', sizeBytes: bytes.byteLength, data: bytes });
  }

  const headers: Record<string, string> = { 'Message-ID': messageId };
  if (parent?.messageId) {
    headers['In-Reply-To'] = parent.messageId;
    headers['References'] = refs.join(' ');
  }

  let status: 'sent' | 'failed' = 'failed';
  let error: string | undefined;
  let providerId: string | null = null;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': row.id },
      body: JSON.stringify({
        from: `${mailboxName(mailbox)} <${mailbox}>`,
        to: m.to,
        ...(m.cc?.length ? { cc: m.cc } : {}),
        ...(m.bcc?.length ? { bcc: m.bcc } : {}),
        reply_to: mailbox,
        subject: m.subject,
        text,
        html,
        headers,
        ...(files.length ? { attachments: files.map((f) => ({ filename: f.filename, content: f.contentBase64, content_type: f.type })) } : {}),
      }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (res.ok && data?.id) {
      status = 'sent';
      providerId = String(data.id);
    } else {
      error = typeof data?.message === 'string' ? data.message.slice(0, 300) : `The mail service answered ${res.status}.`;
    }
  } catch {
    error = 'Could not reach the mail service. Try again.';
  }

  await db.update(mailMessages).set({ status, providerId, error: error ?? null, updatedAt: new Date() }).where(eq(mailMessages.id, row.id));
  return { id: row.id, status, error };
}

/** Unread count per mailbox's inbox, for badges. */
export async function unreadCount(): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(mailMessages)
    .where(and(eq(mailMessages.folder, 'inbox'), eq(mailMessages.isRead, false), inArray(mailMessages.mailbox, mailboxes())));
  return Number(r?.n ?? 0);
}

/** True when the mailbox tables have not been created yet (the migration has not run). */
export const notReady = (e: unknown): boolean => {
  const err = e as any;
  if (!err) return false;
  if (err.code === '42P01' && /mail_/.test(String(err.message))) return true;
  return err.cause && err.cause !== err ? notReady(err.cause) : false;
};
export const setupNeeded = () => json({ error: 'The mailbox is not set up yet.', setup: true }, 503);
