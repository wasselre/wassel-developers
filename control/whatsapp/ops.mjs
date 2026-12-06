import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { completeOperatorStep } from './lineService/index.mjs';
import { assistedChecklist, targetStateForStep } from './lineService/checklist.mjs';
import { redact } from './lib/security.mjs';

const PENDING_ORDERS_SQL = `SELECT id, order_id, action, payload, created_at, attempts, last_error
FROM public.app_whatsapp_line_order_outbox
WHERE delivered_at IS NULL AND payload->>'company_slug' = $1
ORDER BY created_at, id`;
// After an import the company row is marked delivered, so it stops showing as pending.
const MARK_IMPORTED_SQL = `SELECT public.app_whatsapp_line_order_outbox_attempt($1, true, NULL) AS marked`;
const SLUG = /^[a-z][a-z0-9-]{1,30}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function formatTable(rows) {
  const safe = rows.map(row => redact(row));
  const columns = [...new Set(safe.flatMap(row => Object.keys(row)))];
  if (columns.length === 0) return '(no rows)';
  const value = item => typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item ?? '');
  const widths = columns.map(column => Math.max(column.length, ...safe.map(row => value(row[column]).length)));
  const line = row => columns.map((column, index) => value(row[column]).padEnd(widths[index])).join('  ').trimEnd();
  return [line(Object.fromEntries(columns.map(column => [column, column]))), ...safe.map(line)].join('\n');
}

async function pendingOrders({ slug, importRows, db, companySql, output, company }) {
  if (!SLUG.test(slug)) throw new Error('A valid company slug is required');
  if (typeof companySql !== 'function') {
    const result = { dryRun: true, slug, import: importRows, query: PENDING_ORDERS_SQL };
    output(JSON.stringify(result));
    return result;
  }
  const answer = await companySql(PENDING_ORDERS_SQL, [slug]);
  const rows = Array.isArray(answer) ? answer : answer?.rows ?? [];
  if (!importRows) {
    output(formatTable(rows));
    return rows;
  }
  if (!db?.query) throw new Error('A control database client is required for --import');
  const importIntoControl = async client => {
    const imported = [];
    for (const row of rows) {
      const payload = row.payload ?? {};
      if (row.action !== 'create' && row.action !== 'cancel') throw new Error('Unknown pending-order action');
      if (!UUID.test(row.order_id ?? '') || payload.order_id !== row.order_id || payload.company_slug !== slug
        || payload.kind !== 'wassel' || !/^\+[1-9][0-9]{7,14}$/.test(payload.phone_e164 ?? '')) {
        throw new Error('Pending-order payload does not match its company, order and phone');
      }
      const params = [
        slug, row.order_id, payload.kind, payload.phone_e164,
        row.action === 'cancel' ? 'cancelled' : 'ordered', row.action === 'cancel' ? 'closed' : 'assisted',
        JSON.stringify(assistedChecklist()), company?.callback_origin ?? `https://${slug}.app.wassel.re`,
        company?.key_secret_name ?? company?.keySecretName ?? null,
      ];
      const query = row.action === 'create'
        ? `INSERT INTO public.wa_line_service_orders(
             company, company_order_id, kind, phone_e164, state, queue, checklist, callback_origin, callback_key_secret_name
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::text::jsonb,$8,$9)
           ON CONFLICT (company, company_order_id) DO NOTHING RETURNING id, state, queue`
        : `INSERT INTO public.wa_line_service_orders(
             company, company_order_id, kind, phone_e164, state, queue, checklist, callback_origin, callback_key_secret_name
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::text::jsonb,$8,$9)
           ON CONFLICT (company, company_order_id) DO UPDATE SET state='cancelled', queue='closed', updated_at=now()
           RETURNING id, state, queue`;
      const result = await client.query(query, params);
      imported.push({ order_id: row.order_id, action: row.action, ...result.rows[0] });
    }
    return imported;
  };
  const imported = typeof db.transaction === 'function' ? await db.transaction(importIntoControl) : await importIntoControl(db);
  // Only after the control rows are committed: a failed mark leaves the row pending, and a
  // repeated import is harmless (ON CONFLICT above).
  for (const row of rows) await companySql(MARK_IMPORTED_SQL, [row.id]);
  const result = { slug, imported };
  output(JSON.stringify(redact(result)));
  return result;
}

export async function runOps({ argv, db, companySql, output = line => console.log(line), actor = 'operator', advanceOrder, advanceOptions, company, companies } = {}) {
  const [command, id, stepWord, stepName, doneWord] = argv;
  if (command === 'pending-orders') {
    const importRows = argv.includes('--import');
    if (argv.includes('--all')) {
      // Every company with ordering switched on (scripts/fleet/whatsapp-ordering.mjs keeps that list).
      const validAll = argv.every((arg, index) => index === 0 || arg === '--import' || arg === '--all');
      if (!validAll) throw new Error('Use pending-orders --all [--import]');
      if (!Array.isArray(companies)) {
        const result = { dryRun: true, all: true, import: importRows, query: PENDING_ORDERS_SQL };
        output(JSON.stringify(result));
        return result;
      }
      const results = [];
      for (const entry of companies) {
        const slug = typeof entry === 'string' ? entry : entry?.slug;
        const sql = typeof entry === 'object' && typeof entry?.companySql === 'function' ? entry.companySql : companySql;
        results.push({ slug, rows: await pendingOrders({ slug, importRows, db, companySql: sql, output, company: typeof entry === 'object' ? entry : company }) });
      }
      return results;
    }
    const slugIndex = argv.indexOf('--slug');
    const validFlags = argv.every((arg, index) => index === 0 || arg === '--import' || arg === '--slug' || index === slugIndex + 1);
    if (slugIndex < 1 || !argv[slugIndex + 1] || !validFlags) throw new Error('Use pending-orders --slug <slug> [--import] | pending-orders --all [--import]');
    return pendingOrders({ slug: argv[slugIndex + 1], importRows, db, companySql, output, company });
  }
  const reads = {
    orders: 'SELECT * FROM public.wa_ops_open_orders()',
    lines: 'SELECT * FROM public.wa_ops_lines()',
    gateways: 'SELECT * FROM public.wa_ops_gateways()',
  };
  if (reads[command]) {
    if (!db?.query) {
      const result = { dryRun: true, query: reads[command] };
      output(JSON.stringify(result));
      return result;
    }
    const result = await db.query(reads[command]);
    output(formatTable(result.rows));
    return result.rows;
  }
  if (command === 'order' && id && stepWord === 'step' && stepName && doneWord === 'done') {
    if (!db?.query) {
      const result = { dryRun: true, orderId: id, step: stepName, nextState: targetStateForStep(stepName) };
      output(JSON.stringify(result));
      return result;
    }
    const result = await completeOperatorStep({ db, orderId: id, step: stepName, actor, advanceOrder, advanceOptions });
    output(JSON.stringify(redact(result)));
    return result;
  }
  throw new Error('Use orders | lines | gateways | pending-orders --slug <slug> [--import] | pending-orders --all [--import] | order <id> step <name> done');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runOps({ argv: process.argv.slice(2), actor: 'cli-dry-run' });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
