// Session checks. Fast by default; `--full` runs everything CI runs.
//
//   --skip "a,b"   leaves out the named checks (exact names as printed). scripts/ship.mjs leaves the rendered ones to
//                  the cloud checks, which run every check on the exact commit; cloudbuild/checks.yaml runs the screen
//                  checks in a step of their own (scripts/ci/screens.mjs). A skipped check is printed and recorded.
//   --list         prints the names of the checks this run would run, one a line, and runs nothing (the cloud checks
//                  of a ship ask whether its diff reaches the screen checks).
//   VERIFY_TEST_WORKERS=n  test workers (default below); the cloud checks' larger machine sets it.
//
// Fast mode runs in parallel and only what the diff against origin/main can
// break: one incremental typecheck (src + api + middleware), the tests related
// to changed files, the isolation/service-client guards, the check for company
// facts in runtime files and whitespace. Worker
// types, session-tool tests and dependency audits run only when their files
// changed. There is no local `vite build`: Cloud Build builds every push to main, and a
// failed build never replaces the live production deployment. scripts/ship.mjs --cloud runs these same checks for the
// diff in Google Cloud, and a locked release's --cloud runs --full there (cloudbuild/checks.yaml, docs/deployment.md).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus } from 'node:os';

// The tests run beside the typecheck and the build, and about a dozen database tests each start
// their own PGlite process. At one test worker per core the machine starves and tests with tight
// time limits fail although they pass alone (2026-11-10: 22 cores, 249 files). Half the cores, at
// most 8, runs every test faster than that and reliably.
const testWorkers = Number(process.env.VERIFY_TEST_WORKERS) > 0 ? Math.floor(Number(process.env.VERIFY_TEST_WORKERS))
  : Math.max(2, Math.min(8, Math.floor(cpus().length / 2)));

const full = process.argv.includes('--full');
const skipAt = process.argv.indexOf('--skip');
if (skipAt !== -1 && !process.argv[skipAt + 1]) throw new Error('--skip takes a comma-separated list of check names.');
const skip = skipAt === -1 ? [] : process.argv[skipAt + 1].split(',').map(name => name.trim()).filter(Boolean);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (...args) => { try { return git(...args); } catch { return null; } };
const lines = text => (text ? text.split('\n').filter(Boolean) : []);

const root = git('rev-parse', '--show-toplevel');
process.chdir(root);
const base = tryGit('merge-base', 'origin/main', 'HEAD');
// Committed, staged, unstaged and untracked changes since this branch left main.
const changed = base ? [...lines(git('diff', '--name-only', base)), ...lines(git('ls-files', '--others', '--exclude-standard'))] : null;
const touches = (...prefixes) => full || changed === null || changed.some(f => prefixes.some(p => f === p || f.startsWith(p)));

// Every check's name, so --skip can refuse a misspelt one even when this run would not have included it.
const KNOWN = ['whitespace', 'guards', 'neutral', 'typecheck', 'tests', 'design rendered', 'design screens', 'AI evals',
  'session tools', 'worker typecheck', 'npm audit', 'npm audit (worker)', 'vite build'];
const tasks = [
  ['whitespace', base ? `git diff --check ${base}` : 'git diff --check'],
  ['guards', 'node scripts/check-isolation.mjs && node scripts/audit-isolation.mjs && node scripts/sync-wallet-copy.mjs --check && node scripts/check-service-clients.mjs && node scripts/check-retryable-sqlstate.mjs && node scripts/product/check-access.mjs && node scripts/product/check-screens.mjs && node --test scripts/product/check-screens.test.mjs && node scripts/product/check-modules.mjs && node scripts/product/check-json-imports.mjs && node scripts/product/check-services.mjs && node scripts/product/check-design.mjs && node --test scripts/product/check-design.test.mjs && node scripts/fleet/check-chain.mjs && node scripts/fleet/check-compat.mjs && node scripts/check-file-ai-config.mjs'],
  ['neutral', 'node scripts/product/check-neutral.mjs'],
  ['typecheck', 'npx tsc -p tsconfig.api.json'],
  ['tests', full || !base ? `npx vitest run --maxWorkers=${testWorkers}` : `npx vitest run --changed ${base} --passWithNoTests --maxWorkers=${testWorkers}`],
];
if (touches('src/components/ui/standard/', 'design-standard-preview.html', 'src/dev/designStandardPreview', 'scripts/product/check-design-rendered.mjs')) {
  tasks.push(['design rendered', 'node scripts/product/check-design-rendered.mjs']);
}
if (touches('src/components/ui/standard/', 'src/dev/screens/', 'scripts/product/rendered/', 'scripts/product/check-design-screens.mjs',
  'design-standard-mywork-preview.html', 'design-standard-managerboard-preview.html', 'design-standard-clientboard-preview.html',
  'design-standard-clientpage-preview.html', 'design-standard-forms-preview.html',
  'src/pages/Sales/AppMyWork.tsx', 'src/pages/Sales/ManualClientPage.tsx', 'src/pages/Sales/board/', 'src/pages/Sales/components/',
  'src/pages/Sales/lib/clientBoard.ts', 'src/pages/Clients/ClientDetailPage.', 'src/pages/Clients/components/tabs/OverviewTab.tsx',
  'src/pages/Followups/components/QuickVisitModal.tsx',
  // ST-RV-1: Marketing and Studio screens and their preview (studio.mjs, marketing.mjs).
  'src/pages/Marketing/', 'src/dev/marketingPreview', 'marketing-preview.html',
  // Website and workspace administration keep their rendered journeys on later UI edits too.
  'src/pages/Website/', 'src/pages/Settings/WebsitePage.tsx', 'src/pages/Settings/Workspaces/',
  // Account/company operational journeys stay mandatory when their actual screens or receipts change.
  'src/pages/Login.tsx', 'src/pages/auth/', 'src/pages/ProfilePage.tsx', 'src/pages/Setup/',
  'src/pages/Logs/', 'src/pages/Health/', 'src/components/NotificationSettings',
  'src/stores/appStore.ts', 'src/types/index.ts', 'src/pages/Settings/CompanyProfilePage.tsx',
  'src/pages/Settings/AuditLogPage.tsx', 'src/pages/Settings/components/BackToSettings.tsx',
  'design-standard-account-preview.html', 'design-standard-company-admin-preview.html',
  // People and billing settings retain their real component failure/receipt/layout checks.
  'src/pages/Settings/UsersPage.tsx', 'src/pages/Settings/components/InvitationLinkModal.tsx',
  'src/pages/Settings/Plan/', 'src/pages/Settings/AiUsagePage.tsx', 'src/pages/Settings/AiInvoicePage.tsx',
  'design-standard-people-plan-preview.html',
  'src/lib/setup/invitations', 'design-standard-setup-preview.html',
  // Files and Documents screens, the document client and their previews (files.mjs, documents.mjs).
  'src/pages/Files/', 'src/pages/Documents/', 'src/pages/DocumentTemplates/', 'src/lib/documents/',
  'design-standard-files-preview.html', 'design-standard-documents-preview.html')) {
  tasks.push(['design screens', 'node scripts/product/check-design-screens.mjs']);
}
// The evaluation harness runs these production modules, so a change to them reruns it.
const aiEvalInputs = ['scripts/ai-evals/', 'api/_lib/appAgent/brain.ts', 'api/_lib/salesAgent/guard.ts', 'api/_lib/clientSummaryAi.ts', 'worker/src/fileAi/enrichmentRequest.ts'];
if (touches(...aiEvalInputs)) tasks.push(['AI evals', 'npm run test:ai-evals']);
if (touches('scripts/session', 'scripts/ship.mjs', 'scripts/verify.mjs', 'scripts/fleet/lib/releaseLock.mjs', 'scripts/ci/')) tasks.push(['session tools', 'node --test scripts/session-tool-checks.mjs']);
if (touches('worker/')) {
  const install = existsSync('worker/node_modules') ? '' : 'npm ci --prefix worker --no-audit --no-fund && ';
  tasks.push(['worker typecheck', `${install}npm run typecheck --prefix worker`]);
}
if (touches('package.json', 'package-lock.json', 'scripts/npm-audit.mjs')) tasks.push(['npm audit', 'node scripts/npm-audit.mjs']);
if (touches('worker/package.json', 'worker/package-lock.json')) tasks.push(['npm audit (worker)', 'npm audit --prefix worker']);
if (full) tasks.push(['vite build', 'npx vite build']);

const unknown = skip.filter(name => !tasks.some(t => t[0] === name) && !KNOWN.includes(name));
if (unknown.length) throw new Error(`--skip names no check: ${unknown.join(', ')}. Checks: ${KNOWN.join(', ')}.`);
const skipped = tasks.filter(t => skip.includes(t[0])).map(t => t[0]);
for (let i = tasks.length - 1; i >= 0; i--) if (skip.includes(tasks[i][0])) tasks.splice(i, 1);

if (process.argv.includes('--list')) {
  for (const [name] of tasks) console.log(name);
  process.exit(0);
}

console.log(`${full ? 'Full' : 'Fast'} checks against ${base ? base.slice(0, 12) : 'no merge base (running everything)'}: ${tasks.map(t => t[0]).join(', ')}${skipped.length ? ` (skipped here: ${skipped.join(', ')})` : ''}`);
const started = Date.now();
const results = await Promise.all(tasks.map(([name, command]) => new Promise(done => {
  const t0 = Date.now();
  const child = spawn(command, { shell: true, env: { ...process.env, FORCE_COLOR: '0' } });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  child.on('close', code => {
    const seconds = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name} (${seconds}s)`);
    done({ name, code, output });
  });
})));

const failed = results.filter(r => r.code !== 0);
for (const r of failed) console.log(`\n----- ${r.name} -----\n${r.output.trim()}\n`);
const total = ((Date.now() - started) / 1000).toFixed(1);
if (failed.length) {
  console.log(`${failed.length} check(s) failed in ${total}s.`);
  // exitCode, not exit(): exit() can drop the end of a long report still on its way into a pipe.
  process.exitCode = 1;
} else {
  // Lets scripts/ship.mjs skip rechecking an unchanged, already-checked HEAD.
  const clean = git('status', '--porcelain', '--untracked-files=no') === '';
  mkdirSync('node_modules/.cache', { recursive: true });
  writeFileSync(join('node_modules/.cache', 'verify-pass.json'), JSON.stringify({ head: git('rev-parse', 'HEAD'), clean, full, skipped, at: new Date().toISOString() }) + '\n');
  console.log(`All ${full ? 'full' : 'fast'} checks passed in ${total}s${skipped.length ? ` (skipped here: ${skipped.join(', ')})` : ''}. This command does not push or deploy.`);
}
