#!/usr/bin/env node
// S-R4 set-up (docs/marketing/recordings.md): a Snap `test: true` ad account that "can never serve live ads", and one
// vertical video uploaded to its media. Snap Ads Manager cannot create a test account, so these are the documented
// Marketing API requests (docs/marketing/platforms/snapchat.md §3.4, §3.7, §5.3), sent with Wassel's own Snapchat
// login in Wassel's own Organization. Never a company's account.
//
// Dry run by default: it prints the exact requests and sends nothing. --apply sends them, one at a time, and stops at
// the first refusal. The access token is read from SNAP_ACCESS_TOKEN only with --apply and is never printed.
//
//   node scripts/marketing/snapchat-test-account.mjs --org <organization_id> --billing-center <billing_center_id> \
//     --name "Wassel S-R4 test" --advertiser "Wassel" --video ./s-r4.mp4 [--currency USD] [--timezone Asia/Riyadh] \
//     [--funding-source <funding_source_id>] [--apply]
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://adsapi.snapchat.com/v1';
const ID = /^[A-Za-z0-9_-]{1,100}$/;
// snapchat.md §3.4: the documented ad-account currencies.
const CURRENCIES = ['AUD', 'DKK', 'CAD', 'EUR', 'GBP', 'NOK', 'SEK', 'USD'];
const MAX_UPLOAD = 32 * 1024 * 1024;

export function parseArgs(argv) {
  const options = { currency: 'USD', timezone: 'Asia/Riyadh', apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === '--apply') { options.apply = true; continue; }
    const value = argv[index + 1];
    if (!key.startsWith('--') || value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${key}`);
    const name = key.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (!['org', 'billingCenter', 'fundingSource', 'name', 'advertiser', 'video', 'currency', 'timezone'].includes(name)) throw new Error(`Unknown option ${key}`);
    options[name] = value;
    index += 1;
  }
  for (const required of ['org', 'billingCenter', 'name', 'advertiser', 'video']) if (!options[required]) throw new Error(`--${required.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)} is required`);
  if (!ID.test(options.org) || !ID.test(options.billingCenter) || (options.fundingSource && !ID.test(options.fundingSource))) throw new Error('Ids must be Snap ids (letters, digits, - and _).');
  if (!CURRENCIES.includes(options.currency)) throw new Error(`--currency must be one of ${CURRENCIES.join(', ')} (snapchat.md §3.4).`);
  return options;
}

/** The account request: the documented test-account example plus the housing flag W1 needs (snapchat.md §5.3). */
export function accountRequest(options) {
  return {
    method: 'POST',
    url: `${API}/organizations/${options.org}/adaccounts`,
    body: { adaccounts: [{
      name: options.name, type: 'PARTNER', status: 'ACTIVE', organization_id: options.org, currency: options.currency,
      timezone: options.timezone, advertiser: options.advertiser, billing_type: 'REVOLVING', billing_center_id: options.billingCenter,
      ...(options.fundingSource ? { funding_source_ids: [options.fundingSource] } : {}),
      agency_representing_client: false, client_paying_invoices: false,
      test: true, regulations: { restricted_delivery_signals: true },
    }] },
  };
}

export function mediaRequest(options, adAccountId) {
  return { method: 'POST', url: `${API}/adaccounts/${adAccountId}/media`, body: { media: [{ name: basename(options.video), type: 'VIDEO', ad_account_id: adAccountId }] } };
}

export function uploadRequest(options, mediaId) {
  return { method: 'POST', url: `${API}/media/${mediaId}/upload`, multipart: { file: options.video } };
}

function describe(request) {
  const lines = [`${request.method} ${request.url}`, 'Authorization: Bearer $SNAP_ACCESS_TOKEN'];
  if (request.body) lines.push('Content-Type: application/json', JSON.stringify(request.body, null, 2));
  if (request.multipart) lines.push('Content-Type: multipart/form-data', `file=@${request.multipart.file}`);
  return lines.join('\n');
}

function single(body, plural, singular) {
  const entry = Array.isArray(body?.[plural]) && body[plural].length === 1 ? body[plural][0] : null;
  const object = entry?.[singular];
  if (String(body?.request_status ?? '').toUpperCase() !== 'SUCCESS' || String(entry?.sub_request_status ?? '').toUpperCase() !== 'SUCCESS' || !ID.test(object?.id ?? '')) {
    throw new Error(`Snap refused the ${singular} request${entry?.sub_request_error_reason ? `: ${entry.sub_request_error_reason}` : ''}. Nothing further was sent.`);
  }
  return object;
}

export async function run(argv, { fetcher = fetch, env = process.env, log = console.log } = {}) {
  const options = parseArgs(argv);
  const size = statSync(options.video).size;
  if (size > MAX_UPLOAD) throw new Error('The video is over 32 MB; this script uses the single upload (snapchat.md §3.7).');
  const account = accountRequest(options);
  if (!options.apply) {
    log('Dry run: nothing is sent. These are the requests --apply would send, in order:\n');
    log(describe(account), '\n');
    log(describe(mediaRequest(options, '<adaccount.id from the answer above>')), '\n');
    log(describe(uploadRequest(options, '<media.id from the answer above>')));
    return { applied: false };
  }
  const token = env.SNAP_ACCESS_TOKEN;
  if (!token) throw new Error('SNAP_ACCESS_TOKEN is not set. Nothing was sent.');
  const send = async request => {
    const init = { method: request.method, headers: { Authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(60_000) };
    if (request.body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(request.body); }
    if (request.multipart) {
      const form = new FormData();
      form.append('file', new Blob([readFileSync(request.multipart.file)]), basename(request.multipart.file));
      init.body = form;
    }
    const response = await fetcher(request.url, init);
    return response.json().catch(() => null);
  };
  const created = single(await send(account), 'adaccounts', 'adaccount');
  if (created.test !== true) throw new Error(`Snap created ${created.id} without test: true. Stop and delete it in Business Manager.`);
  log(`Test ad account created: ${created.id} (${created.currency}).`);
  const media = single(await send(mediaRequest(options, created.id)), 'media', 'media');
  const uploaded = await send(uploadRequest(options, media.id));
  if (String(uploaded?.request_status ?? '').toUpperCase() !== 'SUCCESS' || uploaded?.result?.media_status !== 'READY') {
    throw new Error(`The video upload for media ${media.id} was not confirmed READY. Check it in Ads Manager before S-R4.`);
  }
  log(`Video uploaded and READY: ${media.id}. Add the account on /m/campaigns → Your Snapchat campaigns.`);
  return { applied: true, adAccountId: created.id, mediaId: media.id };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1); });
}
