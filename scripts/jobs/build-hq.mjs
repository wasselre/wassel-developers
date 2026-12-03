// Build a production-only HQ artifact with explicit public client binding and source provenance.
//
// Since Switch 1a, Control runs on its own Supabase stack in Dammam (scripts/jobs/control-binding.json,
// docs/cloud-run.md). While that file says `moved`, HQ is built for the stack's data address with the public key
// read from Secret Manager, and a build against the hosted project is refused, so a routine HQ release can never
// point hq.wassel.re back at the old Control. Run it where `gcloud` is signed in with read access to that secret.
// The key is never printed.
//
// The Cloud Run image (cloudbuild/hq.yaml, hq.Dockerfile) runs this same script, inside a build with no .git and no
// gcloud. Its build reads the key from the binding's secret first and passes it in. So, for that build only:
//   HQ_BUILD_COMMIT    the commit being built (Cloud Build's _TAG), instead of asking git;
//   HQ_BUILD_ANON_KEY  the public key, already read from control-binding.json's anonKeySecret (claims still checked);
//   HQ_BUILD_OUT       where to write the artifact (default control/app/dist).
import { execFileSync, execSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { controlMoved, keyClaims, readControlBinding, stackOrigin } from '../fleet/lib/controlBinding.mjs';

const ref = process.env.FLEET_CONTROL_REF;
const binding = JSON.parse(readFileSync(new URL('./review-binding.json', import.meta.url)));
if (!ref || ref !== binding.ref) throw Error('Explicit control binding required');
const control = readControlBinding(); // checked: moved is a boolean, and ref, dataOrigin and anonKeySecret are present
if (control.ref !== ref) throw Error('control-binding.json names another project');
const moved = controlMoved(ref, control);

const imageCommit = process.env.HQ_BUILD_COMMIT;
const givenKey = process.env.HQ_BUILD_ANON_KEY;
let sha;
if (imageCommit !== undefined) {
  // The image build: the source is the uploaded commit, with no .git to ask.
  if (!/^[0-9a-f]{7,40}$/.test(imageCommit)) throw Error('HQ_BUILD_COMMIT must be the commit being built');
  sha = imageCommit;
} else {
  sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) throw Error('Commit all source before producing the release artifact');
}

let origin;
let anon;
if (moved) {
  origin = stackOrigin(control.dataOrigin);
  if (givenKey !== undefined) {
    anon = givenKey.trim();
  } else {
    // execSync goes through a shell, which finds gcloud (gcloud.cmd on Windows) everywhere; the secret name was checked.
    try {
      anon = execSync(`gcloud secrets versions access ${control.anonKeySecret} --quiet`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch {
      throw Error(`Control runs on its Dammam stack: HQ builds need gcloud signed in with secretmanager.versions.access on ${control.anonKeySecret} (docs/hq/dev-space.md, releasing step 3). Do not build HQ another way.`);
    }
  }
  const claims = keyClaims(anon);
  if (claims.ref !== ref || claims.role !== 'anon') throw Error("The public key from Secret Manager is not Control's anon key (ref and role claims)");
} else if (control.moved === false) {
  if (imageCommit !== undefined || givenKey !== undefined) throw Error('The Cloud Run HQ image is built only for the Dammam stack: control-binding.json must say moved: true');
  console.warn('control-binding.json says Control is NOT moved: building HQ against the hosted project.');
  const keys = JSON.parse(execFileSync('supabase', ['projects', 'api-keys', '--remote=' + ref, '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  anon = keys.find((k) => k.name === 'anon')?.api_key;
  origin = `https://${ref}.supabase.co`;
} else {
  throw Error('Unreachable: the binding was checked');
}
if (!anon) throw Error('Public control key unavailable');

const dir = resolve(process.env.HQ_BUILD_OUT || 'control/app/dist');
execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'control/app/vite.config.ts', '--outDir', dir], { stdio: 'inherit', env: { ...process.env, VITE_CONTROL_FAKE: '0', VITE_CONTROL_SUPABASE_URL: origin, VITE_CONTROL_SUPABASE_ANON_KEY: anon } });
// The bundle must name the address it was built for and, once Control has moved, never the hosted one. Checked before
// anything else is written; on a failure the build is removed, so nothing deployable is left behind.
const bundle = readdirSync(dir + '/assets').filter((file) => file.endsWith('.js')).map((file) => readFileSync(`${dir}/assets/${file}`, 'utf8')).join('\n');
const bundleProblem = !bundle.includes(origin) ? 'The built bundle does not name the data address'
  : moved && bundle.includes(`${ref}.supabase.co`) ? "The built bundle still names Control's hosted address" : null;
if (bundleProblem) {
  rmSync(dir, { recursive: true, force: true });
  throw Error(`${bundleProblem}; the build was removed.`);
}
writeFileSync(dir + '/version.json', JSON.stringify({ commit: sha, application: 'wassel-hq', controlProjectRef: ref, dataOrigin: origin }) + '\n');
writeFileSync(dir + '/vercel.json', JSON.stringify({ version: 2, headers: [{ source: '/(.*)', headers: [{ key: 'X-Frame-Options', value: 'DENY' }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }, { source: '/version.json', headers: [{ key: 'Cache-Control', value: 'no-store' }] }] }, null, 2) + '\n');
const html = readFileSync(dir + '/index.html', 'utf8').replace('</head>', `<meta name="source-commit" content="${sha}" /></head>`);
writeFileSync(dir + '/index.html', html);
console.log(JSON.stringify({ artifact: dir, source: sha, controlRef: ref, dataOrigin: origin }));
