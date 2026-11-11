import { readFileSync } from 'node:fs';
import { readCompanySecretsAsync, writeCompanySecretsAsync } from './secrets.mjs';

export const AUTH_EMAIL_SETTINGS = JSON.parse(readFileSync(new URL('../../../config/auth-email-templates/settings.json', import.meta.url), 'utf8'));

const escapeHtml = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function fillTokens(text, { nameEn, nameAr }, escape = false) {
  const value = (name) => escape ? escapeHtml(name) : String(name);
  const filled = text
    .replaceAll('{{company_name_en}}', value(nameEn))
    .replaceAll('{{company_name_ar}}', value(nameAr));
  if (/\{\{company_/.test(filled)) throw new Error('Unknown company placeholder in Auth email.');
  return filled;
}

export function fillTemplate(html, names) {
  return fillTokens(html, names, true);
}

function template(name) {
  return readFileSync(new URL(`../../../config/auth-email-templates/${name}`, import.meta.url), 'utf8');
}

export function buildAuthTemplatePatch({ nameEn, nameAr }, settings = AUTH_EMAIL_SETTINGS) {
  const names = { nameEn, nameAr };
  return {
    mailer_subjects_invite: fillTokens(settings.invite.subject, names),
    mailer_subjects_recovery: fillTokens(settings.recovery.subject, names),
    mailer_templates_invite_content: fillTemplate(template(settings.invite.template), names),
    mailer_templates_recovery_content: fillTemplate(template(settings.recovery.template), names),
  };
}

export function buildAuthEmailPatch({ nameEn, nameAr, smtpPassword, settings = AUTH_EMAIL_SETTINGS }) {
  return {
    external_email_enabled: true,
    smtp_host: settings.smtpHost,
    smtp_port: settings.smtpPort,
    smtp_user: settings.smtpUser,
    smtp_pass: smtpPassword,
    smtp_admin_email: settings.fromEmail,
    smtp_sender_name: `${nameEn} via Wassel`,
    smtp_max_frequency: settings.smtpMaxFrequency,
    rate_limit_email_sent: settings.rateLimitEmailSent,
    mailer_otp_exp: settings.mailerOtpExp,
    ...buildAuthTemplatePatch({ nameEn, nameAr }, settings),
  };
}

export function redactPatch(patch) {
  return { ...patch, smtp_pass: '[set]' };
}

export function resendClient(apiKey) {
  const request = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(`https://api.resend.com${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': 'wassel-fleet-onboarding/1.0',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(`Resend ${method} ${path}: ${response.status} ${data.type ?? 'request failed'}`);
      error.status = response.status;
      throw error;
    }
    return data;
  };
  return {
    listKeys: () => request('/api-keys'),
    listDomains: () => request('/domains'),
    createKey: (body) => request('/api-keys', { method: 'POST', body }),
    deleteKey: (id) => request(`/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  };
}

export async function ensureSendingKey({
  slug,
  resend,
  dryRun,
  smtpConfigured = false,
  rotate = false,
  readSecrets = readCompanySecretsAsync,
  writeSecrets = writeCompanySecretsAsync,
}) {
  if (dryRun) return { created: false, dryRun: true };
  const listed = await resend.listKeys();
  const name = `wd-${slug}`;
  const existing = (listed.data ?? []).filter((key) => key.name === name);
  if (existing.length && smtpConfigured && !rotate) {
    const stored = await readSecrets(slug);
    const selected = existing.find((key) => key.id === stored.resendKeyId)
      ?? existing.reduce((newest, key) => Date.parse(key.created_at ?? '') > Date.parse(newest.created_at ?? '') ? key : newest);
    return { created: false, keyId: selected.id, supersededKeyIds: [] };
  }

  const domains = await resend.listDomains();
  const domain = (domains.data ?? []).find((entry) => entry.name === 'wassel.re');
  if (!domain || domain.status !== 'verified' || domain.capabilities?.sending !== 'enabled') {
    throw new Error('Resend domain wassel.re is not verified for sending.');
  }
  const created = await resend.createKey({ name, permission: 'sending_access', domain_id: domain.id });
  if (!created.id || !created.token) throw new Error('Resend did not return the scoped sending key.');
  await writeSecrets(slug, { resendKeyId: created.id });
  return {
    created: true,
    keyId: created.id,
    token: created.token,
    supersededKeyIds: existing.filter((key) => key.id !== created.id).map((key) => key.id),
  };
}
