/**
 * Emails to clients about their agreement or request, sent by hand from the admin panel.
 *
 * Nothing here sends on its own. An admin opens the "Email client" dialog, which loads a draft written from the
 * record's current state (draftFor*), can edit it, and presses Send. Mail goes out from the support mailbox through
 * Resend (sendMail) and is kept in the inbox's Sent folder.
 *
 * Agreement PDFs are printed from the same /agreements/<token>/print page clients download, with Cloudflare
 * Browser Rendering (the BROWSER binding), so the attachment matches what the client sees.
 */
import puppeteer from '@cloudflare/puppeteer';
import { env as workerEnv } from 'cloudflare:workers';
import { MailError } from './mail';
import type { agreements, quotations } from '../../db';
import type { PaymentSummary } from '../agreement-payments';

export const SITE = 'https://ascelstack.com';
const SIGN_OFF = 'Regards,\nAscelStack Support\nsupport@ascelstack.com';

type Agreement = typeof agreements.$inferSelect;
type Quotation = typeof quotations.$inferSelect;
export type Draft = { to: string; subject: string; text: string; attachPdf: boolean; canAttach: boolean; note?: string };

const firstName = (name: string | null | undefined) => (name || '').trim().split(/\s+/)[0] || 'there';
export function money(n: number | string | null | undefined, currency = 'INR') {
  const v = Number(n) || 0;
  return currency === 'USD'
    ? `$${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
    : `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}
const day = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join('\n\n');

/** File name for the attached agreement, matching the print page's "Save as PDF" name. */
export function agreementFileName(a: Agreement, executed: boolean) {
  const slug = (s: string) => s.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');
  return `${a.agreementNumber}_${slug(a.clientCompany || a.clientName)}_${executed ? 'Signed' : 'Draft'}.pdf`;
}

/** Prints the client's PDF of an agreement. The agreement must already be visible to the client (sent or later). */
export async function renderAgreementPdf(token: string): Promise<Uint8Array> {
  const binding = (workerEnv as any)?.BROWSER;
  if (!binding) throw new MailError('PDF printing is not available here. Send without the attachment, or try from the live site.', 503);
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
  try {
    browser = await puppeteer.launch(binding);
    const page = await browser.newPage();
    const res = await page.goto(`${SITE}/agreements/${encodeURIComponent(token)}/print?pdf=1`, { waitUntil: 'networkidle0', timeout: 30_000 });
    if (!res || !res.ok() || !new URL(page.url()).pathname.endsWith('/print')) throw new Error('print page unavailable');
    await page.evaluate('document.fonts.ready');
    const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
    return pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf);
  } catch (e) {
    if (e instanceof MailError) throw e;
    console.error('[client-mail] PDF render failed', e instanceof Error ? e.message : e);
    throw new MailError('The agreement PDF could not be created. Try again, or send without the attachment.', 502);
  } finally {
    await browser?.close().catch(() => {});
  }
}

export function toBase64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Draft email for an agreement, written from where it stands now. */
export function draftForAgreement(a: Agreement, opts: { pay: PaymentSummary | null; endReason: string }): Draft {
  const hi = `Hello ${firstName(a.clientName)},`;
  const link = `${SITE}/agreements/${a.secureToken}`;
  const total = money(a.totalAmount, a.currency);
  const ref = `${a.title ? toTitle(a.title) : 'Agreement'} ${a.agreementNumber}`;
  const executed = Boolean(a.clientSignedAt && a.providerSignedAt) || a.status === 'signed';
  const base = { to: a.clientEmail, canAttach: true };

  if (a.status === 'cancelled' || a.status === 'expired') {
    const word = a.status === 'cancelled' ? 'cancelled' : 'expired';
    return {
      ...base, attachPdf: false,
      subject: `${a.agreementNumber} has been ${word}`,
      text: join(hi,
        `This is to let you know that ${ref} for ${a.projectName} has been ${word}.`,
        opts.endReason && `Reason: ${opts.endReason}`,
        `You can still view the agreement and its history here:\n${link}`,
        'If you think this is a mistake or would like to discuss it, just reply to this email.',
        SIGN_OFF),
    };
  }
  if (a.status === 'rejected') {
    return {
      ...base, attachPdf: false,
      subject: `About your response to ${a.agreementNumber}`,
      text: join(hi,
        `We have noted that you declined ${ref} for ${a.projectName}.`,
        'If you would like changes to the terms, reply to this email with what you have in mind and we will send a revised agreement.',
        SIGN_OFF),
    };
  }
  if (executed) {
    const p = opts.pay;
    if (p && p.state === 'paid') {
      return {
        ...base, attachPdf: true,
        subject: `Payment received in full for ${a.agreementNumber}`,
        text: join(hi,
          `We have received your payment of ${money(p.received, a.currency)} for ${a.projectName}. ${a.agreementNumber} is now paid in full. Thank you.`,
          'The signed agreement is attached for your records.',
          SIGN_OFF),
      };
    }
    if (p && p.state === 'partial') {
      const last = p.payments.at(-1);
      return {
        ...base, attachPdf: false,
        subject: `Payment received for ${a.agreementNumber}`,
        text: join(hi,
          `Thank you. We have received ${last ? `your payment of ${money(last.amount, a.currency)}${last.paidOn ? ` on ${day(last.paidOn)}` : ''}` : 'your payment'} for ${a.projectName}.`,
          `Received so far: ${money(p.received, a.currency)} of ${total}\nOutstanding: ${money(p.outstanding, a.currency)}`,
          `Your agreement and payment details are here:\n${link}`,
          SIGN_OFF),
      };
    }
    const advance = Number(a.advanceAmount) > 0 ? money(a.advanceAmount, a.currency) : '';
    return {
      ...base, attachPdf: true,
      subject: `${a.agreementNumber} is signed and in force`,
      text: join(hi,
        `${ref} for ${a.projectName} has now been signed by both parties. The signed copy is attached.`,
        `Total: ${total}${advance ? `\nAdvance due to begin work: ${advance}` : ''}`,
        a.paymentSchedule && `Payment schedule: ${a.paymentSchedule}`,
        'Reply to this email if you need our payment details or have any questions.',
        SIGN_OFF),
    };
  }
  if (a.clientSignedAt) {
    return {
      ...base, attachPdf: false,
      subject: `Thank you for signing ${a.agreementNumber}`,
      text: join(hi,
        `Thank you for signing ${ref} for ${a.projectName}. We will countersign it shortly and send you the fully signed copy.`,
        SIGN_OFF),
    };
  }
  // Not yet signed by the client: send it for review and signature.
  const valid = a.validUntil ? `This agreement is open for signature until ${day(a.validUntil)}.` : '';
  return {
    ...base, attachPdf: true,
    note: ['draft', 'pending_review'].includes(a.status) ? 'Sending this also marks the agreement as sent, so the client can open and sign it.' : undefined,
    subject: `Your agreement ${a.agreementNumber} is ready to sign`,
    text: join(hi,
      `Please find attached ${ref} for ${a.projectName}.`,
      `Total: ${total}`,
      `You can review and sign it online here:\n${link}`,
      valid,
      'If you have any questions or would like changes, just reply to this email.',
      SIGN_OFF),
  };
}

const QUOTE_LINES: Record<string, string> = {
  'New Inquiry': 'We have received your request and will review it shortly.',
  'Under Review': 'Our team is reviewing your request.',
  Processing: 'Your request is being processed.',
  'Estimation in Progress': 'We are preparing an estimate for your request.',
  'Quotation Prepared': 'Your quotation is ready.',
  'Quotation Sent': 'Your quotation is ready for your review.',
  'Awaiting Customer Approval': 'Your quotation is waiting for your approval.',
  Approved: 'Your request has been approved.',
  Rejected: 'Unfortunately, we are unable to take on this request.',
  'On Hold': 'Your request is on hold for now.',
  Completed: 'Your project has been completed.',
  Cancelled: 'Your request has been cancelled.',
};
const PAY_LINES: Record<string, string> = {
  'Payment Pending': 'Payment for this request is pending.',
  'Payment Processing': 'We are confirming your payment.',
  'Partially Paid': 'We have received part of your payment. Thank you.',
  'Payment Completed': 'We have received your payment in full. Thank you.',
  'Payment Failed': 'Your payment did not go through. Please try again or reply to this email for help.',
  'Payment Refunded': 'Your payment has been refunded. It may take a few working days to reach your account.',
};

/** Draft email for a request (quotation), written from its current status and payment status. */
export function draftForQuotation(q: Quotation, customer: { email: string; fullName: string | null }): Draft {
  const ref = `${q.quotationNumber} (${q.projectTitle})`;
  const s = q.quotationStatus;
  const p = q.paymentStatus;
  const subject =
    s === 'Cancelled' ? `Your request ${q.quotationNumber} has been cancelled`
    : s === 'Rejected' ? `Update on your request ${q.quotationNumber}`
    : p === 'Payment Completed' ? `Payment received for ${q.quotationNumber}`
    : p === 'Payment Refunded' ? `Refund issued for ${q.quotationNumber}`
    : p === 'Payment Failed' ? `Payment not completed for ${q.quotationNumber}`
    : s === 'Completed' ? `Your project ${q.quotationNumber} is complete`
    : `Update on your request ${q.quotationNumber}: ${s}`;
  const amount = Number(q.finalQuotationAmount) > 0 ? `Quoted amount: ${money(q.finalQuotationAmount, q.currency)}` : '';
  const showAmount = ['Quotation Prepared', 'Quotation Sent', 'Awaiting Customer Approval', 'Approved'].includes(s) || ['Payment Pending', 'Partially Paid'].includes(p);
  return {
    to: customer.email,
    canAttach: false,
    attachPdf: false,
    subject,
    text: join(`Hello ${firstName(customer.fullName)},`,
      `Here is an update on your request ${ref}.`,
      `Status: ${s}\nPayment: ${p}`,
      [QUOTE_LINES[s], p !== 'Not Required' ? PAY_LINES[p] : ''].filter(Boolean).join(' '),
      q.paymentReference && ['Payment Completed', 'Partially Paid', 'Payment Refunded'].includes(p) && `Payment reference: ${q.paymentReference}`,
      showAmount && amount,
      q.customerNotes?.trim() && `Note from our team:\n${q.customerNotes.trim()}`,
      `You can see the full details in your dashboard:\n${SITE}/dashboard`,
      'If you have any questions, just reply to this email.',
      SIGN_OFF),
  };
}

function toTitle(s: string) {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
