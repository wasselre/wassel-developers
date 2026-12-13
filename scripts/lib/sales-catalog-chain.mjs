// What the migrations do to the sales catalog (app_sales_policy.catalog) after the point where the Sales test
// chains stop (20261010200200). The tests run these statements, taken from the migrations themselves, on the chain's
// catalog and expect config/sales-catalog.json exactly. So the file, config.ts and the database cannot drift apart
// unseen, as they did between October and December 2026.
import { readFileSync, readdirSync } from 'node:fs';

const DIR = 'supabase/migrations/';
const LAST_IN_CHAIN = '20261010200200';

const block = (tag) => (sql) => sql.match(new RegExp(`DO \\$${tag}\\$[\\s\\S]*?END \\$${tag}\\$;`))?.[0];
const updates = (sql) => sql.match(/^UPDATE public\.app_sales_policy SET catalog[\s\S]*?;$/gm)?.join('\n');
const oneType = (sql) => [JSON.parse(sql.match(/\$type\$(\{[\s\S]*?\})\$type\$/)[1])];
const neutral = (sql) => sql.match(/CREATE (?:OR REPLACE )?FUNCTION pg_temp\.neutral[\s\S]*?\$\$;/)?.[0];

/** In order: the statements that change the catalog, and the follow-up types they add. */
const STEPS = [
  { name: '_manychat_signals.sql', sql: updates, types: (sql) => JSON.parse(sql.match(/\$types\$(\[[\s\S]*?\])\$types\$/)[1]) },
  { name: '_call_result_task.sql', sql: updates, types: oneType },
  { name: '_appointment_noshow_next_day.sql', sql: block('catalog') },
  { name: '_rebook_from_calls.sql', sql: block('catalog') },
  { name: '_no_answer_visible.sql', sql: block('catalog') },
  { name: '_remove_manychat.sql', sql: updates },
  { name: '_company_profile.sql', sql: (sql) => `${neutral(sql)}\n${updates(sql)}` },
  { name: '_collection_reminders.sql', sql: block('catalog'), types: oneType },
  { name: '_assistant_settings.sql', sql: block('sequence') },
  { name: '_not_interested_lost.sql', sql: block('catalog') },
];
/** Change the catalog only when a manager saves the assistant's settings: nothing for a new company. */
const ON_SAVE_ONLY = ['_assistant_rules.sql'];

const files = () => readdirSync(DIR).filter((name) => name.endsWith('.sql')).sort();
const named = (suffix) => {
  const name = files().find((file) => file.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  return { name, sql: readFileSync(DIR + name, 'utf8') };
};
/** Whether the SQL changes the stored catalog: an UPDATE (with or without a short name for the table) or a new row. */
export const writesCatalog = (sql) =>
  /UPDATE\s+(?:ONLY\s+)?(?:public\.)?app_sales_policy(?:\s+(?:AS\s+)?(?!SET\b)\w+)?\s+SET\s+(?:\w+\s*=[^;]*,\s*)?catalog\b|INSERT\s+INTO\s+(?:public\.)?app_sales_policy\s*\(/i.test(sql);

/** Migrations after the chain that write the catalog and that nobody listed above. It must stay empty. */
export function unlistedCatalogMigrations() {
  const listed = new Set([...STEPS.map((step) => step.name), ...ON_SAVE_ONLY].map((suffix) => named(suffix).name));
  return files().filter((name) => name.slice(0, 14) > LAST_IN_CHAIN && !listed.has(name) && writesCatalog(readFileSync(DIR + name, 'utf8')));
}

/** The follow-up types the later migrations add, as each one wrote them. */
export function laterTypes() {
  return STEPS.flatMap((step) => (step.types ? step.types(named(step.name).sql) : []));
}

/**
 * The catalog after every migration, from the chain's own. Runs in a transaction that is rolled back. The validator is
 * stood in for: it asks for task types these chains do not register, and it changes nothing. The chains test it.
 */
export async function catalogAfterLaterMigrations(db, catalog) {
  await db.exec('BEGIN');
  try {
    await db.exec(`CREATE OR REPLACE FUNCTION app_private.sales_catalog_validate(p jsonb) RETURNS text[] LANGUAGE sql STABLE AS $$ SELECT '{}'::text[] $$;`);
    await db.query('UPDATE public.app_sales_policy SET catalog = $1 WHERE id', [JSON.stringify(catalog)]);
    for (const step of STEPS) {
      const { name, sql } = named(step.name);
      const statements = step.sql(sql);
      if (!statements) throw new Error(`${name}: its catalog statements were not found`);
      try {
        await db.exec(statements);
      } catch (error) {
        throw new Error(`${name}: ${error.message}`, { cause: error });
      }
    }
    return (await db.query('SELECT catalog FROM public.app_sales_policy WHERE id')).rows[0].catalog;
  } finally {
    await db.exec('ROLLBACK');
  }
}

/** Follow-up types by name: the migrations append theirs last, the generator keeps config.ts's order. */
export const byType = (catalog) => ({ ...catalog, followup_types: [...catalog.followup_types].sort((a, b) => (a.type < b.type ? -1 : 1)) });
