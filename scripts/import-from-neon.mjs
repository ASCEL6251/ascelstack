// One-time copy of the website data from the old Neon database into the shared AscelStack database (schema "web").
//
//   NEON_URL=... node --env-file=.env scripts/import-from-neon.mjs
//
// Reads WEB_DATABASE_URL (target) from .env and NEON_URL (source) from the environment. Safe to re-run: rows that
// already exist are skipped. Historical quotations and enquiries do not create CRM leads (ascel.importing), but
// every service price is pushed into the workspace service catalogue by the pricing trigger.
import postgres from 'postgres';

const source = process.env.NEON_URL;
const target = process.env.WEB_DATABASE_URL;
if (!source || !target) {
  console.error('Set NEON_URL and WEB_DATABASE_URL.');
  process.exit(1);
}

// Parent tables first so foreign keys are satisfied.
const TABLES = [
  'users', 'businesses', 'services', 'service_pricing', 'company_settings', 'agreement_templates', 'quotations',
  'service_requests', 'quotation_history', 'activity_logs', 'admin_activity_logs', 'agreements', 'agreement_signatures',
  'agreement_audit_logs',
];

const src = postgres(source, { max: 1, ssl: 'require', prepare: false });
const dst = postgres(target, { max: 1, ssl: 'require', prepare: false });

try {
  const counts = {};
  await dst.begin(async (tx) => {
    await tx`select set_config('ascel.importing', 'on', true)`;
    for (const table of TABLES) {
      const [{ rows }] = await src`select coalesce(json_agg(t), '[]'::json)::text as rows from ${src('public.' + table)} t`;
      const n = JSON.parse(rows).length;
      const inserted = await tx`
        insert into ${tx('web.' + table)}
        select * from jsonb_populate_recordset(null::${tx('web.' + table)}, ${rows}::text::jsonb)
        on conflict do nothing
        returning 1`;
      counts[table] = { source: n, inserted: inserted.length };
    }
  });
  console.table(counts);
  const [check] = await dst`select (select count(*) from web.service_pricing)::int as pricing, (select count(*) from public.ascel_services)::int as catalogue`;
  console.log('Pricing rows:', check.pricing, '· Workspace catalogue services:', check.catalogue);
} catch (error) {
  console.error('Import failed and was rolled back:', error.message);
  process.exitCode = 1;
} finally {
  await src.end();
  await dst.end();
}
