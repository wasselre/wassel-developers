#!/usr/bin/env node
/**
 * One Anthropic workspace and key per company (docs/ai-billing.md). Wassel holds the provider
 * accounts; a company never brings its own key.
 *
 *   node scripts/fleet/ai-keys.mjs --slug <slug>             # the workspace, its keys and the limit to set
 *   node scripts/fleet/ai-keys.mjs --slug <slug> --set-key   # read the new key from stdin, store and deploy it
 *   node scripts/fleet/ai-keys.mjs --slug <slug> --limit-set 150  # record the spend limit set in the Console, in dollars
 *
 * The workspace is found or made through the Admin API (ANTHROPIC_ADMIN_KEY) and recorded in
 * .fleet/<slug>.json. Two steps stay with a person in Anthropic's Console, because the Admin API
 * offers neither: making the workspace's API key, and setting its monthly spend limit, which
 * this script works out from the company's ceiling. --set-key then takes the key on stdin (never
 * argv, so it stays out of shell history), checks it belongs to the workspace, saves it in
 * .fleet and sets it on the company's Vercel project as APP_WHATSAPP_ANTHROPIC_KEY. Workers on
 * Fly take the same key as their ANTHROPIC_API_KEY secret when they are deployed. Nothing here
 * prints a key. --limit-set records the limit a person set, so ai-report can say when a raised
 * ceiling needs a higher one (the provider would refuse calls first). Usage errors exit 2.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readOnly } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';
import { readCompanySecrets, writeCompanySecrets } from './lib/project.mjs';
import { companiesFrom, findOrCreateWorkspace, keyMatchesHint, spendLimitUsd, workspaceKeys, workspaceName } from './lib/aiBilling.mjs';

const TEAM = process.env.FLEET_VERCEL_TEAM ?? 'team_3UCVfsGz7gmIizM7AsVfczzW';
const args = process.argv.slice(2);
try {
if (!args.includes('--slug')) { console.error('Pass --slug <slug>.'); process.exit(2); }
const [company] = companiesFrom(args);
// The workspace and spend limit are not secret: they are kept in the company's database too, so the
// page can say where the limit stops AI and any operator's fleet report reads them.
const billingInstalled = async () => {
  const [row] = await readOnly((sql) => runSql(company.ref, sql))("SELECT to_regprocedure('public.app_ai_fleet_position()') IS NOT NULL AS ok");
  return row.ok;
};
const recordInDatabase = async (patch) => {
  if (!(await billingInstalled())) return 'AI billing is not installed on the company yet, so only .fleet has it';
  await runSql(company.ref, `SELECT public.app_ai_billing_configure('${JSON.stringify(patch).replaceAll("'", "''")}'::jsonb)`);
  return 'recorded in the company\'s database too';
};
if (args.includes('--limit-set')) {
  const usd = Number(args[args.indexOf('--limit-set') + 1]);
  if (!(usd > 0)) { console.error('--limit-set takes the monthly spend limit in dollars, as set in the Console.'); process.exit(2); }
  writeCompanySecrets(company.slug, { anthropicSpendLimitUsd: usd, anthropicSpendLimitSetAt: new Date().toISOString() });
  console.log(`${company.slug}: Anthropic spend limit $${usd} recorded in .fleet/${company.slug}.json; ${await recordInDatabase({ provider_limit_usd: usd })}. ai-report compares it with the ceiling.`);
  process.exit(0);
}
const adminKey = process.env.ANTHROPIC_ADMIN_KEY?.trim();
if (!adminKey) { console.error('ANTHROPIC_ADMIN_KEY is not set: the workspace cannot be found or made.'); process.exit(2); }

const { workspace, created } = await findOrCreateWorkspace(adminKey, workspaceName(company));
writeCompanySecrets(company.slug, { anthropicWorkspaceId: workspace.id });
console.log(`${company.slug}: Anthropic workspace ${workspace.id} "${workspace.name}"${created ? ' (made now)' : ''}; ${await recordInDatabase({ provider_workspace_id: workspace.id })}`);

const read = readOnly((sql) => runSql(company.ref, sql));
const [installed] = await read("SELECT to_regprocedure('public.app_ai_fleet_position()') IS NOT NULL AS ok");
const p = installed.ok ? (await read('SELECT public.app_ai_fleet_position() AS p'))[0].p : null;
const limit = p ? spendLimitUsd({ ceilingSar: Number(p.ceiling_sar), usdToSar: Number(p.usd_to_sar), marginPct: Number(p.margin_pct) }) : null;

if (args.includes('--set-key')) {
  const key = readFileSync(0, 'utf8').trim();
  if (!/^sk-ant-api\d{2}-/.test(key)) { console.error('That is not an Anthropic API key.'); process.exit(1); }
  const keys = await workspaceKeys(adminKey, workspace.id);
  if (!keys.some((k) => keyMatchesHint(key, k.partial_key_hint))) {
    console.error(`The key does not match any active key of workspace ${workspace.id}. Make it inside that workspace.`);
    process.exit(1);
  }
  writeCompanySecrets(company.slug, { anthropicApiKey: key });
  const projectName = company.hosting ?? `wd-${company.slug}`;
  const url = `/v10/projects/${projectName}/env?upsert=true&teamId=${TEAM}`;
  const run = spawnSync('vercel', ['api', process.platform === 'win32' ? `"${url}"` : url, '--method', 'POST', '--raw', '--input', '-'], {
    input: JSON.stringify({ key: 'APP_WHATSAPP_ANTHROPIC_KEY', value: key, type: 'encrypted', target: ['production', 'preview'] }),
    encoding: 'utf8', shell: process.platform === 'win32',
  });
  if (run.status !== 0) { console.error(`Setting the key on Vercel failed: ${(run.stderr || run.stdout).slice(-300)}`); process.exit(1); }
  console.log(`Key stored in .fleet/${company.slug}.json and set on ${projectName} as APP_WHATSAPP_ANTHROPIC_KEY. It applies from the next deployment.`);
  process.exit(0);
}

const keys = await workspaceKeys(adminKey, workspace.id);
const stored = readCompanySecrets(company.slug).anthropicApiKey;
console.log(keys.length
  ? `Active keys: ${keys.map((k) => `${k.name} (${k.partial_key_hint})${keyMatchesHint(stored, k.partial_key_hint) ? ' - the one stored for this company' : ''}`).join(', ')}`
  : 'No active key yet.');
console.log('\nIn Anthropic\'s Console (the Admin API cannot do these):');
if (!keys.length) console.log(`  1. Workspaces > ${workspace.name} > API keys > Create key, named wd-${company.slug}. Then:\n     node scripts/fleet/ai-keys.mjs --slug ${company.slug} --set-key < the-key-file`);
console.log(`  ${keys.length ? 1 : 2}. Workspaces > ${workspace.name} > Limits > monthly spend limit: ${limit === null
  ? 'install AI billing on the company first, then run this again'
  : `$${limit}, a little above its ceiling of SAR ${p.ceiling_sar} at cost (margin ${p.margin_pct}%, ${p.usd_to_sar} SAR/USD). Then record it:\n     node scripts/fleet/ai-keys.mjs --slug ${company.slug} --limit-set ${limit}`}.`);
const recorded = readCompanySecrets(company.slug).anthropicSpendLimitUsd;
if (recorded) console.log(`  Recorded limit: $${recorded}${limit !== null && recorded < limit ? ` - below the $${limit} the ceiling needs: raise it in the Console` : ''}.`);
console.log('\nA Fly worker that serves this company (file reading: app-file-ai, .env.file-ai.local) must use this company\'s key as its ANTHROPIC_API_KEY,'
  + ' or its cost is billed outside the workspace and the bill check differs. Deploy it with its own script (scripts/file-ai/deploy-worker.mjs).');
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
