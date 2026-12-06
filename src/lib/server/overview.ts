import { sql } from 'drizzle-orm';
import { db } from '../../db';

/**
 * Everything the admin overview shows, in one read-only pass. Fixed SQL only: nothing here takes user input.
 * Days are counted in India time so "today" matches the team's working day.
 */
const OPEN = sql`('New Inquiry','Under Review','Processing','Estimation in Progress','Quotation Prepared','Quotation Sent','Awaiting Customer Approval','On Hold')`;
const TODAY = sql`(now() at time zone 'Asia/Kolkata')::date`;
const AMOUNT = sql.raw(`coalesce(nullif(q.final_quotation_amount, 0), q.initial_estimated_cost, 0)`);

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
  (select coalesce(sum(${AMOUNT}), 0) from web.quotations q
     where q.quotation_status not in ('Cancelled','Rejected','Completed'))::float8 as pipeline,
  (select coalesce(sum(${AMOUNT}), 0) from web.quotations q where q.payment_status = 'Payment Completed')::float8 as received,
  (select coalesce(sum(${AMOUNT}), 0) from web.quotations q where q.payment_status = 'Partially Paid')::float8 as part_paid,
  (select count(*) from web.agreements where status in ('sent','viewed','pending_signature','partially_signed'))::int as agreements_out`;

/** 180 days so the panel can compare any 7/30/90-day range with the one before it. */
const SERIES = sql`with days as (select g::date as d from generate_series(${TODAY} - 179, ${TODAY}, interval '1 day') g),
  rq as (select (q.created_at at time zone 'Asia/Kolkata')::date d, count(*) n, sum(${AMOUNT}) amt from web.quotations q
         where q.created_at >= now() - interval '181 days' group by 1),
  pd as (select (q.updated_at at time zone 'Asia/Kolkata')::date d, sum(${AMOUNT}) amt from web.quotations q
         where q.payment_status = 'Payment Completed' and q.updated_at >= now() - interval '181 days' group by 1),
  en as (select (created_at at time zone 'Asia/Kolkata')::date d, count(*) n from web.inquiries where created_at >= now() - interval '181 days' group by 1),
  su as (select (created_at at time zone 'Asia/Kolkata')::date d, count(*) n from web.users where created_at >= now() - interval '181 days' group by 1)
  select to_char(days.d, 'YYYY-MM-DD') as day, coalesce(rq.n, 0)::int as requests, coalesce(en.n, 0)::int as enquiries,
    coalesce(su.n, 0)::int as signups, coalesce(rq.amt, 0)::float8 as quoted, coalesce(pd.amt, 0)::float8 as paid
  from days left join rq on rq.d = days.d left join pd on pd.d = days.d left join en on en.d = days.d left join su on su.d = days.d
  order by days.d`;

/** When new requests and enquiries arrive: India weekday (1 = Mon) × hour, last 90 days. */
const HEAT = sql`select extract(isodow from t)::int as dow, extract(hour from t)::int as hr, count(*)::int as n from (
    select created_at at time zone 'Asia/Kolkata' as t from web.quotations where created_at >= now() - interval '90 days'
    union all select created_at at time zone 'Asia/Kolkata' from web.inquiries where created_at >= now() - interval '90 days'
  ) x group by 1, 2`;

/** Most requested services, from the priced lines saved on each request. */
const SERVICES = sql`select coalesce(nullif(line->>'name', ''), 'Other') as name, count(*)::int as n
  from web.quotations q, jsonb_array_elements(case when jsonb_typeof(q.pricing_breakdown) = 'array' then q.pricing_breakdown else '[]'::jsonb end) line
  where q.quotation_status not in ('Cancelled') group by 1 order by 2 desc, 1 limit 6`;

/** Value of approved and delivered work, by payment state. */
const PAYMENTS = sql`select q.payment_status as status, count(*)::int as n, coalesce(sum(${AMOUNT}), 0)::float8 as amount
  from web.quotations q where q.quotation_status in ('Approved', 'In Progress', 'Completed') group by 1 order by 3 desc`;

const STATUSES = sql`select quotation_status as status, count(*)::int as n from web.quotations group by 1 order by 2 desc`;

const ATTENTION = sql`(
    select 'request' as kind, q.id::text as id, q.quotation_number as ref, q.project_title as title,
      coalesce(nullif(u.full_name, ''), u.email) as who, q.created_at as at,
      ${AMOUNT}::float8 as amount
    from web.quotations q join web.users u on u.id = q.user_id
    where q.quotation_status = 'New Inquiry' order by q.created_at desc limit 6
  ) union all (
    select 'enquiry', i.id::text, i.reference, coalesce(nullif(i.company, ''), left(i.message, 80)),
      i.name, i.created_at, null::float8
    from web.inquiries i where i.status = 'new' order by i.created_at desc limit 6
  ) order by at desc limit 8`;

const RECENT = sql`select q.id::text as id, q.quotation_number as ref, q.project_title as title, q.quotation_status as status,
    q.payment_status as payment, q.project_progress as progress,
    ${AMOUNT}::float8 as amount, coalesce(q.final_quotation_amount, 0) > 0 as final,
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
  const [summary, series, statuses, attention, recent, signups, activity, heat, services, payments] = await Promise.all(
    [SUMMARY, SERIES, STATUSES, ATTENTION, RECENT, SIGNUPS, ACTIVITY, HEAT, SERVICES, PAYMENTS].map((q) => db.execute(q).then(rowsOf)),
  );
  const s = summary[0] ?? {};
  return {
    generatedAt: new Date().toISOString(),
    summary: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number(v ?? 0)])) as Record<string, number>,
    series: series.map((r) => ({ day: String(r.day), requests: Number(r.requests), enquiries: Number(r.enquiries), signups: Number(r.signups),
      quoted: Number(r.quoted), paid: Number(r.paid) })),
    heat: heat.map((r) => ({ dow: Number(r.dow), hr: Number(r.hr), n: Number(r.n) })),
    services: services.map((r) => ({ name: String(r.name), n: Number(r.n) })),
    payments: payments.map((r) => ({ status: String(r.status), n: Number(r.n), amount: Number(r.amount) })),
    statuses: statuses.map((r) => ({ status: String(r.status), n: Number(r.n) })),
    attention: attention.map((r) => ({ kind: r.kind as 'request' | 'enquiry', id: String(r.id), ref: String(r.ref), title: String(r.title ?? ''), who: String(r.who ?? ''), at: iso(r.at), amount: num(r.amount) })),
    recent: recent.map((r) => ({ id: String(r.id), ref: String(r.ref), title: String(r.title ?? ''), status: String(r.status), payment: String(r.payment ?? ''),
      progress: Number(r.progress ?? 0), amount: num(r.amount), final: Boolean(r.final), at: iso(r.at), who: String(r.who ?? ''), email: String(r.email ?? '') })),
    signups: signups.map((r) => ({ id: String(r.id), name: String(r.name ?? ''), email: String(r.email ?? ''), avatar: String(r.avatar ?? ''), role: String(r.role ?? 'customer'),
      at: iso(r.at), requests: Number(r.requests ?? 0) })),
    activity: activity.map((r) => ({ kind: r.kind as 'admin' | 'customer', who: String(r.who ?? ''), action: String(r.action ?? ''), text: String(r.text ?? ''), at: iso(r.at) })),
  };
}
