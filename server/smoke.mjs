// Checks a running app server from outside (docs/cloud-run.md): the image build runs it against
// the new image, and it works against a deployed address too.
//   node server/smoke.mjs <base address> [expected commit]
const [base, commit = ''] = process.argv.slice(2);
if (!base) { console.error('usage: node server/smoke.mjs <base address> [expected commit]'); process.exit(2); }
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };

for (let i = 0; i < 30; i++) {
  try { await fetch(new URL('/api/version', base)); break; } catch { await new Promise(resolve => setTimeout(resolve, 1000)); /* Not listening yet. */ }
}

const version = await fetch(new URL('/api/version', base));
const body = await version.json().catch(() => ({}));
check(version.status === 200 && (!commit || body.sha === commit.slice(0, 12)), `/api/version answers ${JSON.stringify(body)}${commit ? `, expected ${commit.slice(0, 12)}` : ''}`);
check(/no-store/.test(version.headers.get('cache-control') ?? ''), '/api/version is never cached');

const page = await fetch(new URL('/', base));
const html = await page.text();
check(page.status === 200 && /<!doctype html/i.test(html), '/ serves the app');
const deep = await fetch(new URL('/settings/plan', base));
check(deep.status === 200 && (await deep.text()) === html, 'a deep link serves the same app (single-page fallback)');

const asset = html.match(/\/assets\/[^"']+\.js/)?.[0];
if (asset) {
  const res = await fetch(new URL(asset, base), { headers: { 'accept-encoding': 'br' } });
  await res.arrayBuffer();
  check(res.status === 200 && /immutable/.test(res.headers.get('cache-control') ?? ''), `${asset} is served and cached for good`);
} else check(false, 'the app page names its script');

const worker = await fetch(new URL('/sw.js', base));
check(worker.status === 200 && /no-store/.test(worker.headers.get('cache-control') ?? ''), '/sw.js is never cached');

const unknown = await fetch(new URL('/api/no-such-route', base));
check([404, 503].includes(unknown.status), `an unknown API path is refused (${unknown.status})`);

console.log(failures.length ? `${failures.length} check(s) failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
