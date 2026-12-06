import type { APIRoute } from 'astro';
import { db } from '../../../db';
import { getAdminSession } from '../../../lib/admin-auth';
import { sql } from 'drizzle-orm';

export const prerender = false;

export const GET: APIRoute = async (context) => {
  try {
    const session = await getAdminSession(context);
    if (!session) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const acceptsSSE = context.request.headers.get('accept')?.includes('text/event-stream');

    // 1. Latest change across everything the admin panel shows: requests, customers, enquiries and agreements.
    const result: any = await db.execute(sql`select
      (select max(updated_at) from web.quotations)::text as q,
      (select count(*) from web.quotations)::int as qn,
      (select max(created_at) from web.users)::text as u,
      (select count(*) from web.users)::int as un,
      (select max(created_at) from web.quotation_history)::text as h,
      (select max(greatest(created_at, updated_at)) from web.inquiries)::text as i,
      (select count(*) from web.inquiries)::int as inq,
      (select max(updated_at) from web.agreements)::text as a`);
    const row = (Array.isArray(result) ? result : result?.rows ?? [])[0] ?? {};
    const latestState = { maxQuotationUpdate: row.q ?? null, maxUserCreation: row.u ?? null, maxHistoryCreation: row.h ?? null, quotationCount: Number(row.qn ?? 0) };
    const userCount = Number(row.un ?? 0);
    const versionHash = [row.q, row.qn, row.u, row.un, row.h, row.i, row.inq, row.a].map((v) => v ?? '').join('_');

    // If client asks for Server-Sent Events (SSE) stream
    if (acceptsSSE) {
      const stream = new ReadableStream({
        async start(controller) {
          const encoder = new TextEncoder();
          const sendEvent = (event: string, data: any) => {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          };

          // Initial connection handshake
          sendEvent('connected', {
            versionHash,
            timestamp: new Date().toISOString(),
          });

          // Send current state
          sendEvent('sync', {
            versionHash,
            quotationCount: latestState.quotationCount,
            userCount,
            lastUpdated: latestState.maxQuotationUpdate,
          });

          // Cloudflare serverless handlers keep streams active during the request lifecycle
          controller.close();
        },
      });

      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
        },
      });
    }

    // JSON response for polling / delta check
    return new Response(
      JSON.stringify({
        versionHash,
        timestamp: new Date().toISOString(),
        quotationCount: latestState.quotationCount,
        userCount,
        latestQuotationUpdate: latestState.maxQuotationUpdate,
        latestUserCreation: latestState.maxUserCreation,
        latestHistory: latestState.maxHistoryCreation,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
        },
      }
    );
  } catch (error: any) {
    console.error('API /api/admin/sync error:', error);
    return new Response(
      JSON.stringify({ error: 'Real-time synchronization check failed' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
