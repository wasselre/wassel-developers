#!/usr/bin/env node
/**
 * Replays Meta data deletion requests to every company (docs/marketing/providers/meta-data-deletion.md §10):
 * the recovery step when a company was down during Meta's callback, and the way to process Meta's 21-day list.
 * It sends exactly what the connect relay sends (same signature, same confirmation code), so a company that
 * already finished answers with its first result and nothing is deleted twice.
 *
 * Dry run by default: prints the plan and sends nothing. --apply needs FLEET_ALLOW_PROVIDER_WRITES=1.
 *
 * node scripts/fleet/meta-data-deletion-replay.mjs --user-id <id> --issued-at <unix seconds> [--apply]
 * node scripts/fleet/meta-data-deletion-replay.mjs --ids-file <file, one id per line> --issued-at <unix> [--apply]
 *   [--origins https://a.app.wassel.re,https://b.app.wassel.re]   (default: env DATA_DELETION_COMPANY_ORIGINS)
 * Needs env APP_CONNECT_STATE_SECRET (never printed).
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The same algorithm as infra/connect-relay/api/deletionSignature.ts; the test checks both give the same values.
export const DELETION_SIGNATURE_HEADER = 'X-Wassel-Deletion-Signature';
const KEY_LABEL = 'wassel/platform-data-deletion/v1';
const deletionKey = (secret) => createHmac('sha256', secret).update(KEY_LABEL).digest();
export const signDeletionBody = (secret, body, nowSeconds = Math.floor(Date.now() / 1000)) =>
  `t=${nowSeconds},v1=${createHmac('sha256', deletionKey(secret)).update(`${nowSeconds}.${body}`).digest('hex')}`;
export const deletionConfirmationCode = (secret, userId, issuedAt) =>
  createHmac('sha256', deletionKey(secret)).update(`meta:${userId}:${issuedAt}`).digest('hex').slice(0, 20);

const COMPANY_ORIGIN = /^https:\/\/[a-z0-9-]+\.app\.wassel\.re$/;

function option(args, name) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
  return value;
}

export function readIds(text) {
  return [...new Set(text.split(/[\s,]+/).map((value) => value.trim()).filter((value) => /^[0-9]{1,32}$/.test(value)))];
}

export function readOrigins(value) {
  const origins = [...new Set((value ?? '').split(',').map((item) => item.trim()).filter(Boolean))];
  if (!origins.length) throw new Error('Pass --origins or set DATA_DELETION_COMPANY_ORIGINS.');
  const bad = origins.filter((origin) => !COMPANY_ORIGIN.test(origin));
  if (bad.length) throw new Error(`Not a company origin: ${bad.join(', ')}`);
  return origins;
}

async function send(origin, secret, body, fetcher) {
  const raw = JSON.stringify(body);
  try {
    const response = await fetcher(new URL('/api/platform-data/deletion', origin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DELETION_SIGNATURE_HEADER]: signDeletionBody(secret, raw) },
      body: raw,
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    const answer = await response.json().catch(() => null);
    if (!response.ok || !answer || answer.known !== true) return `not confirmed (HTTP ${response.status})`;
    return answer.status === 'completed' ? (answer.held ? 'deleted' : 'held nothing') : answer.status === 'unverified' ? 'unverified (check by hand)' : `not confirmed (${answer.status})`;
  } catch {
    return 'not confirmed (no answer)';
  }
}

export async function main(args = process.argv.slice(2), deps = {}) {
  const env = deps.env ?? process.env;
  const log = deps.log ?? console.log;
  const apply = args.includes('--apply');
  if (apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') throw new Error('--apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  const issuedAt = Number(option(args, 'issued-at'));
  if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) throw new Error('Pass --issued-at <unix seconds> (the request time, or the date of Meta\'s list).');
  const single = option(args, 'user-id');
  const file = option(args, 'ids-file');
  if (Boolean(single) === Boolean(file)) throw new Error('Pass exactly one of --user-id or --ids-file.');
  const ids = single ? readIds(single) : readIds((deps.readFile ?? ((path) => readFileSync(path, 'utf8')))(file));
  if (!ids.length) throw new Error('No Meta user ids found.');
  const origins = readOrigins(option(args, 'origins') ?? env.DATA_DELETION_COMPANY_ORIGINS);
  const secret = env.APP_CONNECT_STATE_SECRET ?? '';
  if (!secret) throw new Error('APP_CONNECT_STATE_SECRET is required.');

  const results = [];
  for (const userId of ids) {
    const code = deletionConfirmationCode(secret, userId, issuedAt);
    const body = { action: 'delete', platform: 'meta', provider_user_id: userId, confirmation_code: code, requested_at: new Date(issuedAt * 1000).toISOString() };
    for (const origin of origins) {
      const outcome = apply ? await send(origin, secret, body, deps.fetch ?? fetch) : 'dry run (not sent)';
      results.push({ userId, code, origin, outcome });
      log(`${userId}\t${code}\t${origin}\t${outcome}`);
    }
  }
  const unconfirmed = results.filter((row) => row.outcome.startsWith('not confirmed'));
  log(apply
    ? `${results.length - unconfirmed.length} of ${results.length} confirmed. ${unconfirmed.length ? 'Run again for the rows marked "not confirmed".' : ''}`.trim()
    : `Dry run: ${results.length} request(s) planned. Add --apply with FLEET_ALLOW_PROVIDER_WRITES=1 to send.`);
  return { results, unconfirmed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then(({ unconfirmed }) => { process.exitCode = unconfirmed.length ? 1 : 0; }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}
