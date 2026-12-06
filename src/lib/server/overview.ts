import { sql } from 'drizzle-orm';
import { db } from '../../db';

/**
 * Everything the admin overview shows, in one read-only pass. Fixed SQL only: nothing here takes user input.
 * Days are counted in India time so "today" matches the team's working day.
 */
const OPEN = sql`('New Inquiry','Under Review','Processing','Estimation in Progress','Quotation Prepared','Quotation Sent','Awaiting Customer Approval','On Hold')`;
const TODAY = sql`(now() at time zone 'Asia/Kolkata')::date`;

const SUMMARY = sql`select
  (select count(*) from web.users)::int as users,
  (select count(*) from web.users where created_at >= now() - interval '30 days')::int as users_30d,
  (select count(*) from web.users where created_at >= now() - interval '60 days' and created_at < now() - interval '30 days')::int as users_prev_30d,
  (select count(*) from web.quotations)::int as requests,
  (select count(*) from web.quotations where quotation_status in ${OPEN})::int as open_requests,
  (select count(*) from web.quotations where quotation_status = 'New Inquiry')::int as new_requests,
  (select count(*) from web.quotations where quotation_status in ('Quotation Prepared','Quotation Sent','Awaiting Customer Approval'))::int as awaiting_customer,
  (select count(*) from web.quotations where quotation_status in ('Approved','In Progress'))::int as in_delivery,
  (select count(*) from web.quotations where quotation_status = 'Completed')::int as completed,
  (select count(*) from web.quotations where created_at >= now() - interval '30 days')::int as requests_30d,
  (select count(*) from web.quotations where created_at >= now() - interval '60 days' and created_at < now() - interval '30 days')::int as requests_prev_30d,
  (select count(*) from web.inquiries where status = 'new')::int as new_enquiries,
  (select count(*) from web.inquiries where created_at >= now() - interval '30 days')::int as enquiries_30d,
  (select count(*) from web.inquiries where created_at >= now() - interval '60 days' and created_at < now() - interval '30 days')::int as enquiries_prev_30d,
  (select coalesce(sum(coalesce(final_quotation_amount, initial_estimated_cost, 0)), 0) from web.quotations
     where quotation_status not in ('Cancelled','Rejected','Completed'))::float8 as pipeline,
  (select coalesce(sum(final_quotation_amount), 0) from web.quotations where payment_status = 'Payment Completed')::float8 as received,
  (select coalesce(sum(final_quotation_amount), 0) from web.quotations where payment_status = 'Partially Paid')::float8 as part_paid`;

const SERIES = sql`select to_char(d, 'YYYY-MM-DD') as day,
  (select count(*) from web.quotations q where (q.created_at at time zone 'Asia/Kolkata')::date = d)::int as requests,
  (select count(*) from web.inquiries i where (i.created_at at time zone 'Asia/Kolkata')::date = d)::int as enquiries,
  (select count(*) from web.users u where (u.created_at at time zone 'Asia/Kolkata')::date = d)::int as signups
  from generate_series(${TODAY} - 29, ${TODAY}, interval '1 day') as g(ts), lateral (select g.ts::date as d) x
  order by d`;

const STATUSES = sql`select quotation_status as status, count(*)::int as n from web.quotations group by 1 order by 2 desc`;

const ATTENTION = sql`(
    select 'request' as kind, q.id::text as id, q.quotation_number as ref, q.project_title as title,
      coalesce(nullif(u.full_name, ''), u.email) as who, q.created_at as at,
      coalesce(q.final_quotation_amount, q.initial_estimated_cost)::float8 as amount
    from web.quotations q join web.users u on u.id = q.user_id
    where q.quotation_status = 'New Inquiry' order by q.created_at desc limit 6
  ) union all (
    select 'enquiry', i.id::text, i.reference, coalesce(nullif(i.company, ''), left(i.message, 80)),
      i.name, i.created_at, null::float8
    from web.inquiries i where i.status = 'new' order by i.created_at desc limit 6
  ) order by at desc limit 8`;

const RECENT = sql`select q.id::text as id, q.quotation_number as ref, q.project_title as title, q.quotation_status as status,
    q.payment_status as payment, q.project_progress as progress,
    coalesce(q.final_quotation_amount, q.initial_estimated_cost)::float8 as amount, q.final_quotation_amount is not null as final,
    coalesce(q.updated_at, q.created_at) as at, coalesce(nullif(u.full_name, ''), u.email) as who, u.email
  from web.quotations q join web.users u on u.id = q.user_id
  order by coalesce(q.updated_at, q.created_at) desc limit 8`;

const SIGNUPS = sql`select u.id::text as id, coalesce(nullif(u.full_name, ''), split_part(u.email, '@', 1)) as name, u.email, u.avatar_url as avatar,
    u.role, u.created_at as at,
    (select count(*) from web.quotations q where q.user_id = u.id)::int as requests
  from web.users u order by u.created_at desc limit 6`;

const ACTIVITY = sql`(
    select 'admin' as kind, a.admin_email as who, a.action as action, a.description as text, a.created_at as at
    from web.admin_activity_logs a order by a.created_at desc limit 10
  ) union all (
    select 'customer', coalesce(nullif(u.full_name, ''), u.email), l.activity_type, l.description, l.created_at
    from web.activity_logs l left join web.users u on u.id = l.user_id order by l.created_at desc limit 10
  ) order by at desc limit 10`;

const rowsOf = (result: any): any[] => (Array.isArray(result) ? result : result?.rows ?? []);
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? new Date(String(v)).toISOString() : null);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export type Overview = Awaited<ReturnType<typeof loadOverview>>;

export async function loadOverview() {
  const [summary, series, statuses, attention, recent, signups, activity] = await Promise.all(
    [SUMMARY, SERIES, STATUSES, ATTENTION, RECENT, SIGNUPS, ACTIVITY].map((q) => db.execute(q).then(rowsOf)),
  );
  const s = summary[0] ?? {};
  return {
    generatedAt: new Date().toISOString(),
    summary: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number(v ?? 0)])) as Record<string, number>,
    series: series.map((r) => ({ day: String(r.day), requests: Number(r.requests), enquiries: Number(r.enquiries), signups: Number(r.signups) })),
    statuses: statuses.map((r) => ({ status: String(r.status), n: Number(r.n) })),
    attention: attention.map((r) => ({ kind: r.kind as 'request' | 'enquiry', id: String(r.id), ref: String(r.ref), title: String(r.title ?? ''), who: String(r.who ?? ''), at: iso(r.at), amount: num(r.amount) })),
    recent: recent.map((r) => ({ id: String(r.id), ref: String(r.ref), title: String(r.title ?? ''), status: String(r.status), payment: String(r.payment ?? ''),
      progress: Number(r.progress ?? 0), amount: num(r.amount), final: Boolean(r.final), at: iso(r.at), who: String(r.who ?? ''), email: String(r.email ?? '') })),
    signups: signups.map((r) => ({ id: String(r.id), name: String(r.name ?? ''), email: String(r.email ?? ''), avatar: String(r.avatar ?? ''), role: String(r.role ?? 'customer'),
      at: iso(r.at), requests: Number(r.requests ?? 0) })),
    activity: activity.map((r) => ({ kind: r.kind as 'admin' | 'customer', who: String(r.who ?? ''), action: String(r.action ?? ''), text: String(r.text ?? ''), at: iso(r.at) })),
  };
}
