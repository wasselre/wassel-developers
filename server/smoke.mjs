// Checks a running app server from outside (docs/cloud-run.md): the image build runs it against
// the new image, and it works against a deployed address too.
//   node server/smoke.mjs <base address> [expected commit] [app origin]
// The app origin (APP_ORIGIN) is sent as the Host: any other host is a company website domain,
// which serves only its site (middleware.ts).
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

const [base, commit = '', appOrigin = ''] = process.argv.slice(2);
if (!base) { console.error('usage: node server/smoke.mjs <base address> [expected commit] [app origin]'); process.exit(2); }
const host = appOrigin ? new URL(appOrigin).host : new URL(base).host;
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };

function get(path, headers = {}, method = 'GET', body = null) {
  const url = new URL(path, base);
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(url, { method, headers: { host, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error(`timeout on ${path}`)));
    req.end(body ?? undefined);
  });
}

for (let i = 0; i < 30; i++) {
  try { await get('/api/version'); break; } catch { await new Promise((resolve) => setTimeout(resolve, 1000)); /* Not listening yet. */ }
}

const version = await get('/api/version');
let body = {};
try { body = JSON.parse(version.body.toString('utf8')); } catch { /* Reported below. */ }
check(version.status === 200 && (!commit || body.sha === commit.slice(0, 12)), `/api/version answers ${JSON.stringify(body)}${commit ? `, expected ${commit.slice(0, 12)}` : ''}`);
check(/no-store/.test(version.headers['cache-control'] ?? ''), '/api/version is never cached');

const page = await get('/');
const html = page.body.toString('utf8');
check(page.status === 200 && /<!doctype html/i.test(html), '/ serves the app');
const deep = await get('/settings/plan');
check(deep.status === 200 && deep.body.toString('utf8') === html, 'a deep link serves the same app (single-page fallback)');

const asset = html.match(/\/assets\/[^"']+\.js/)?.[0];
if (asset) {
  const res = await get(asset, { 'accept-encoding': 'br' });
  check(res.status === 200 && /immutable/.test(res.headers['cache-control'] ?? '') && res.headers['content-encoding'] === 'br', `${asset} is served compressed and cached for good`);
} else check(false, 'the app page names its script');

const worker = await get('/sw.js');
check(worker.status === 200 && /no-store/.test(worker.headers['cache-control'] ?? ''), '/sw.js is never cached');

const unknown = await get('/api/no-such-route');
check([404, 503].includes(unknown.status), `an unknown API path is refused (${unknown.status})`);

// Signed-in routes need the server's public key: a made-up token is refused (401), never a server error.
// These two are in the always-on core module, so no module gate (which needs the service key) answers
// first, whatever the company: a made-up token cannot delete anything.
let refusedToken = 0;
for (const path of ['/api/files/delete', '/api/files/delete-folder']) {
  const res = await get(path, { authorization: 'Bearer x', 'content-type': 'application/json' }, 'POST', '{}');
  check(res.status !== 500, `${path} with a made-up token is not a server error (${res.status})`);
  if (res.status === 401) refusedToken++;
}
check(refusedToken > 0, 'a signed-in route refuses a made-up token with 401');

console.log(failures.length ? `${failures.length} check(s) failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
