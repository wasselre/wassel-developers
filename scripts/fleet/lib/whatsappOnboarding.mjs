import { createHash, randomBytes } from 'node:crypto';
import * as hosting from './hosting.mjs';

const TARGET = ['production', 'preview'];
const TENANT_ENV = 'APP_WHATSAPP_TENANT';
const URL_ENV = 'APP_WHATSAPP_LINE_SERVICE_URL';
const KEY_ENV = 'APP_WHATSAPP_LINE_SERVICE_KEY';
const WEBHOOK_ENV = 'WAHA_WEBHOOK_SECRET';

export function whatsappTenantForSlug(slug) {
  const canonical = String(slug ?? '').trim().toLowerCase();
  let readable = canonical.replace(/[^a-z0-9]/g, '');
  if (!/^[a-z]/.test(readable)) readable = `c${readable}`;
  readable = (readable || 'company').slice(0, 8);
  // Always suffix the full slug's hash: punctuation removal and truncation cannot
  // make two different slugs share a tenant merely because their readable parts match.
  const suffix = createHash('sha256').update(canonical).digest('hex').slice(0, 8);
  return `${readable}${suffix}`;
}

async function loadSecretsHelper(ctx) {
  try {
    const helper = ctx.importModule
      ? await ctx.importModule('./lib/secrets.mjs')
      : await import('./secrets.mjs');
    if (typeof helper.readCompanySecretsAsync !== 'function' || typeof helper.writeCompanySecretsAsync !== 'function') return null;
    return helper;
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw error;
  }
}

const variable = (key, value, encrypted = false) => ({
  key,
  value,
  type: encrypted ? 'encrypted' : 'plain',
  target: TARGET,
});

async function run(ctx) {
  const log = ctx.log ?? console.log;
  const lineServiceUrl = process.env.WD_WHATSAPP_LINE_SERVICE_URL?.trim() ?? '';
  const secrets = await loadSecretsHelper(ctx);

  if (ctx.dryRun) {
    const names = [TENANT_ENV];
    if (lineServiceUrl) names.push(URL_ENV);
    if (secrets) names.push(KEY_ENV);
    names.push(WEBHOOK_ENV);
    const notes = [`dry run: would set these names only when absent: ${names.join(', ')}`];
    if (!lineServiceUrl) notes.push(`${URL_ENV} skipped: WD_WHATSAPP_LINE_SERVICE_URL is not set`);
    if (!secrets) notes.push(`${KEY_ENV} needs the secret manager; skipped`);
    const detail = notes.join('; ');
    log(detail);
    return detail;
  }

  if (ctx.skipHosting) return { status: 'skipped', detail: '--skip-hosting: no WhatsApp server environment to set' };
  const projectId = ctx.hosting?.projectId;
  if (!projectId) return { status: 'needs-attention', detail: 'WhatsApp environment needs the hosting Vercel project id' };
  const request = ctx.hostingRequest ?? hosting.vercel;
  if (typeof request !== 'function') return { status: 'needs-attention', detail: 'WhatsApp environment needs the hosting.mjs vercel helper' };

  const current = await request(`/v9/projects/${projectId}/env`);
  const rows = Array.isArray(current) ? current : current?.envs ?? [];
  const existing = new Set(rows.map((row) => row.key));
  const variables = [];
  const applied = [];
  const kept = [];
  const skipped = [];
  const add = (key, value, encrypted = false) => {
    if (existing.has(key)) {
      kept.push(key);
      return;
    }
    variables.push(variable(key, value, encrypted));
    applied.push(key);
  };

  add(TENANT_ENV, whatsappTenantForSlug(ctx.slug));
  if (lineServiceUrl) add(URL_ENV, lineServiceUrl);
  else skipped.push(`${URL_ENV}: WD_WHATSAPP_LINE_SERVICE_URL is not set`);

  if (existing.has(KEY_ENV)) {
    kept.push(KEY_ENV);
  } else if (!secrets) {
    skipped.push(`${KEY_ENV}: needs the secret manager`);
  } else {
    const read = ctx.readSecrets ?? ((slug) => secrets.readCompanySecretsAsync(slug));
    const write = ctx.writeSecrets ?? ((slug, values) => secrets.writeCompanySecretsAsync(slug, values));
    const saved = await read(ctx.slug);
    let key = saved?.whatsappLineServiceKey;
    if (!/^[a-f0-9]{64}$/i.test(key ?? '')) {
      key = randomBytes(32).toString('hex');
      await write(ctx.slug, { whatsappLineServiceKey: key });
    }
    add(KEY_ENV, key, true);
  }
  add(WEBHOOK_ENV, randomBytes(32).toString('hex'), true);

  if (variables.length) {
    const answer = await request(`/v10/projects/${projectId}/env?upsert=true`, { method: 'POST', body: variables });
    if (answer?.failed?.length) {
      const rejected = answer.failed.map((entry) => entry.error?.key ?? entry.key ?? entry.error?.code ?? 'unknown').join(', ');
      throw new Error(`Vercel rejected WhatsApp environment variables: ${rejected}`);
    }
  }

  const parts = [`set: ${applied.join(', ') || 'none'}`, `kept: ${kept.join(', ') || 'none'}`];
  if (skipped.length) parts.push(`skipped: ${skipped.join('; ')}`);
  const detail = `WhatsApp server environment (${parts.join('; ')}). No gateway tenant registered.`;
  log(detail);
  return detail;
}

export const onboardingSteps = [{ key: 'whatsapp', label: 'WhatsApp', after: 'hosting', run }];
