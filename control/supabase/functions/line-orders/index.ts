/**
 * wd-control Edge Function `line-orders`: the HTTPS home of the WhatsApp line service and its timers
 * (handler.mjs, control/whatsapp/lineService). Built to the published specs, not observed live. First deployed to
 * wd-control on 2026-11-29 with every switch off (control/whatsapp/README.md). Since Switch 1a it runs on Control's
 * own stack (scripts/jobs/control-binding.json): after changing this folder or any file it imports, bundle Control's
 * functions with `node scripts/fleet/stack-functions.mjs --control --out <new folder> --stack-main <the stack's current
 * functions/main>` and load the folder with the stack's install step (docs/hq/dev-space.md).
 * Never use the Supabase CLI's functions deploy for Control while that file says moved: it would change the old copy.
 *
 * Its name is the address: a company posts to `<APP_WHATSAPP_LINE_SERVICE_URL>/v1/line-orders/<uuid>/<action>`,
 * and with that URL set to `https://<wd-control ref>.supabase.co/functions` the request reaches this function,
 * the way `/v1/cloud-signup/...` reaches cloud-signup.
 *
 * Deploy with JWT checking off (`--no-verify-jwt`): companies hold no wd-control session; each company request
 * carries its company's HMAC and each timer call the Vault's `line_service_cron_secret`. The function reaches the
 * database through Supabase's own `SUPABASE_DB_URL` (no extra credential): the line-service modules run SQL with
 * `db.query` and transactions. Company keys are read only through `public.cloud_signup_company_key`
 * (`line_service/<slug>` names, control migration 20261128120000).
 *
 * Off until switched on, all as function secrets: LINE_SERVICE_RECEIVER_ENABLED, LINE_SERVICE_TIMERS,
 * LINE_SERVICE_AUTOMATION_COMPANIES with DUOPLUS_API_KEY, DATAIMPULSE_LOGIN/DATAIMPULSE_PASSWORD for the usage
 * timer, and DATAIMPULSE_RESELLER_ENABLED for one proxy sub-user per phone. The schedule itself is control
 * migration 20261129120000 (`control_settings.line_service_timers`).
 */
import postgres from 'npm:postgres@3.4.5';
import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0';
import { controlLookups, handleLineOrders, postgresDb } from './handler.mjs';

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

// The wall clock of an Edge Function worker counts from here (handler.mjs, "Time on the phone").
const bootAt = Date.now();
let sql: ReturnType<typeof postgres> | null = null;
// The unknown-screen helper's model (screenHelper.mjs), only when LINE_SERVICE_SCREEN_HELPER=model and a key is set.
// The key is a function secret (function-settings.sh ANTHROPIC_API_KEY@anthropic-api-key), never logged.
let anthropic: Anthropic | null = null;
const anthropicClient = () => {
  if (Deno.env.get('LINE_SERVICE_SCREEN_HELPER') !== 'model') return null;
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return null;
  // 60 s: Opus with adaptive thinking and a picture can take longer than 20 s (review, 16 Dec 2026); one try only.
  anthropic ??= new Anthropic({ apiKey, timeout: 60_000, maxRetries: 0 });
  return anthropic;
};

const unavailable = () => Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });

Deno.serve(async (request) => {
  const url = Deno.env.get('SUPABASE_DB_URL');
  if (!url) return unavailable();
  // Supavisor's transaction mode does not keep prepared statements.
  sql ??= postgres(url, { prepare: false, max: 4, idle_timeout: 20, connect_timeout: 10, connection: { application_name: 'edge:line-orders' } });
  const db = postgresDb(sql);
  try {
    return await handleLineOrders(request, {
      env: (name: string) => Deno.env.get(name),
      now: () => Date.now(),
      bootAt,
      db,
      ...controlLookups(db),
      fetch: (input: string, init: RequestInit) => fetch(input, init),
      anthropic: anthropicClient(),
      defer: (promise: Promise<unknown>) => EdgeRuntime.waitUntil(promise),
      // Slugs, actions, order ids, counts and statuses only: never a phone number, code, PIN, key or token.
      log: (message: string, detail: unknown) => console.log(message, JSON.stringify(detail)),
    });
  } catch {
    return unavailable();
  }
});
