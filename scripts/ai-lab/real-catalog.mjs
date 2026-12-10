// Stage 3 harness, part 2 (9 Dec 2026): build the agent's catalogue from the REAL old-CRM projects and units,
// with the agent's own SQL (app_private.wa_agent_catalog) on a throwaway PGlite database with the real migrations.
// Input: records.json (all_projects, our_projects, units records from the old-CRM export, made on this PC).
// Output: catalog.json in the output folder (local only, never in the repo). No AI, no network.
// Run from the repo root: node scripts/ai-lab/real-catalog.mjs <records.json> <out-dir> [--cap]
//   --cap   keep the catalogue's 5,000-unit safety cap (default: report the count, then lift the cap for the test)
import { readFileSync, writeFileSync } from 'node:fs';
import { bootAssistantDatabase } from '../lib/assistant-database.mjs';

const [recordsFile, outDir] = process.argv.slice(2);
const keepCap = process.argv.includes('--cap');
const recs = JSON.parse(readFileSync(recordsFile, 'utf8'));
const ours = new Set(recs.filter(r => r.model === 'our_projects').map(r => r.data.project).filter(Boolean));
const projects = recs.filter(r => r.model === 'all_projects' && ours.has(r.id));
const pid = (x) => typeof x === 'string' ? x : x?.id ?? null;
const units = recs.filter(r => r.model === 'units' && ours.has(pid(r.data.project_id)));

const db = await bootAssistantDatabase('./');
const model = async (name) => (await db.query('select id from models where name=$1', [name])).rows[0].id;
async function load(name, rows) {
  const m = await model(name);
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500).map(r => ({ id: r.id, data: r.data, version: r.version }));
    await db.query(`insert into records(id,model_id,data,version) select (x->>'id')::uuid,$1,x->'data',coalesce((x->>'version')::int,1) from jsonb_array_elements($2::jsonb) x`, [m, JSON.stringify(part)]);
  }
}
// The v2 catalogue migrations sit outside the shared test chain (projectExtrasDatabase.test.ts loads them the same way).
const { readdirSync } = await import('node:fs');
await db.exec(`CREATE TABLE IF NOT EXISTS public.app_project_payment_plans (project_id uuid PRIMARY KEY, plans jsonb NOT NULL DEFAULT '[]', updated_at timestamptz DEFAULT now(), updated_by uuid);
  CREATE TABLE IF NOT EXISTS public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, name text NOT NULL, phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
  CREATE TABLE IF NOT EXISTS public.app_project_messages (project_id uuid PRIMARY KEY, body_ar text, body_en text, file_ids uuid[] NOT NULL DEFAULT '{}', source text, updated_at timestamptz DEFAULT now(), updated_by uuid);`);
for (const suffix of ['_wa_agent_project_extras.sql', '_wa_agent_memory.sql', '_wa_agent_location_view.sql', '_wa_agent_media_plans.sql', '_wa_agent_catalog_real_fields.sql', '_wa_agent_appointments.sql', '_wa_agent_unit_status_offers.sql', '_wa_agent_staff_sends.sql']) {
  const name = readdirSync('./supabase/migrations/').find((n) => n.endsWith(suffix));
  await db.exec(readFileSync('./supabase/migrations/' + name, 'utf8'));
}
// The stock guard allows loads only through the inventory workflow; this throwaway database loads as it does.
await db.exec(`SET app.inventory_action = 'on'`);
await load('all_projects', projects);
await load('units', units);
// The projects' own image files (id, type, bucket, status, category) so photo counts are real.
const want = new Set(projects.flatMap(p => [p.data.main_image, ...(Array.isArray(p.data.project_images) ? p.data.project_images : [])]).filter(Boolean));
await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS primary_category text`);
{ const t = readFileSync(process.argv[4] ?? 'D:/wassel-dammam/crm-data/export/files.csv', 'utf8'); let f = [], v = '', q = false, head = null; const rows = [];
  for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; } else if (c === '"') q = true; else if (c === ',') { f.push(v); v = ''; } else if (c === '\n') { f.push(v); if (!head) head = f; else if (want.has(f[0])) rows.push(f); f = []; v = ''; } else if (c !== '\r') v += c; }
  const col = (n) => head.indexOf(n);
  for (const r of rows) await db.query('insert into files(id,mime_type,storage_bucket,status,primary_category) values($1,$2,$3,$4,$5) on conflict do nothing', [r[col('id')], r[col('mime_type')], r[col('storage_bucket')], r[col('status')], r[col('primary_category')] || null]);
  console.error(`files loaded: ${rows.length} of ${want.size} project image ids`); }
await db.query(`select app_private.wa_agent_enable_all_projects()`);
const enabled = (await db.query(`select count(*)::int n from app_wa_agent_projects where enabled`)).rows[0].n;

const status = {};
for (const u of units) status[u.data.unit_status] = (status[u.data.unit_status] ?? 0) + 1;
let capError = null;
try { await db.query(`select app_private.wa_agent_catalog()`); } catch (e) { capError = e.message; }
if (capError && !keepCap) {
  // Lift the cap only in this throwaway database, to test the tools on the whole real stock.
  const src = (await db.query(`select pg_get_functiondef('app_private.wa_agent_catalog()'::regprocedure) d`)).rows[0].d;
  await db.exec(src.replace('IF n>5000 THEN', 'IF n>50000 THEN'));
}
const catalog = (await db.query(`select app_private.wa_agent_catalog() c`)).rows[0].c;
writeFileSync(`${outDir}/catalog.json`, JSON.stringify(catalog));
const withField = (k) => catalog.units.filter(u => u[k] !== null && u[k] !== undefined && u[k] !== '').length;
console.log(JSON.stringify({
  our_projects: ours.size, projects_loaded: projects.length, enabled, units_loaded: units.length, unit_status: status,
  cap: capError ? `REFUSED: ${capError}` : 'within the cap',
  catalog: { projects: catalog.projects.length, units: catalog.units.length, unavailable_units: Object.entries((catalog.unavailable_units ?? []).reduce((a, u) => ({ ...a, [u.status]: (a[u.status] ?? 0) + 1 }), {})),
    units_with: Object.fromEntries(['price', 'area', 'bedrooms', 'type', 'floor', 'view', 'facing', 'has_plan', 'code'].map(k => [k, withField(k)])),
    projects_with: Object.fromEntries(['city', 'district', 'readiness', 'handover', 'location_link', 'payment_plans', 'media'].map(k => [k, catalog.projects.filter(p => Array.isArray(p[k]) ? p[k].length : p[k]).length])),
    json_mb: +(JSON.stringify(catalog).length / 1e6).toFixed(2) },
}, null, 1));
