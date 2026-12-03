// Build a production-only HQ artifact with explicit public client binding and source provenance.
//
// Since Switch 1a, Control runs on its own Supabase stack in Dammam (scripts/jobs/control-binding.json,
// docs/cloud-run.md). While that file says `moved`, HQ is built for the stack's data address with the public key
// read from Secret Manager, and a build against the hosted project is refused, so a routine HQ release can never
// point hq.wassel.re back at the old Control. Run it where `gcloud` is signed in with read access to that secret.
// The key is never printed.
import { execFileSync, execSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ANON_KEY_SECRET, controlMoved, keyClaims, readControlBinding, stackOrigin } from '../fleet/lib/controlBinding.mjs';

const ref = process.env.FLEET_CONTROL_REF;
const binding = JSON.parse(readFileSync(new URL('./review-binding.json', import.meta.url)));
if (!ref || ref !== binding.ref) throw Error('Explicit control binding required');
const control = readControlBinding();
if (control.ref !== ref) throw Error('control-binding.json names another project');
const moved = controlMoved(ref, control);

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) throw Error('Commit all source before producing the release artifact');

let origin;
let anon;
if (moved) {
  origin = stackOrigin(control.dataOrigin);
  if (!ANON_KEY_SECRET.test(control.anonKeySecret ?? '')) throw Error('control-binding.json needs anonKeySecret as projects/<project>/secrets/<name>/versions/<version>');
  // execSync goes through a shell, which finds gcloud (gcloud.cmd on Windows) everywhere; the secret name is checked above.
  anon = execSync(`gcloud secrets versions access ${control.anonKeySecret} --quiet`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const claims = keyClaims(anon);
  if (claims.ref !== ref || claims.role !== 'anon') throw Error("The public key from Secret Manager is not Control's anon key (ref and role claims)");
} else {
  const keys = JSON.parse(execFileSync('supabase', ['projects', 'api-keys', '--remote=' + ref, '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  anon = keys.find((k) => k.name === 'anon')?.api_key;
  origin = `https://${ref}.supabase.co`;
}
if (!anon) throw Error('Public control key unavailable');

const dir = resolve('control/app/dist');
execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'control/app/vite.config.ts', '--outDir', dir], { stdio: 'inherit', env: { ...process.env, VITE_CONTROL_FAKE: '0', VITE_CONTROL_SUPABASE_URL: origin, VITE_CONTROL_SUPABASE_ANON_KEY: anon } });
writeFileSync(dir + '/version.json', JSON.stringify({ commit: sha, application: 'wassel-hq', controlProjectRef: ref, dataOrigin: origin }) + '\n');
writeFileSync(dir + '/vercel.json', JSON.stringify({ version: 2, headers: [{ source: '/(.*)', headers: [{ key: 'X-Frame-Options', value: 'DENY' }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }, { source: '/version.json', headers: [{ key: 'Cache-Control', value: 'no-store' }] }] }, null, 2) + '\n');
const html = readFileSync(dir + '/index.html', 'utf8').replace('</head>', `<meta name="source-commit" content="${sha}" /></head>`);
writeFileSync(dir + '/index.html', html);
// The bundle must name the address it was built for and, once Control has moved, never the hosted one.
const bundle = readdirSync(dir + '/assets').filter((file) => file.endsWith('.js')).map((file) => readFileSync(`${dir}/assets/${file}`, 'utf8')).join('\n');
if (!bundle.includes(origin)) throw Error('The built bundle does not name the data address');
if (moved && bundle.includes(`${ref}.supabase.co`)) throw Error("The built bundle still names Control's hosted address");
console.log(JSON.stringify({ artifact: dir, source: sha, controlRef: ref, dataOrigin: origin }));
