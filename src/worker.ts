/**
 * Worker entry: the website (Astro) plus the team mailbox's incoming-mail handler.
 * Cloudflare Email Routing sends mail for support@ascelstack.com to this Worker; see src/lib/server/mail.ts.
 */
import { handle } from '@astrojs/cloudflare/handler';
import { withDatabase } from './db';
import { mailboxes, storeIncoming } from './lib/server/mail';

type EmailMessage = {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(reason: string): void;
  forward(rcptTo: string, headers?: Headers): Promise<unknown>;
};
type Ctx = { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void };

const MAX_RAW = 26 * 1024 * 1024;

export default {
  fetch: handle,

  async email(message: EmailMessage, env: Record<string, unknown>, ctx: Ctx) {
    const to = message.to.toLowerCase();
    const backup = typeof env.MAIL_FORWARD_TO === 'string' ? env.MAIL_FORWARD_TO.trim() : '';
    let stored = false;

    if (mailboxes().includes(to) && message.rawSize <= MAX_RAW) {
      try {
        const raw = await new Response(message.raw).arrayBuffer();
        await withDatabase(async () => {
          await storeIncoming(raw, { from: message.from, to });
          return new Response(null);
        }, (p) => ctx.waitUntil(p));
        stored = true;
      } catch (error) {
        console.error('mail: could not store incoming message', error instanceof Error ? error.message : error);
      }
    }

    // Backup copy. If storing failed and there is no backup, refuse the message so the sender learns it did not arrive.
    if (backup) {
      try {
        await message.forward(backup);
        return;
      } catch (error) {
        console.error('mail: backup forward failed', error instanceof Error ? error.message : error);
      }
    }
    if (!stored) message.setReject('Mailbox temporarily unavailable. Please try again later.');
  },
};
