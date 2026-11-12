export interface ComplianceSettings {
  first_campaign_review: boolean;
  review_threshold_sar: number;
  banned_phrases: string[];
}

export interface PreflightInput {
  kind: 'post' | 'campaign';
  isProperty?: boolean;
  regaLicence?: string;
  captionText: string;
  pictureHasRega?: boolean;
  landingUrl?: string;
  amountSar?: number;
  isFirstCampaign?: boolean;
  hasApprovedReview?: boolean;
  isSystemOwner?: boolean;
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
  needsWasselReview: boolean;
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
  first_campaign_review: true,
  review_threshold_sar: 5000,
  banned_phrases: [],
};
export const BUILT_IN_BANNED_PHRASES = ['عائد مضمون', 'guaranteed return', 'أرباح مضمونة'];

export function normalizeDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, digit => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9'.indexOf(digit) % 10));
}

export function normalizeRegaLicence(value: string | null | undefined): string {
  return normalizeDigits(value?.trim() ?? '');
}

export function validRegaLicence(value: string | null | undefined): value is string {
  return /^\d{7,12}$/.test(normalizeRegaLicence(value));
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

function captionHasLicence(caption: string, licence: string): boolean {
  const normalized = normalizeDigits(caption);
  return new RegExp(`(^|[^0-9])${licence}([^0-9]|$)`).test(normalized);
}

export function runMarketingPreflight(input: PreflightInput): PreflightResult {
  const blocked: Issue[] = [];
  const warnings: Issue[] = [];
  const isProperty = input.isProperty !== false;
  const licence = normalizeRegaLicence(input.regaLicence);
  const campaign = input.kind === 'campaign';
  if (isProperty && !licence) {
    blocked.push(campaign ? {
      code: 'rega_missing',
      message: 'أضف رقم ترخيص الإعلان العقاري الذي تحمله إعلانات هذه الحملة، أو أضفه في بطاقة المشروع، قبل التفعيل',
      en: "Add the REGA advertising licence number this campaign's ads carry, or add it on the project card, before activation",
    } : {
      code: 'rega_missing',
      message: 'أضف رقم ترخيص الإعلان العقاري من هيئة العقار في حقل ترخيص المحتوى أو في بطاقة المشروع قبل الجدولة',
      en: 'Add the REGA real-estate advertising licence number in the content licence field or on the project card before scheduling',
    });
  } else if (isProperty && !validRegaLicence(licence)) {
    blocked.push({ code: 'rega_malformed', message: 'رقم ترخيص الإعلان العقاري يجب أن يتكون من 7 إلى 12 رقماً فقط', en: 'The REGA advertising licence must contain 7 to 12 digits only' });
  } else if (isProperty && input.pictureHasRega !== true && !captionHasLicence(input.captionText ?? '', licence)) {
    blocked.push(campaign
      ? { code: 'rega_not_displayed', message: 'أكّد أن رقم الترخيص ظاهر في إعلانات هذه الحملة', en: "Confirm that the licence number is shown in this campaign's ads" }
      : { code: 'rega_not_displayed', message: 'اكتب رقم الترخيص في نص المنشور', en: 'Write the licence number in the post caption' });
  }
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
  const amount = Number(input.amountSar ?? 0);
  const threshold = Number(input.settings?.review_threshold_sar ?? DEFAULT_COMPLIANCE_SETTINGS.review_threshold_sar);
  const needsWasselReview = input.kind === 'campaign' && input.hasApprovedReview !== true
    && ((input.settings?.first_campaign_review !== false && input.isFirstCampaign === true)
      || (Number.isFinite(amount) && amount >= (Number.isFinite(threshold) ? threshold : 5000)));
  return { blocked, warnings, needsWasselReview };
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
