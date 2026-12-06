import type { APIRoute } from 'astro';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../../db';
import { getAdminSession } from '../../../lib/admin-auth';
import { fail, json } from '../../../lib/server/http';

export const prerender = false;

/**
 * Read-only view of the shared AscelStack workspace (the same data the desktop app works on).
 * Every query is fixed here: the browser only picks a view name from this list, so nothing it sends reaches SQL
 * except the bound search text and page number.
 */
const LIMIT = 25;
type View = { label: string; query: (like: string | null, offset: number) => SQL; count: (like: string | null) => SQL };

const VIEWS: Record<string, View> = {
  leads: {
    label: 'Leads',
    count: (like) => sql`select count(*)::int as n from public.ascel_leads l where ${like}::text is null or l.company ilike ${like} or l.contact ilike ${like} or l.email ilike ${like}`,
    query: (like, offset) => sql`
      select l.id, l.company, l.contact, l.email, l.phone, l.city, l.source, l.service, l.stage, l.score,
             l.value_paise, l.next_follow_up, l.created_at, m.display_name as owner
      from public.ascel_leads l left join public.ascel_members m on m.id = l.owner_id
      where ${like}::text is null or l.company ilike ${like} or l.contact ilike ${like} or l.email ilike ${like}
      order by l.created_at desc limit ${LIMIT} offset ${offset}`,
  },
  customers: {
    label: 'Customers',
    count: (like) => sql`select count(*)::int as n from public.ascel_customers c where ${like}::text is null or c.name ilike ${like} or c.email ilike ${like}`,
    query: (like, offset) => sql`
      select c.id, c.name, c.contact, c.email, c.phone, c.city, c.gstin, c.status, c.services, c.created_at
      from public.ascel_customers c
      where ${like}::text is null or c.name ilike ${like} or c.email ilike ${like}
      order by c.created_at desc limit ${LIMIT} offset ${offset}`,
  },
  quotations: {
    label: 'Quotations',
    count: (like) => sql`select count(*)::int as n from public.ascel_quotations q join public.ascel_customers c on c.id = q.customer_id where ${like}::text is null or q.number ilike ${like} or c.name ilike ${like}`,
    query: (like, offset) => sql`
      select q.id, q.number, c.name as customer, q.status, q.issued_on, q.valid_until, q.total_paise, q.revision, q.created_at
      from public.ascel_quotations q join public.ascel_customers c on c.id = q.customer_id
      where ${like}::text is null or q.number ilike ${like} or c.name ilike ${like}
      order by q.created_at desc limit ${LIMIT} offset ${offset}`,
  },
  invoices: {
    label: 'Invoices',
    count: (like) => sql`select count(*)::int as n from public.ascel_invoices i join public.ascel_customers c on c.id = i.customer_id where ${like}::text is null or i.number ilike ${like} or c.name ilike ${like}`,
    query: (like, offset) => sql`
      select i.id, i.number, c.name as customer, i.status, i.issued_on, i.due_on, i.total_paise,
             coalesce((select sum(p.amount_paise) from public.ascel_payments p where p.invoice_id = i.id), 0)::bigint as paid_paise, i.created_at
      from public.ascel_invoices i join public.ascel_customers c on c.id = i.customer_id
      where ${like}::text is null or i.number ilike ${like} or c.name ilike ${like}
      order by i.created_at desc limit ${LIMIT} offset ${offset}`,
  },
  projects: {
    label: 'Projects',
    count: (like) => sql`select count(*)::int as n from public.ascel_projects p where ${like}::text is null or p.name ilike ${like} or p.team ilike ${like}`,
    query: (like, offset) => sql`
      select p.id, p.name, p.team, p.status, p.due_date, p.created_at,
             (select count(*) from public.ascel_tasks t where t.project_id = p.id)::int as tasks,
             (select count(*) from public.ascel_tasks t where t.project_id = p.id and t.status = 'Done')::int as done
      from public.ascel_projects p
      where ${like}::text is null or p.name ilike ${like} or p.team ilike ${like}
      order by p.created_at desc limit ${LIMIT} offset ${offset}`,
  },
  tasks: {
    label: 'Tasks',
    count: (like) => sql`select count(*)::int as n from public.ascel_tasks t where ${like}::text is null or t.title ilike ${like} or t.number ilike ${like}`,
    query: (like, offset) => sql`
      select t.id, t.number, t.title, t.status, t.priority, t.due_on, m.display_name as assignee, p.name as project, t.created_at
      from public.ascel_tasks t left join public.ascel_members m on m.id = t.assignee_id left join public.ascel_projects p on p.id = t.project_id
      where ${like}::text is null or t.title ilike ${like} or t.number ilike ${like}
      order by t.created_at desc limit ${LIMIT} offset ${offset}`,
  },
  expenses: {
    label: 'Expenses',
    count: (like) => sql`select count(*)::int as n from public.ascel_expenses e where ${like}::text is null or e.vendor ilike ${like} or e.category ilike ${like}`,
    query: (like, offset) => sql`
      select e.id, e.spent_on, e.category, e.vendor, e.amount_paise, e.status, e.recurring, e.created_at
      from public.ascel_expenses e
      where ${like}::text is null or e.vendor ilike ${like} or e.category ilike ${like}
      order by e.spent_on desc, e.created_at desc limit ${LIMIT} offset ${offset}`,
  },
};

const SUMMARY = sql`
  select
    (select count(*) from public.ascel_leads)::int as leads,
    (select count(*) from public.ascel_leads where stage not in ('Converted', 'Lost'))::int as open_leads,
    (select count(*) from public.ascel_leads where source = 'Website' and created_at > now() - interval '30 days')::int as web_leads_30d,
    (select count(*) from public.ascel_customers)::int as customers,
    (select count(*) from public.ascel_quotations where status in ('Draft', 'Pending Approval', 'Approved', 'Sent'))::int as open_quotations,
    (select coalesce(sum(total_paise), 0) from public.ascel_invoices where status = 'Issued')::bigint as invoiced_paise,
    (select coalesce(sum(amount_paise), 0) from public.ascel_payments)::bigint as received_paise,
    (select count(*) from public.ascel_projects where status <> 'Completed')::int as active_projects,
    (select count(*) from public.ascel_tasks where status <> 'Done')::int as open_tasks`;

const rowsOf = (result: any): any[] => (Array.isArray(result) ? result : result?.rows ?? []);

export const GET: APIRoute = async (context) => {
  const session = await getAdminSession(context);
  if (!session) return fail(401, 'Unauthorized');
  const name = context.url.searchParams.get('view') ?? 'leads';
  const view = Object.hasOwn(VIEWS, name) ? VIEWS[name] : null;
  if (!view) return fail(400, 'Unknown view.');
  const q = (context.url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const page = Math.max(1, Math.min(1000, parseInt(context.url.searchParams.get('page') ?? '1', 10) || 1));
  try {
    const [summary, count, rows] = await Promise.all([
      db.execute(SUMMARY),
      db.execute(view.count(like)),
      db.execute(view.query(like, (page - 1) * LIMIT)),
    ]);
    const total = Number(rowsOf(count)[0]?.n ?? 0);
    const normalise = (r: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]));
    return json({
      view: name,
      summary: normalise(rowsOf(summary)[0] ?? {}),
      rows: rowsOf(rows).map(normalise),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / LIMIT)),
    });
  } catch {
    return fail(500, 'Could not load workspace data.');
  }
};
