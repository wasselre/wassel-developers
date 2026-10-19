// Credential-safe live read of Meta's numbers (docs/ad-attribution.md). GETs
// only, through the app's own network guard and client: the account, its
// object lists and Insights with the exact fields the import asks for (no
// fallback, so a field Meta refuses fails here). Writes nothing anywhere and
// prints counts, field coverage and action types — never a token or secret.
// Needs the Meta server settings in a private local env file plus
// ALKHOYOOL_META_INSIGHTS_ENABLED=true; or run it where they already are.
import { createServer, loadEnv } from 'vite';
import { resolve } from 'node:path';
const env = loadEnv('development', process.cwd(), '');
for (const [key, value] of Object.entries(env)) if (process.env[key] === undefined) process.env[key] = value;
if (process.env.ALKHOYOOL_META_INSIGHTS_ENABLED !== 'true') throw Error('Set ALKHOYOOL_META_INSIGHTS_ENABLED=true for this read.');
const server = await createServer({ configFile: false, resolve: { alias: { '@': resolve('src') } }, optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true }, appType: 'custom' });
try {
  await server.ssrLoadModule('/api/_lib/networkIsolation.ts');
  const { loadMetaConfig, MetaMarketingClient } = await server.ssrLoadModule('/api/_lib/marketing/metaMarketingApi.ts');
  const n = await server.ssrLoadModule('/api/_lib/meta/insights/normalize.ts');
  const cfg = loadMetaConfig();
  if (!cfg) throw Error('Meta server settings are missing.');
  const client = new MetaMarketingClient(cfg);
  const account = await client.getAdAccount();
  const tz = account.timezone_name || 'Asia/Riyadh';
  const today = n.dayIn(tz, new Date());
  const window = { since: n.addDays(today, -2), until: today };
  const objects = {};
  for (const edge of ['campaigns', 'adsets', 'ads']) objects[edge] = (await client.listObjects(edge, n.OBJECT_FIELDS[edge])).length;
  const fields = [...n.CORE_FIELDS, ...n.EXTRA_FIELDS].join(',');
  const daily = {};
  const actionTypes = new Set();
  const nonzero = new Set();
  for (const level of ['ad', 'adset', 'campaign']) {
    const rows = await client.insightRows({ level, fields, time_range: window, time_increment: 1 });
    daily[level] = rows.length;
    for (const r of rows) {
      for (const k of Object.keys(n.actionMap(r.actions))) actionTypes.add(k);
      for (const [k, v] of Object.entries(n.metrics(r))) if (typeof v === 'number' && v > 0) nonzero.add(k);
    }
  }
  const placements = (await client.insightRows({ level: 'ad', fields: n.PLACEMENT_FIELDS.join(','), time_range: window, time_increment: 1,
    breakdowns: n.PLACEMENT_BREAKDOWNS })).map(n.placementRow).filter(Boolean);
  const totals = (await client.insightRows({ level: 'ad', fields: [...n.CORE_FIELDS, ...n.EXTRA_FIELDS, ...n.RANKING_FIELDS].join(','), date_preset: 'maximum' }))
    .map((r) => n.totalRow(r, 'ad')).filter(Boolean);
  console.log(JSON.stringify({ account: account.id === `act_${cfg.adAccountId}`, timezone: tz, currency: account.currency, window, objects, daily,
    placements: placements.length, positions: [...new Set(placements.map((p) => `${p.platform}/${p.position}`))], adTotals: totals.length,
    metricsWithData: [...nonzero].sort(), actionTypes: [...actionTypes].sort(), written: 0 }, null, 1));
} catch (error) {
  let message = String(error.message);
  for (const value of [process.env.META_APP_SECRET, process.env.META_SYSTEM_USER_TOKEN].filter(Boolean)) message = message.split(value).join('[redacted]');
  console.error(JSON.stringify({ code: error.code ?? null, subcode: error.subcode ?? null, message: message.replace(/https?:\/\/\S+/g, '[url]') }));
  process.exitCode = 1;
} finally { await server.close(); }
