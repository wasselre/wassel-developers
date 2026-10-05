import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const file = readdirSync('supabase/migrations').find(n => n.endsWith('_alkhoyool_sales_operating_model.sql'));
if (!file) throw new Error('Create the migration with the Supabase CLI first.');
const catalog = JSON.parse(readFileSync('config/sales-catalog.json', 'utf8'));
const policy = { hot_lead_minutes: 5, whatsapp_wait_hours: 24, whatsapp_escalation_days: 5, after_visit_attempt_cap: 3, no_show_hours: 24, unknown_project: 'any_available', cancelled_tasks_count: true };
// Catalog must exist before any new record starts the trigger pipeline.
const sql = readFileSync('supabase/sales-engine.sql','utf8');
const boundary = 'CREATE FUNCTION alkhoyool_private.sales_actor()';
const insert = `INSERT INTO public.alk_sales_policy(id,config,catalog) VALUES(true,$policy$${JSON.stringify(policy)}$policy$::jsonb,$catalog$${JSON.stringify(catalog)}$catalog$::jsonb);\n\n`;
writeFileSync('supabase/migrations/'+file, '-- Prepared for coordinated review; not applied to shared resources.\nBEGIN;\n'+sql.replace(boundary,insert+boundary)+'\nCOMMIT;\n');
console.log(file);
