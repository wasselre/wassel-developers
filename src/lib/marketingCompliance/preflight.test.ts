import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_BANNED_PHRASES,
  DEFAULT_COMPLIANCE_SETTINGS,
  issueText,
  normalizeDigits,
  normalizeRegaLicence,
  noopPolicyReader,
  publicHttpsLandingUrl,
  runMarketingPreflight,
  withPolicyAdvice,
  type PreflightInput,
} from './preflight';

const input = (patch: Partial<PreflightInput> = {}): PreflightInput => ({
  kind: 'post', isProperty: true, regaLicence: '1234567', captionText: 'ترخيص الإعلان 1234567',
  settings: { ...DEFAULT_COMPLIANCE_SETTINGS }, ...patch,
});
const codes = (value: Partial<PreflightInput>) => runMarketingPreflight(input(value)).blocked.map(issue => issue.code);

describe('REGA preflight', () => {
  it('normalizes both Arabic digit sets without changing ASCII digits', () => {
    expect(normalizeDigits('١٢٣٤٥٦٧٨٩٠ ۱۲۳۴۵۶۷۸۹۰ 123')).toBe('1234567890 1234567890 123');
    expect(normalizeRegaLicence('  ١٢٣٤٥٦٧  ')).toBe('1234567');
    expect(codes({ regaLicence: '۱۲۳۴۵۶۷', captionText: 'الترخيص ۱۲۳۴۵۶۷' })).toEqual([]);
  });

  it.each(['123456', '1234567890123', 'REGA-1234567', '123 4567', '١٢٣abc'])('refuses malformed licence %s', regaLicence => {
    expect(codes({ regaLicence })).toContain('rega_malformed');
  });

  it('requires a licence when the property link is absent or unknown, even for a system owner', () => {
    expect(codes({ regaLicence: '' })).toEqual(['rega_missing']);
    expect(codes({ isProperty: undefined, regaLicence: '', isSystemOwner: true })).toEqual(['rega_missing']);
    expect(codes({ isProperty: false, regaLicence: '', captionText: '' })).toEqual([]);
    const missing = runMarketingPreflight(input({ regaLicence: '' })).blocked[0];
    expect(missing.message).toBe('أضف رقم ترخيص الإعلان العقاري من هيئة العقار في حقل ترخيص المحتوى أو في بطاقة المشروع قبل الجدولة');
    expect(issueText(missing, false)).toContain('or on the project card');
  });

  it('words the licence blockers for a campaign around its ads', () => {
    const missing = runMarketingPreflight(input({ kind: 'campaign', regaLicence: '' })).blocked[0];
    expect(issueText(missing, false)).toContain("this campaign's ads carry");
    const hidden = runMarketingPreflight(input({ kind: 'campaign', captionText: '' })).blocked.find(issue => issue.code === 'rega_not_displayed');
    expect(issueText(hidden!, false)).toBe("Confirm that the licence number is shown in this campaign's ads");
  });

  it('requires the normalized licence in the caption unless the designer confirmed it on the picture', () => {
    expect(codes({ captionText: 'تصميم المشروع' })).toEqual(['rega_not_displayed']);
    expect(codes({ captionText: 'تصميم المشروع', pictureHasRega: true })).toEqual([]);
    expect(codes({ captionText: 'تصميم المشروع', pictureHasRega: false })).toEqual(['rega_not_displayed']);
    expect(codes({ captionText: '12345678' })).toEqual(['rega_not_displayed']);
    expect(codes({ regaLicence: '۱۲۳۴۵۶۷', captionText: 'الرقم ١٢٣٤٥٦٧' })).toEqual([]);
    const shown = runMarketingPreflight(input({ captionText: '' })).blocked[0];
    expect(shown.message).toBe('اكتب رقم الترخيص في نص المنشور');
    expect(issueText(shown, false)).toBe('Write the licence number in the post caption');
    expect(issueText(shown, true)).toBe('اكتب رقم الترخيص في نص المنشور');
  });
});

describe('landing-page policy', () => {
  it.each([
    'http://example.com/page', 'https://localhost/page', 'https://foo.localhost', 'https://127.0.0.1',
    'https://10.0.0.1', 'https://172.16.0.1', 'https://192.168.1.2', 'https://169.254.169.254/latest',
    'https://[::1]/', 'https://[fd00::1]/', 'https://[fe80::1]/', 'https://[::ffff:127.0.0.1]/',
    'https://user:secret@example.com', 'not a URL',
  ])('refuses non-public landing URL %s', landingUrl => {
    expect(publicHttpsLandingUrl(landingUrl)).toBeNull();
    expect(codes({ landingUrl })).toContain('landing_url_invalid');
  });

  it('accepts a public HTTPS host and warns while the server check is off', () => {
    expect(publicHttpsLandingUrl('https://example.com/landing?x=1')?.origin).toBe('https://example.com');
    const result = runMarketingPreflight(input({ landingUrl: 'https://example.com/landing' }));
    expect(result.blocked).toEqual([]);
    expect(result.warnings.map(issue => issue.code)).toEqual(['landing_not_checked']);
  });

  it('does not manufacture an absent landing URL or require reachability in the pure check', () => {
    expect(runMarketingPreflight(input()).warnings).toEqual([]);
  });
});

describe('campaign wording and human review', () => {
  it.each(BUILT_IN_BANNED_PHRASES)('blocks built-in banned phrase %s', phrase => {
    expect(codes({ captionText: `عرض ${phrase} اليوم` })).toContain('banned_phrase');
  });

  it('merges configured phrases, folds case and whitespace, and never removes the built-ins', () => {
    expect(codes({ captionText: 'A   very\nspecial offer', settings: { ...DEFAULT_COMPLIANCE_SETTINGS, banned_phrases: ['very SPECIAL offer'] } })).toContain('banned_phrase');
    expect(codes({ captionText: 'Guaranteed Return', settings: { ...DEFAULT_COMPLIANCE_SETTINGS, banned_phrases: [] } })).toContain('banned_phrase');
  });

  it('requires first-campaign review only when that setting is enabled', () => {
    expect(runMarketingPreflight(input({ kind: 'campaign', isFirstCampaign: true })).needsWasselReview).toBe(true);
    expect(runMarketingPreflight(input({ kind: 'campaign', isFirstCampaign: true, settings: { ...DEFAULT_COMPLIANCE_SETTINGS, first_campaign_review: false } })).needsWasselReview).toBe(false);
  });

  it('uses an inclusive budget threshold and accepts only an approved review', () => {
    expect(runMarketingPreflight(input({ kind: 'campaign', amountSar: 5000 })).needsWasselReview).toBe(true);
    expect(runMarketingPreflight(input({ kind: 'campaign', amountSar: 4999.99 })).needsWasselReview).toBe(false);
    expect(runMarketingPreflight(input({ kind: 'campaign', amountSar: 5000, hasApprovedReview: true })).needsWasselReview).toBe(false);
    expect(runMarketingPreflight(input({ kind: 'post', amountSar: 9000, isFirstCampaign: true })).needsWasselReview).toBe(false);
  });

  it('never lets an owner flag bypass a campaign review', () => {
    expect(runMarketingPreflight(input({ kind: 'campaign', amountSar: 5000, isSystemOwner: true })).needsWasselReview).toBe(true);
  });
});

describe('advisory policy reader', () => {
  it('has a no-op default', async () => {
    expect(await noopPolicyReader.read(input())).toEqual([]);
    expect(await withPolicyAdvice(input(), runMarketingPreflight(input()))).toEqual(runMarketingPreflight(input()));
  });

  it('adds advisory findings as warnings only and cannot clear existing blocks', async () => {
    const before = runMarketingPreflight(input({ regaLicence: '' }));
    const result = await withPolicyAdvice(input({ regaLicence: '' }), before, {
      read: async () => [{ code: 'wording', message: 'راجع صياغة العرض' }],
    });
    expect(result.blocked).toEqual(before.blocked);
    expect(result.warnings.map(issue => issue.code)).toEqual(['policy_wording']);
    expect(result.warnings[0].message).toContain('راجع صياغة العرض');
  });

  it('turns a reader failure into an advisory rather than a block or a pass', async () => {
    const result = await withPolicyAdvice(input(), runMarketingPreflight(input()), { read: async () => { throw new Error('unavailable'); } });
    expect(result.blocked).toEqual([]);
    expect(result.warnings.map(issue => issue.code)).toEqual(['policy_unavailable']);
  });
});
