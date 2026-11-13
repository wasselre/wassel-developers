/**
 * The pre-publication check (F6). Owner decision, 13 November 2026: Wassel does not approve its clients'
 * ads and does not check their REGA licence. Each client is responsible for its own licences under
 * Wassel's terms. What remains is the copy (banned promotional phrases) and the landing-page link.
 */
export interface ComplianceSettings {
  banned_phrases: string[];
}

export interface PreflightInput {
  kind: 'post' | 'campaign';
  captionText: string;
  landingUrl?: string;
  amountSar?: number;
  settings: ComplianceSettings;
}

export interface Issue {
  code: string;
  /** Arabic text. The server joins these into its refusal, so it stays the primary field. */
  message: string;
  /** The same text in English, for English screens. */
  en?: string;
}

/** The issue's text in the reader's language; Arabic when no English text exists. */
export function issueText(issue: Issue, ar: boolean): string {
  return ar || !issue.en ? issue.message : issue.en;
}

export interface PreflightResult {
  blocked: Issue[];
  warnings: Issue[];
}

export interface PolicyAdvisory {
  code?: string;
  message: string;
}

export interface PolicyReader {
  read(input: PreflightInput): Promise<PolicyAdvisory[]>;
}

export const noopPolicyReader: PolicyReader = { read: async () => [] };
export const DEFAULT_COMPLIANCE_SETTINGS: ComplianceSettings = {
  banned_phrases: [],
};
export const BUILT_IN_BANNED_PHRASES = ['عائد مضمون', 'guaranteed return', 'أرباح مضمونة'];

export function normalizeDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, digit => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9'.indexOf(digit) % 10));
}

function normalizedPhrase(value: string): string {
  return value.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

function privateIpv4(hostname: string): boolean {
  const parts = hostname.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a = 0, b = 0, c = 0] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0)
    || (a === 192 && b === 0 && c === 2)
    || (a === 198 && (b === 18 || b === 19 || b === 51))
    || (a === 203 && b === 0 && c === 113);
}

function privateIpv6(hostname: string): boolean {
  const address = hostname.toLowerCase();
  if (address === '::' || address === '::1') return true;
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped?.[1]) return privateIpv4(mapped[1]);
  const first = Number.parseInt(address.split(':')[0] || '0', 16);
  return !Number.isFinite(first) || first < 0x2000 || first >= 0x4000;
}

export function publicHttpsLandingUrl(value: string | null | undefined): URL | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
    if (url.protocol !== 'https:' || url.username || url.password || !hostname
      || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')
      || privateIpv4(hostname) || (hostname.includes(':') && privateIpv6(hostname))) return null;
    return url;
  } catch {
    return null;
  }
}

export function runMarketingPreflight(input: PreflightInput): PreflightResult {
  const blocked: Issue[] = [];
  const warnings: Issue[] = [];
  if (input.landingUrl?.trim()) {
    if (!publicHttpsLandingUrl(input.landingUrl)) {
      blocked.push({ code: 'landing_url_invalid', message: 'استخدم رابط صفحة هبوط عاماً يبدأ بـ https، وليس عنواناً محلياً أو خاصاً', en: 'Use a public landing-page link that starts with https, not a local or private address' });
    } else {
      warnings.push({ code: 'landing_not_checked', message: 'لم يُفحص عمل رابط صفحة الهبوط بعد؛ سيتأكد الخادم منه فقط عند تفعيل فحص الروابط', en: 'The landing-page link has not been checked yet; the server checks it only once link checks are switched on' });
    }
  }
  const caption = normalizedPhrase(normalizeDigits(input.captionText ?? ''));
  const banned = [...BUILT_IN_BANNED_PHRASES, ...(input.settings?.banned_phrases ?? [])];
  for (const phrase of new Set(banned.map(normalizedPhrase).filter(Boolean))) {
    if (caption.includes(phrase)) blocked.push({ code: 'banned_phrase', message: `احذف العبارة الدعائية المحظورة: ${phrase}`, en: `Remove the banned promotional phrase: ${phrase}` });
  }
  return { blocked, warnings };
}

export async function withPolicyAdvice(
  input: PreflightInput,
  result: PreflightResult,
  reader: PolicyReader = noopPolicyReader,
): Promise<PreflightResult> {
  try {
    const advisories = await reader.read(input);
    const warnings = advisories.filter(item => item.message?.trim()).map(item => ({
      code: `policy_${item.code ?? 'advice'}`,
      message: `ملاحظة استرشادية، راجعها قبل النشر: ${item.message.trim()}`,
      en: `Advisory note, review it before publishing: ${item.message.trim()}`,
    }));
    return { ...result, warnings: [...result.warnings, ...warnings] };
  } catch {
    return { ...result, warnings: [...result.warnings, { code: 'policy_unavailable', message: 'تعذرت القراءة الاسترشادية للسياسة؛ راجع النص والمتطلبات يدوياً', en: 'The advisory policy reading was unavailable; review the copy and requirements by hand' }] };
  }
}
