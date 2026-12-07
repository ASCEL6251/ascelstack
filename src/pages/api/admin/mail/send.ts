import type { APIRoute } from 'astro';
import { fail, json, readJson } from '../../../../lib/server/http';
import { mailActor } from '../../../../lib/server/mail-auth';
import { isAddress, mailboxes, MailError, notReady, sendMail, setupNeeded, type OutgoingAttachment } from '../../../../lib/server/mail';
import { logAdminAction } from '../../../../lib/admin-auth';

export const prerender = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILES = 10;
const MAX_TOTAL = 10 * 1024 * 1024; // decoded bytes across all files

const list = (v: unknown): string[] => {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]/) : [];
  return [...new Set(raw.map((s) => String(s).trim().toLowerCase()).filter(Boolean))];
};

/**
 * Send a message: { from, to, cc?, bcc?, subject, text, replyToMessageId?, attachments?: [{ filename, type, contentBase64 }] }
 */
export const POST: APIRoute = async (context) => {
  const actor = await mailActor(context, true);
  if (!actor) return fail(401, 'Unauthorized');
  const body = (await readJson(context.request, 15 * 1024 * 1024)) as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object') return fail(400, 'Invalid request (attachments may be too large).');

  const from = String(body.from ?? mailboxes()[0]).trim().toLowerCase();
  const to = list(body.to), cc = list(body.cc), bcc = list(body.bcc);
  const bad = [...to, ...cc, ...bcc].find((a) => !isAddress(a));
  if (bad) return fail(400, `"${bad.slice(0, 80)}" is not a valid email address.`);
  if (!to.length) return fail(400, 'Add at least one recipient.');
  if (to.length + cc.length + bcc.length > 50) return fail(400, 'Up to 50 recipients per message.');
  const subject = String(body.subject ?? '').replace(/[\r\n\u0000-\u001f]+/g, ' ').trim().slice(0, 300);
  if (!subject) return fail(400, 'Add a subject.');
  const text = String(body.text ?? '').replace(/\r\n/g, '\n').slice(0, 100_000);
  if (!text.trim()) return fail(400, 'Write a message.');
  const replyTo = typeof body.replyToMessageId === 'string' && UUID.test(body.replyToMessageId) ? body.replyToMessageId : undefined;

  const files: OutgoingAttachment[] = [];
  let total = 0;
  for (const f of (Array.isArray(body.attachments) ? body.attachments : []).slice(0, MAX_FILES + 1)) {
    if (files.length >= MAX_FILES) return fail(400, `Up to ${MAX_FILES} attachments.`);
    const filename = String((f as any)?.filename ?? '').replace(/[\\/\r\n\u0000-\u001f"]+/g, '_').trim().slice(0, 200);
    const type = String((f as any)?.type ?? 'application/octet-stream').replace(/[^\w.+\-/]/g, '').slice(0, 120) || 'application/octet-stream';
    const contentBase64 = String((f as any)?.contentBase64 ?? '');
    if (!filename || !/^[A-Za-z0-9+/]+=*$/.test(contentBase64)) return fail(400, 'An attachment could not be read.');
    total += Math.floor(contentBase64.length * 3 / 4);
    if (total > MAX_TOTAL) return fail(400, 'Attachments can be up to 10 MB in total.');
    files.push({ filename, type, contentBase64 });
  }

  try {
    const result = await sendMail({ mailbox: from, to, cc, bcc, subject, text, replyToMessageId: replyTo, attachments: files, sentBy: actor.email });
    await logAdminAction({
      adminEmail: actor.email, action: result.status === 'sent' ? 'mail_sent' : 'mail_failed', targetType: 'system', targetId: result.id,
      description: `${result.status === 'sent' ? 'Sent' : 'Failed to send'} email from ${from} to ${to.length + cc.length + bcc.length} recipient(s)`,
      details: { subject: subject.slice(0, 120), via: actor.via },
    });
    if (result.status === 'failed') return json({ error: result.error || 'The message could not be sent.', id: result.id }, 502);
    return json({ ok: true, id: result.id });
  } catch (e) {
    if (e instanceof MailError) return fail(e.status, e.message);
    if (notReady(e)) return setupNeeded();
    console.error('mail send failed', e);
    return fail(500, 'The message could not be sent.');
  }
};
