// The gateway on a company stack's own server: compose.stack.yml and stack-install.sh (no Caddy, TLS at the front door).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { validateTenantTable } from './tenancy.mjs';

const here = (file) => new URL(file, import.meta.url);
const compose = readFileSync(here('./compose.stack.yml'), 'utf8');
const composeSettings = compose.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
const install = readFileSync(here('./stack-install.sh'), 'utf8');

test('the stack compose publishes only the relay, on its configured port, and never 80, 443 or WAHA itself', () => {
  assert.doesNotMatch(composeSettings, /caddy|Caddyfile|['"]?(80|443):(80|443)/i);
  const published = [...compose.matchAll(/ports:\s*\[([^\]]*)\]/g)].map((m) => m[1].trim());
  assert.deepEqual(published, ["'${APP_RELAY_PORT:?Set the relay port}:8080'"]);
  assert.match(compose, /gateway:[\s\S]*?expose: \['3000'\]/, 'WAHA stays inside Docker');
  assert.match(compose, /relay:[\s\S]*read_only: true[\s\S]*cap_drop: \[ALL\]/);
  assert.match(compose, /WAHA_API_KEY: \$\{APP_WAHA_API_KEY_HASH/, 'WAHA holds only the hash');
  assert.match(compose, /WAHA_DASHBOARD_ENABLED: 'false'[\s\S]*WHATSAPP_SWAGGER_ENABLED: 'false'/);
  assert.match(compose, /WAHA_BASE_URL: https:\/\/\$\{APP_WHATSAPP_HOST[^}]*\}\/waha/);
});

test('sessions live on the boot disk and every WhatsApp connection must go through the mobile proxy', () => {
  assert.match(compose, /- \/opt\/app-whatsapp\/sessions:\/app\/\.sessions/);
  assert.doesNotMatch(composeSettings, /gateway-sessions|\/mnt\/data/);
  for (const name of ['SERVER', 'SERVER_USERNAME', 'SERVER_PASSWORD']) {
    assert.match(compose, new RegExp(`WHATSAPP_PROXY_${name}: \\$\\{APP_WAHA_PROXY_[A-Z]+:\\?`), `${name} is required, never optional`);
  }
  assert.match(install, /echo "APP_WAHA_PROXY_SERVER=gw\.dataimpulse\.com:\$PROXY_PORT"/);
  assert.match(install, /echo "APP_WAHA_PROXY_USERNAME=\$\{proxy_login\}__cr\.sa"/, 'Saudi Arabia, no rotation parameter');
  assert.match(install, /proxy_login=\$\(plain waha-proxy-login\)/);
  assert.match(install, /proxy_password=\$\(plain waha-proxy-password\)/);
  assert.match(install, /^DIR=\/opt\/app-whatsapp$/m);
  assert.match(install, /mv \/mnt\/data\/whatsapp "\$DIR\/old-mnt-data-/, 'an earlier install is moved aside, not deleted');
  assert.doesNotMatch(install, /rm -rf|docker volume rm/);
});

test('the boot disk and a core stay safe for the database: media expires, WAHA gets one CPU, the project is named', () => {
  const lifetime = Number(compose.match(/WHATSAPP_FILES_LIFETIME: '(\d+)'/)[1]);
  assert.ok(lifetime > 0 && lifetime <= 86400, 'media is deleted within a day, never kept forever');
  assert.match(compose, /gateway:[\s\S]*?cpus: '1'/);
  const composeCalls = install.split('\n').filter((line) => /docker compose /.test(line));
  assert.ok(composeCalls.length >= 2);
  for (const line of composeCalls) assert.match(line, /docker compose -p app-whatsapp /);
  assert.match(install, /\[ "\$\{code:-\}" = 200 \] \|\| \{ echo [^}]*exit 4; \}/, 'a relay that never answers fails the install');
});

test('the install script reads both keys from Secret Manager, checks them, and never prints them', () => {
  assert.match(install, /gcloud secrets versions access latest --secret="\$STACK-\$1"/);
  for (const name of ['waha-api-key', 'waha-tenant-key']) assert.match(install, new RegExp(`secret ${name}\\)`));
  assert.match(install, /\^\[0-9a-f\]\{64\}\$/, 'a key must be 64 hex characters');
  // Keys only ever reach the root-only settings file, never stdout: every echo naming a key writes into the file block.
  const allowed = [
    /^\s*echo "APP_WAHA_API_KEY=\$api_key"$/, // inside the block redirected into the root-only file
    /\| sha(512|256)sum/, // hashed, never shown
    /^\s*\[ "\$api_key" != "\$tenant_key" \]/, // compared only
    /^\s*(api_key|tenant_key)=\$\(secret /, // read
    /^\s*unset /,
    /^\s*echo "APP_WAHA_PROXY_(USERNAME|PASSWORD)=/, // inside the same redirected block
    /^\s*proxy_(login|password)=\$\(plain /, // read
  ];
  const touching = install.split('\n').filter((line) => /\$\{?(api_key|tenant_key|proxy_login|proxy_password)\b/.test(line));
  assert.deepEqual(touching.filter((line) => !allowed.some((rule) => rule.test(line))), []);
  assert.match(install, /^\} > "\$DIR\/\.env\.gateway\.new"$/m, 'the key lines are written to the file, not stdout');
  assert.match(install, /chmod 600 "\$DIR\/\.env\.gateway\.new"/);
  assert.match(install, /PORT != 8000/, 'never the stack gateway port');
  assert.doesNotMatch(install, /COMPOSE_FILE/, 'kept out of the Supabase stack project');
});

test('the tenant line the script writes is a table the relay accepts, with the hashes it would compute', () => {
  const key = 'a'.repeat(64);
  const keySha256 = createHash('sha256').update(key).digest('hex');
  const line = install.match(/echo "GATEWAY_TENANTS=(.*)"$/m)[1]
    .replaceAll('\\"', '"').replace('$TENANT', 'test9f86d081').replace('${TENANT}', 'test9f86d081')
    .replace('$tenant_hash', keySha256).replace('$MAX', '3');
  const [entry] = validateTenantTable(JSON.parse(line));
  assert.deepEqual([entry.tenant, entry.keySha256, entry.prefix, entry.maxSessions, entry.ratePerMinute], ['test9f86d081', keySha256, 'app_test9f86d081_', 3, 60]);
  // The shell's hash matches Node's for the same key (sha512sum / sha256sum over the key text, no newline).
  const shell = (cmd) => execFileSync('bash', ['-c', `printf '%s' "${key}" | ${cmd} | cut -d' ' -f1`]).toString().trim();
  assert.equal(shell('sha256sum'), keySha256);
  assert.equal(shell('sha512sum'), createHash('sha512').update(key).digest('hex'));
});

test('the install script refuses bad arguments before touching anything', () => {
  for (const args of [
    ['BAD', 'wd-test', 'test-data.app.wassel.re', '8081', 'test9f86d081', '12000'],
    ['wassel-wd-test', 'wd-test', 'test-data.app.wassel.re', '8000', 'test9f86d081', '12000'],
    ['wassel-wd-test', 'wd-test', 'test-data.app.wassel.re', '80', 'test9f86d081', '12000'],
    ['wassel-wd-test', 'wd-test', 'test-data.app.wassel.re', '8081', 'Test-9', '12000'],
    ['wassel-wd-test', 'wd-test', 'test-data.app.wassel.re', '8081', 'test9f86d081', '19999'],
    ['wassel-wd-test', 'wd-test', 'test-data.app.wassel.re', '8081', 'test9f86d081', '11500'],
    ['wassel-wd-test', 'wd-test', 'test-data.app.wassel.re', '8081', 'test9f86d081', '9000'],
  ]) {
    let status = 0;
    try { execFileSync('bash', [new URL('./stack-install.sh', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), ...args], { stdio: 'pipe' }); } catch (error) { status = error.status; }
    assert.equal(status, 2, args.join(' '));
  }
});
