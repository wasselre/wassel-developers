import { describe, expect, it } from 'vitest';
import { ALLOWED, advisories, checkAudit } from './npm-audit.mjs';

const advisory = (name, ghsa, severity = 'moderate') => ({
  source: 1, name, dependency: name, title: `${name} problem`, url: `https://github.com/advisories/${ghsa}`, severity, range: '<9',
});
const report = (...vias) => ({
  auditReportVersion: 2,
  vulnerabilities: Object.fromEntries(vias.map(v => [v.name, { name: v.name, severity: v.severity, via: [v], effects: [] }])),
});
const i18next = advisory('i18next', 'GHSA-6jcc-5g8w-32mx');
const today = '2026-12-02';

describe('npm audit allowlist', () => {
  it('allows only the listed advisory, with a reason and a revisit date', () => {
    expect(ALLOWED.map(r => r.id)).toEqual(['GHSA-6jcc-5g8w-32mx']);
    for (const rule of ALLOWED) {
      expect(rule.reason.length).toBeGreaterThan(40);
      expect(rule.revisit).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(checkAudit(report(i18next), ALLOWED, today)).toEqual({ problems: [], allowedNow: ALLOWED, unused: [] });
  });

  it('fails every other advisory, at any severity', () => {
    const { problems } = checkAudit(report(i18next, advisory('ws', 'GHSA-xxxx-xxxx-xxxx', 'low')), ALLOWED, today);
    expect(problems).toEqual(['low ws: ws problem (https://github.com/advisories/GHSA-xxxx-xxxx-xxxx)']);
  });

  it('fails the allowed id when it is re-rated or reported on another package', () => {
    expect(checkAudit(report(advisory('i18next', 'GHSA-6jcc-5g8w-32mx', 'high')), ALLOWED, today).problems).toHaveLength(1);
    expect(checkAudit(report(advisory('other', 'GHSA-6jcc-5g8w-32mx')), ALLOWED, today).problems).toHaveLength(1);
  });

  it('fails again after the revisit date', () => {
    const [rule] = ALLOWED;
    const after = new Date(Date.parse(rule.revisit) + 86_400_000).toISOString().slice(0, 10);
    expect(checkAudit(report(i18next), ALLOWED, rule.revisit).problems).toEqual([]);
    expect(checkAudit(report(i18next), ALLOWED, after).problems[0]).toMatch(/was allowed until/);
  });

  it('names an entry nothing matches, without failing', () => {
    expect(checkAudit(report(), ALLOWED, today)).toEqual({ problems: [], allowedNow: [], unused: ALLOWED });
  });

  it('counts an advisory once, and packages only vulnerable through it add nothing', () => {
    const r = report(i18next);
    r.vulnerabilities['uses-i18next'] = { name: 'uses-i18next', severity: 'moderate', via: ['i18next'], effects: [] };
    r.vulnerabilities['again'] = { name: 'again', severity: 'moderate', via: [i18next], effects: [] };
    expect(advisories(r)).toHaveLength(1);
    expect(checkAudit(r, ALLOWED, today).problems).toEqual([]);
  });

  it('fails when npm audit gives no report', () => {
    expect(checkAudit(null).problems).toHaveLength(1);
    expect(checkAudit({ error: { summary: 'network down' } }).problems).toEqual(['npm audit gave no usable report: network down']);
  });
});
