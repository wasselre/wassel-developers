// `npm audit` for CI and scripts/verify.mjs, with one narrow list of allowed advisories. Every
// advisory still fails the check, at any severity, except an entry in ALLOWED matched by its GitHub
// advisory id, its package and its severity (a re-rated advisory fails again). An entry past its
// revisit date fails again too, so it cannot be forgotten.
//
// Add an entry only after checking that Wassel never reaches the affected code, and say why. The
// lasting fix is the upgrade; an entry only buys time for it.
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ALLOWED = [
  {
    id: 'GHSA-6jcc-5g8w-32mx',
    package: 'i18next',
    severity: 'moderate',
    revisit: '2027-03-01',
    reason:
      "i18next < 26.3.4: deepExtend can corrupt shared built-ins, reached only through addResourceBundle(lng, ns, data, deep = true). "
      + 'Wassel never calls it: src/lib/i18n.ts hands one fixed resources object to init(), there is no backend plugin, '
      + "and i18next's own loader adds bundles with deep unset. The fix is i18next 27, a major upgrade done on its own.",
  },
];

const GHSA = /GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/i;

/** The advisories in an `npm audit --json` report, once each: { id, package, severity, title, url }. */
export function advisories(report) {
  const found = new Map();
  for (const entry of Object.values(report.vulnerabilities ?? {})) {
    for (const via of entry.via ?? []) {
      if (!via || typeof via !== 'object') continue; // a package name: vulnerable through another entry's advisory
      const id = String(via.url ?? '').match(GHSA)?.[0] ?? `advisory ${via.source ?? via.title}`;
      const key = `${id} ${via.name}`;
      if (!found.has(key)) found.set(key, { id, package: via.name, severity: via.severity, title: via.title, url: via.url });
    }
  }
  return [...found.values()];
}

/**
 * What fails the check (problems), what an entry allowed, and entries nothing matched (unused).
 * `today` is YYYY-MM-DD.
 */
export function checkAudit(report, allowed = ALLOWED, today = new Date().toISOString().slice(0, 10)) {
  if (!report || report.error || report.auditReportVersion !== 2 || !report.vulnerabilities) {
    return { problems: [`npm audit gave no usable report${report?.error?.summary ? `: ${report.error.summary}` : ''}`], allowedNow: [], unused: [] };
  }
  const problems = [];
  const allowedNow = [];
  const used = new Set();
  for (const advisory of advisories(report)) {
    const rule = allowed.find(r => r.id.toUpperCase() === advisory.id.toUpperCase() && r.package === advisory.package && r.severity === advisory.severity);
    if (!rule) {
      problems.push(`${advisory.severity} ${advisory.package}: ${advisory.title} (${advisory.url ?? advisory.id})`);
      continue;
    }
    used.add(rule);
    if (today > rule.revisit) problems.push(`${rule.id} (${rule.package}) was allowed until ${rule.revisit}: check it again, then upgrade or renew it with a reason`);
    else allowedNow.push(rule);
  }
  return { problems, allowedNow, unused: allowed.filter(r => !used.has(r)) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let output;
  try {
    output = execSync('npm audit --json', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
  } catch (error) {
    output = error.stdout; // npm audit exits 1 whenever it finds anything
  }
  let report;
  try { report = JSON.parse(output); } catch { report = null; }
  const { problems, allowedNow, unused } = checkAudit(report);
  for (const rule of allowedNow) console.log(`Allowed until ${rule.revisit}: ${rule.id} (${rule.severity} ${rule.package}). ${rule.reason}`);
  for (const rule of unused) console.log(`No longer reported, remove it from ALLOWED in scripts/npm-audit.mjs: ${rule.id} (${rule.package})`);
  if (problems.length) {
    console.error(`npm audit: ${problems.length} problem(s)\n${problems.map(p => `  ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log('npm audit: nothing else reported');
}
