import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_BANNED_PHRASES,
  DEFAULT_COMPLIANCE_SETTINGS,
  issueText,
  normalizeDigits,
  noopPolicyReader,
  publicHttpsLandingUrl,
  runMarketingPreflight,
  withPolicyAdvice,
  type PreflightInput,
} from './preflight';

const input = (patch: Partial<PreflightInput> = {}): PreflightInput => ({
  kind: 'post', captionText: 'شقق جديدة في الرياض',
  settings: { ...DEFAULT_COMPLIANCE_SETTINGS }, ...patch,
});
const codes = (value: Partial<PreflightInput>) => runMarketingPreflight(input(value)).blocked.map(issue => issue.code);

describe('no REGA licence and no Wassel review (owner decision, 13 November 2026)', () => {
  it('passes a post with no licence in the caption or anywhere else', () => {
    expect(runMarketingPreflight(input({ captionText: 'تصميم المشروع' }))).toEqual({ blocked: [], warnings: [] });
    expect(runMarketingPreflight(input({ captionText: '' }))).toEqual({ blocked: [], warnings: [] });
  });

  it('lets a first campaign at or above SAR 5,000 be turned on with no licence and no review', () => {
    for (const amountSar of [0, 4999.99, 5000, 40000]) {
      expect(runMarketingPreflight(input({ kind: 'campaign', captionText: '', amountSar }))).toEqual({ blocked: [], warnings: [] });
    }
  });

  it('has no review or licence settings left to configure', () => {
    expect(DEFAULT_COMPLIANCE_SETTINGS).toEqual({ banned_phrases: [] });
  });

  it('still normalizes both Arabic digit sets for the phrase check', () => {
    expect(normalizeDigits('١٢٣٤٥٦٧٨٩٠ ۱۲۳۴۵۶۷۸۹۰ 123')).toBe('1234567890 1234567890 123');
  });

  it('shows each issue in the reader language', () => {
    const issue = runMarketingPreflight(input({ captionText: 'عائد مضمون' })).blocked[0];
    expect(issueText(issue, true)).toContain('عائد مضمون');
    expect(issueText(issue, false)).toContain('Remove the banned promotional phrase');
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

describe('campaign wording', () => {
  it.each(BUILT_IN_BANNED_PHRASES)('blocks built-in banned phrase %s', phrase => {
    expect(codes({ captionText: `عرض ${phrase} اليوم` })).toContain('banned_phrase');
  });

  it('merges configured phrases, folds case and whitespace, and never removes the built-ins', () => {
    expect(codes({ captionText: 'A   very\nspecial offer', settings: { banned_phrases: ['very SPECIAL offer'] } })).toContain('banned_phrase');
    expect(codes({ captionText: 'Guaranteed Return', settings: { banned_phrases: [] } })).toContain('banned_phrase');
  });
});

describe('advisory policy reader', () => {
  it('has a no-op default', async () => {
    expect(await noopPolicyReader.read(input())).toEqual([]);
    expect(await withPolicyAdvice(input(), runMarketingPreflight(input()))).toEqual(runMarketingPreflight(input()));
  });

  it('adds advisory findings as warnings only and cannot clear existing blocks', async () => {
    const before = runMarketingPreflight(input({ captionText: 'عائد مضمون' }));
    expect(before.blocked).not.toEqual([]);
    const result = await withPolicyAdvice(input({ captionText: 'عائد مضمون' }), before, {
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
