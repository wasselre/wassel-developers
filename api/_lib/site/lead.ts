/**
 * Reading a request from the site's forms: the page's script sends JSON, a browser
 * without it posts the form. The database decides what is valid (app_site_public
 * 'lead'); this only trims sizes, keeps known fields and spots the hidden trap field.
 */
const MAX_BODY = 16_000;
const ATTRIBUTION_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'campaign_id', 'adset_id', 'ad_id',
  'fbclid', 'gclid', 'gbraid', 'wbraid', 'ttclid', 'sccid', 'twclid', 'msclkid'] as const;

export interface ReadBody { fields: Record<string, unknown>; json: boolean }

export async function readBody(req: Request): Promise<ReadBody | null> {
  const type = (req.headers.get('content-type') ?? '').toLowerCase();
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  if (type.includes('application/json')) {
    try {
      const value = JSON.parse(text) as unknown;
      return value && typeof value === 'object' && !Array.isArray(value) ? { fields: value as Record<string, unknown>, json: true } : null;
    } catch { return null; /* Not JSON: refused like any malformed body. */ }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    return { fields: Object.fromEntries(new URLSearchParams(text)), json: false };
  }
  return null;
}

const str = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const yes = (value: unknown): boolean => value === true || value === 'true' || value === 'on';

function attribution(value: unknown): Record<string, string> {
  let source: unknown = value;
  if (typeof value === 'string') {
    try { source = JSON.parse(value); } catch { source = null; /* A form field that is not JSON carries no tags. */ }
  }
  const out: Record<string, string> = {};
  if (!source || typeof source !== 'object') return out;
  for (const key of ATTRIBUTION_KEYS) {
    const v = (source as Record<string, unknown>)[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, 200);
  }
  return out;
}

/** A path on this site to send the customer back to after a form post. */
export function returnPath(value: unknown): string {
  const path = str(value, 500);
  return /^\/(ar|en)(\/[A-Za-z0-9\-/]*)?$/.test(path) ? path : '/';
}

/** True when the hidden field a person never sees was filled: a robot. */
export const isTrap = (fields: Record<string, unknown>): boolean => str(fields.website, 200) !== '';

/** The form's extra answers: f_budget, f_unit_type… from a posted form, or a fields object from the script. */
function answers(fields: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const nested = fields.fields && typeof fields.fields === 'object' ? (fields.fields as Record<string, unknown>) : {};
  for (const key of ['budget', 'unit_type', 'bedrooms', 'financing', 'city']) {
    const v = str(nested[key], 120) || str(fields[`f_${key}`], 120);
    if (v) out[key] = v;
  }
  return out;
}

export function leadPayload(fields: Record<string, unknown>, extra: { ipHash: string | null; userAgent: string }): Record<string, unknown> {
  return {
    kind: str(fields.kind, 20) || 'interest',
    visit_at: str(fields.visit_at, 40),
    fields: answers(fields),
    page_id: str(fields.page_id, 40),
    document: str(fields.document, 120),
    name: str(fields.name, 120),
    phone: str(fields.phone, 40),
    email: str(fields.email, 200),
    message: str(fields.message, 1000),
    preferred_time: str(fields.preferred_time, 20),
    project: str(fields.project, 80).toLowerCase(),
    unit: str(fields.unit, 60).toLowerCase(),
    lang: fields.lang === 'en' ? 'en' : 'ar',
    page_path: returnPath(fields.page_path),
    landing_path: str(fields.landing_path, 500),
    referrer: str(fields.referrer, 500),
    attribution: attribution(fields.attribution),
    consent_contact: yes(fields.consent_contact),
    consent_marketing: yes(fields.consent_marketing),
    ip_hash: extra.ipHash,
    user_agent: extra.userAgent.slice(0, 300),
  };
}
