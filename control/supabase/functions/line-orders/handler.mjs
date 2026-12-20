/**
 * wd-control's WhatsApp line service over HTTPS: the Edge Function `line-orders` (index.ts) around
 * control/whatsapp/lineService and its timers. Plain JavaScript with injected clients, so the same file runs in
 * the Deno Edge Function and in node:test. Built to the published specs, not observed live.
 *
 *   POST /line-orders/<uuid>/(create|code|pin|cancel)   a company's signed request (receive())
 *   POST /line-orders/timers/<job>                      pg_cron through pg_net, Bearer line_service_cron_secret
 *
 * Supabase hands the function its path without `/functions/v1`. The function is named `line-orders` so that a
 * company's `<APP_WHATSAPP_LINE_SERVICE_URL>/v1/line-orders/<uuid>/<action>`, with the URL set to
 * `https://<wd-control ref>.supabase.co/functions`, lands here, as cloud-signup's `/v1/cloud-signup/...` does.
 *
 * Everything is off until switched on (function secrets):
 *   LINE_SERVICE_RECEIVER_ENABLED=true      the company receiver answers; otherwise 503 "line service off"
 *   LINE_SERVICE_TIMERS=caps,probe,...      which timer jobs run when called; empty runs none. `live` asks the
 *                                           company which orders went live and closes them here; `keepalive`
 *                                           powers listed phones on for a short window (HQ settings, off by default)
 *   LINE_SERVICE_AUTOMATION_COMPANIES=slug  companies whose orders the phone robot takes; empty means a person
 *   DUOPLUS_API_KEY                         needed by the robot; without it nobody's orders are automatic
 *   DATAIMPULSE_LOGIN, DATAIMPULSE_PASSWORD the reseller API sign-in: the usage timer, and new sub-users below
 *   DATAIMPULSE_RESELLER_ENABLED=true       the robot may create one Saudi mobile sub-user for a phone that has no
 *                                           proxy login on its row (needs the sign-in above); otherwise a person
 * and the database schedule needs `control_settings.line_service_timers` (control migration 20261129120000).
 *
 * Saudi internet. Before a reserved phone is powered on, the robot puts its traffic through a DataImpulse Saudi
 * mobile proxy (whatsapp/lineService/proxy.mjs, step `set_proxy`): the phone row's proxy login with its password
 * from Vault (`wa_proxy/...`, read through control_private.secret_get), checked from Saudi Arabia, then initProxy.
 * HQ may tune it in `control_settings.line_service_settings.proxy` (ports, reserved_ports, session_minutes,
 * ip_scan_channel); absent, it uses ports 11000-11999 and never 19999.
 *
 * Time on the phone. Control is a self-run stack (Dammam); its router (scripts/fleet/stack-functions.mjs) gives this
 * function's worker 900 seconds (every other function 400), counted from the worker's start across every request it
 * serves, and tells it so (ROUTER_WORKER_LIMIT_MS; an older router says nothing and gives 400 s: then 400 s are planned). The worker takes new requests only until half of that (450 s) and then lives on while a deferred run is busy
 * (edge-runtime v1.79.2). DuoPlus allows one phone action up to about 300 seconds. So each background phone run gets a deadline inside the worker's life, every
 * phone action checks it first, and each DuoPlus request is cut at it. A run that would pass it stops at the next
 * action and the order goes to a Wassel person (`automation:<step>:time_budget`), who can ask HQ for an
 * automatic retry from that step (hq_wa_line_retry), which then starts in a fresh run. Nothing is killed silently.
 */
import {
  advance, companyForRequest, companyOrderState, exitLoggerIn, exitProbeFor, receive, requestGatewayPairingCode, runNoCode, runResumes, runRetries, runStopped, sweepAdb,
  startLineAutomation, syncLiveOrders,
} from '../../../whatsapp/lineService/index.mjs';
import { proxyExit } from '../../../whatsapp/lineService/proxy.mjs';
import { runKeepAlive } from '../../../whatsapp/keepalive.mjs';
import { deliverCaps } from '../../../whatsapp/lineService/caps.mjs';
import { createDuoPlusDevice } from '../../../whatsapp/lineService/device.mjs';
import { DEFAULT_MODEL, createScreenHelper, learnedScreensIn, orderModelBudget } from '../../../whatsapp/lineService/screenHelper.mjs';
import { failureNote } from '../../../whatsapp/lineService/failure.mjs';
import { createDuoPlusAgent } from '../../../whatsapp/lib/duoplusAgent.mjs';
import { createDuoPlusClient } from '../../../whatsapp/lib/duoplus.mjs';
import { createDataImpulseClient } from '../../../whatsapp/lib/dataimpulse.mjs';
import { runProbe } from '../../../whatsapp/probe.mjs';
import { planStock } from '../../../whatsapp/stock.mjs';
import { planPower, recordPhoneSeen } from '../../../whatsapp/power.mjs';
import { collectUsage } from '../../../whatsapp/usage.mjs';

export const TIMERS = ['retries', 'caps', 'probe', 'usage', 'stock', 'power', 'live', 'keepalive', 'nocode'];
export const CRON_SECRET_NAME = 'line_service_cron_secret';
export const SETTINGS_KEY = 'line_service_settings';
/** The wall clock of this function's worker: workerTimeoutMs for line-orders in scripts/fleet/stack-functions.mjs (was 400 s). */
export const WORKER_LIMIT_MS = 900_000;
/** The life a router that does not pass ROUTER_WORKER_LIMIT_MS gives (every worker before 21 Dec 2026). */
const ROUTER_DEFAULT_MS = 400_000;
/** Kept back at the end of a worker's life for the hand-over: DuoPlus's 30 s query, the 15 s callback, the database. */
export const RESERVE_MS = 60_000;
/** A phone action is not started with less time than this left. */
export const MIN_ACTION_MS = 20_000;
/** After the deadline, a DuoPlus request already sent may still ask what happened to its command (30 s). */
const QUERY_GRACE_MS = 30_000;
const MAX_BODY = 16_384;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ORDER_ROUTE = /(?:^|\/)line-orders\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(create|code|pin|cancel)$/i;
const TIMER_ROUTE = /(?:^|\/)line-orders\/timers\/([a-z]+)$/;

const encoder = new TextEncoder();

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** The request path as Supabase serves it (`/line-orders/...`, or `/functions/v1/line-orders/...` on a custom domain). */
export function routeOf(pathname) {
  const order = ORDER_ROUTE.exec(pathname ?? '');
  if (order) return { kind: 'order', orderId: order[1].toLowerCase(), action: order[2].toLowerCase() };
  const timer = TIMER_ROUTE.exec(pathname ?? '');
  if (timer && TIMERS.includes(timer[1])) return { kind: 'timer', job: timer[1] };
  return null;
}

/** An https origin with nothing else, or null (the same rule as companyForRequest and cloud-signup). */
export function originOnly(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function list(value) {
  return new Set(String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean));
}

/** What is switched on, from the function's secrets. Anything unset or misspelt is off. */
export function lineServiceSwitches(env) {
  const read = (name) => {
    const value = env(name);
    return typeof value === 'string' ? value : '';
  };
  // The life the stack's router gave this worker (review 17, S1): never plan past it. A router from before 21 Dec says
  // nothing; it gave every worker 400 s. The secret LINE_SERVICE_WORKER_LIMIT_MS can only shorten it (S5).
  const told = Number(read('ROUTER_WORKER_LIMIT_MS'));
  const routerLife = Math.min(WORKER_LIMIT_MS, Number.isFinite(told) && told > 0 ? told : ROUTER_DEFAULT_MS);
  return {
    receiver: read('LINE_SERVICE_RECEIVER_ENABLED') === 'true',
    timers: new Set([...list(read('LINE_SERVICE_TIMERS'))].filter((job) => TIMERS.includes(job))),
    automationCompanies: new Set([...list(read('LINE_SERVICE_AUTOMATION_COMPANIES'))].filter((slug) => SLUG.test(slug))),
    duoplusApiKey: read('DUOPLUS_API_KEY'),
    dataImpulse: read('DATAIMPULSE_LOGIN') && read('DATAIMPULSE_PASSWORD')
      ? { login: read('DATAIMPULSE_LOGIN'), password: read('DATAIMPULSE_PASSWORD') }
      : null,
    dataImpulseReseller: read('DATAIMPULSE_RESELLER_ENABLED') === 'true',
    // Unknown screens (screenHelper.mjs): 'learned' uses only rules learned before; 'model' also asks Claude
    // (needs ANTHROPIC_API_KEY, read in index.ts). Anything else: off, an unknown screen goes to a person.
    screenHelper: ['learned', 'model'].includes(read('LINE_SERVICE_SCREEN_HELPER')) ? read('LINE_SERVICE_SCREEN_HELPER') : 'off',
    screenModel: /^claude-[a-z0-9-]+$/.test(read('LINE_SERVICE_SCREEN_MODEL')) ? read('LINE_SERVICE_SCREEN_MODEL') : DEFAULT_MODEL,
    workerLimitMs: Math.min(routerLife, Math.max(60_000, Number(read('LINE_SERVICE_WORKER_LIMIT_MS')) || routerLife)),
  };
}

/** `{ query(text, params) -> { rows }, transaction(fn) }` over a postgres.js client (`unsafe`, `begin`). */
export function postgresDb(sql) {
  const over = (runner) => ({
    query: async (text, params = []) => ({ rows: [...await runner.unsafe(text, params)] }),
  });
  return { ...over(sql), transaction: (run) => sql.begin((tx) => run(over(tx))) };
}

/**
 * The function's only reads of the registry and Vault. Company keys go through the sign-up service's door,
 * `public.cloud_signup_company_key` (control migration 20261128120000), which returns `line_service/<slug>` names
 * only. `readControlSecret` is used for the timer secret and the gateway tenant keys the probe needs.
 */
export function controlLookups(db) {
  const one = async (text, params) => {
    const value = (await db.query(text, params)).rows[0]?.value;
    return typeof value === 'string' && value ? value : null;
  };
  return {
    async resolveCompany(origin) {
      const { rows } = await db.query(
        'SELECT slug, status, origin, name_en, name_ar FROM public.fleet_companies WHERE origin = $1 LIMIT 2',
        [origin],
      );
      const matches = rows.filter((row) => originOnly(row.origin) === origin);
      return matches.length === 1 ? matches[0] : null;
    },
    resolveSecret: (name) => one('SELECT public.cloud_signup_company_key($1) AS value', [name]),
    readControlSecret: (name) => one('SELECT control_private.secret_get($1) AS value', [name]),
  };
}

async function readBody(request) {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY) return null;
  const text = await request.text();
  return encoder.encode(text).length > MAX_BODY ? null : text;
}

/** receive() throws plain errors; the company's outbox stops on 400/409/410/422 and retries everything else. */
export function statusOf(error) {
  if (error?.status === 401) return 401;
  const message = String(error?.message ?? '');
  if (message === 'Line order not found') return 404;
  if (/already used for another request|is not waiting for a|No phone step is available/.test(message)) return 409;
  if (/^Invalid |six-digit/.test(message)) return 400;
  return 503;
}

const ERRORS = { 400: 'invalid request', 401: 'unauthorized', 404: 'order not found', 409: 'conflict', 503: 'unavailable' };

async function sameSecret(received, expected) {
  if (typeof received !== 'string' || typeof expected !== 'string' || !received || !expected) return false;
  const [left, right] = await Promise.all([received, expected].map(async (value) => new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(value)),
  )));
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

function timeBudgetError() {
  return Object.assign(new Error('The phone run used its time'), { reason: 'time_budget' });
}

/**
 * A phone that refuses to start an action without `minActionMs` left before `deadline`. The runner turns the
 * refusal into `needs_help` with reason `time_budget`, and the order goes to a person.
 */
export function withTimeBudget(device, { deadline, now, minActionMs = MIN_ACTION_MS }) {
  const guard = (needed) => {
    if (deadline - now() < needed) throw timeBudgetError();
  };
  return {
    id: device.id ?? null,
    async readScreen() { guard(minActionMs); return device.readScreen(); },
    async tap(selector) { guard(minActionMs); return device.tap(selector); },
    async type(text, options) { guard(minActionMs); return device.type(text, options); },
    async key(name) { guard(minActionMs); return device.key(name); },
    async openApp(name) { guard(minActionMs); return device.openApp(name); },
    async back() { guard(minActionMs); return device.back(); },
    async wait(ms) { guard(minActionMs + Number(ms ?? 0)); return device.wait(ms); },
    // Tapping by position (the ⋮ menu's rows) only where the phone can do it; the runner hands over otherwise.
    ...(typeof device.tapAt === 'function' ? { async tapAt(selector) { guard(minActionMs); return device.tapAt(selector); } } : {}),
    ...(typeof device.clearApp === 'function' ? { async clearApp() { guard(minActionMs); return device.clearApp(); } } : {}),
    // Whether a phone that was just switched on can take actions yet.
    ...(typeof device.ready === 'function' ? { async ready() { guard(minActionMs); return device.ready(); } } : {}),
    // The masked screenshot for the screen helper's model (screenshot.mjs).
    ...(typeof device.screenshot === 'function' ? { async screenshot(held) { guard(minActionMs); return device.screenshot(held); } } : {}),
  };
}

/** fetch that is cut at `deadline` (each DuoPlus request already has its own 310 s limit; this one is shorter). */
export function fetchUntil(fetchImpl, { deadline, now }) {
  return (url, init = {}) => {
    const left = deadline - now();
    if (left < 1_000) return Promise.reject(Object.assign(new Error('The phone run used its time'), { name: 'TimeoutError' }));
    const limit = AbortSignal.timeout(left);
    return fetchImpl(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit });
  };
}

/**
 * The end of one background phone run. The wall clock runs from the worker's start, not the request's, so a
 * request served late in a worker's life gets a short run (and its order more likely goes to a person).
 */
export function runDeadline({ startedAt, bootAt, workerLimitMs = WORKER_LIMIT_MS }) {
  return Math.min(startedAt, Number.isFinite(bootAt) ? bootAt : startedAt) + workerLimitMs - RESERVE_MS;
}

async function lineSettings(db) {
  const value = (await db.query('SELECT value FROM public.control_settings WHERE key = $1', [SETTINGS_KEY])).rows[0]?.value;
  if (typeof value !== 'string' || !value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function activeCompanies(db) {
  const { rows } = await db.query("SELECT slug, origin, name_en, name_ar FROM public.fleet_companies WHERE status = 'active'");
  const companies = new Map();
  for (const row of rows) {
    const origin = originOnly(row.origin);
    if (!origin || !SLUG.test(row.slug ?? '')) continue;
    companies.set(row.slug, {
      slug: row.slug,
      callback_origin: origin,
      key_secret_name: `line_service/${row.slug}`,
      // ASSUMED (owner to confirm): the WhatsApp Business profile name is the company's registered name.
      business_name: row.name_ar || row.name_en || null,
    });
  }
  return companies;
}

/** Ask the company for an order's state (signed `order_state` callback). */
function companyStateFor(deps) {
  return (order) => companyOrderState(order, { resolveSecret: deps.resolveSecret, fetchImpl: deps.fetch, now: deps.now() });
}

function advancer(deps) {
  return (order, state, detail = {}, options = {}) => advance(order, state, detail, {
    ...options, db: deps.db, resolveSecret: deps.resolveSecret, fetchImpl: deps.fetch, now: deps.now(),
  });
}

/** Only the first create of an automatic order starts the robot, even when the company sends it twice at once. */
export async function claimAutomationStart(db, orderId, at) {
  const { rows } = await db.query(
    `UPDATE public.wa_line_service_orders
        SET automation = coalesce(automation, '{}'::jsonb) || jsonb_build_object('started_at', $2::text), updated_at = now()
      WHERE id = $1 AND queue = 'automation' AND state = 'ordered' AND phone IS NULL
        AND NOT (coalesce(automation, '{}'::jsonb) ? 'started_at')
      RETURNING id`,
    [orderId, at],
  );
  return rows.length === 1;
}

/** The proxy step needs this long for DuoPlus's proxy check (read retries included) and initProxy. */
export const PROXY_STEP_MS = 60_000;

/**
 * The Saudi-internet step's wiring (whatsapp/lineService/proxy.mjs): HQ's proxy settings, proxy passwords from
 * Vault (the step itself reads only `wa_proxy/` names), and a DataImpulse reseller client only while
 * DATAIMPULSE_RESELLER_ENABLED is on and its sign-in is set.
 */
export function lineProxy({ deps, switches, settings, deadline }) {
  return {
    settings: settings.proxy ?? {},
    readSecret: (name) => deps.readControlSecret(name),
    reseller: switches.dataImpulseReseller && switches.dataImpulse
      ? createDataImpulseClient({ ...switches.dataImpulse, fetchImpl: deps.fetch, actor: 'edge:line-orders' })
      : null,
    withinBudget: () => deadline - deps.now() >= PROXY_STEP_MS,
  };
}

/**
 * The unknown-screen helper for each step (runner.mjs `makeScreenHelper`), or nothing while it is off. Learned rules
 * live in Control's table wa_learned_screens; the model is asked only in 'model' mode and only with a client.
 */
export function screenHelperOptions({ deps, switches }) {
  if (switches.screenHelper === 'off') return undefined;
  const client = switches.screenHelper === 'model' ? (deps.anthropic ?? null) : null;
  const store = learnedScreensIn(deps.db);
  // Fingerprints, steps, actions and the model's one-line reason only: never screen text, a number or a code.
  // Steps, fingerprints, actions, the model's one-line reason and (16 Dec 2026, Saad) the masked text it received;
  // never an unmasked screen text, a number or a code.
  const log = (message, detail) => deps.log(message, {
    step: detail.step, fingerprint: detail.fingerprint, source: detail.source, action: detail.action,
    ...(detail.reason ? { reason: detail.reason } : {}), ...(detail.model ? { model: detail.model } : {}),
    ...(detail.text ? { input: detail.text, image: detail.image ?? null } : {}),
  });
  // One helper per step; the order's model calls are counted on its row (ORDER_MODEL_CALLS across steps and retries).
  return {
    makeScreenHelper: (order) => createScreenHelper({
      // No order id: no model call at all (fail closed), never an uncounted one.
      store, client, model: switches.screenModel, log,
      budget: order?.id ? orderModelBudget(deps.db, order.id) : { take: async () => false },
    }),
  };
}

/**
 * The robot's wiring for one background run, or null while automation is off. `allowed(slug)` says which
 * companies' orders it may take; `companies` gives each one's profile name.
 */
async function automationFor({ deps, switches, allowed }) {
  if (!switches.duoplusApiKey) return null;
  const settings = await lineSettings(deps.db);
  const companies = await activeCompanies(deps.db);
  const deadline = runDeadline({ startedAt: deps.now(), bootAt: deps.bootAt, workerLimitMs: switches.workerLimitMs });
  const duoplus = createDuoPlusClient({
    apiKey: switches.duoplusApiKey, fetchImpl: deps.fetch, settings, db: deps.db, actor: 'edge:line-orders',
  });
  return {
    duoplus,
    // Power-on stays refused unless HQ's settings hold a reviewed ceiling and price (lib/audit.mjs priceGuard).
    power: { priceCeilingUsd: settings.power_price_ceiling_usd, estimatedPriceUsd: settings.power_unit_price_usd },
    proxy: lineProxy({ deps, switches, settings, deadline }),
    profileFor: (order) => ({ businessName: companies.get(order.company)?.business_name ?? null }),
    getPairingCode: async (order) => (await requestGatewayPairingCode(order, { resolveSecret: deps.resolveSecret, fetchImpl: deps.fetch })).code,
    companyState: companyStateFor(deps),
    // The phone's proxy exit (IP, city, region only) is logged on the order before each step.
    logExit: exitLoggerIn(deps.db, exitProbeFor(deps.db, duoplus)),
    runOptions: screenHelperOptions({ deps, switches }),
    // One Control-wide setting (line_service_settings.verification.call_fallback), off unless exactly true: when WhatsApp
    // will not send an SMS, or none came after no_code_minutes, the code is asked for by one voice call.
    callFallback: settings.verification?.call_fallback === true,
    noCodeMinutes: Number(settings.verification?.no_code_minutes) || undefined,
    async deviceFor(order) {
      if (!allowed(order.company)) throw new Error('automation is off for this company');
      let duoplusId = order.duoplus_id ?? null;
      if (!duoplusId) {
        duoplusId = (await deps.db.query('SELECT duoplus_id FROM public.wa_phones WHERE id = $1', [order.phone])).rows[0]?.duoplus_id ?? null;
      }
      if (!duoplusId) throw new Error('no phone');
      // DuoPlus's agent needs the phone's Region and CloudIP headers, from its list item.
      const listed = await duoplus.list({ image_id: [duoplusId], pagesize: 1 });
      const item = (listed?.list ?? []).find((entry) => entry?.id === duoplusId);
      if (typeof item?.region !== 'string' || typeof item?.ip !== 'string') throw new Error('phone not listed');
      const agent = createDuoPlusAgent({
        apiKey: switches.duoplusApiKey, region: item.region, cloudIp: item.ip,
        fetchImpl: fetchUntil(deps.fetch, { deadline: deadline + QUERY_GRACE_MS, now: deps.now }),
      });
      // The OpenAPI client and the phone's Android version let the robot read real positions (the ⋮ menu).
      return withTimeBudget(createDuoPlusDevice({ agent, phoneId: duoplusId, duoplus, os: item.os ?? null }), { deadline, now: deps.now });
    },
    defer(task) {
      const run = Promise.resolve().then(task).catch((error) => {
        deps.log('line-orders background run failed', failureNote(error));
        return null;
      });
      deps.defer(run);
      return run;
    },
    deadline,
    // What really went wrong in a run, masked (failure.mjs).
    log: deps.log,
  };
}

async function handleOrder(request, route, deps, switches) {
  if (!switches.receiver) return reply(503, { error: 'line service off' });
  if (request.method !== 'POST') return reply(405, { error: 'method not allowed' });
  const rawBody = await readBody(request);
  if (rawBody === null) return reply(413, { error: 'body too large' });

  let company;
  try {
    company = await companyForRequest({ headers: request.headers, resolveCompany: deps.resolveCompany });
  } catch (error) {
    return error?.status === 503 ? reply(503, { error: 'unavailable' }) : reply(401, { error: 'unauthorized' });
  }
  const allowed = (slug) => switches.automationCompanies.has(slug);
  let automation = null;
  if (allowed(company.slug)) {
    try { automation = await automationFor({ deps, switches, allowed }); } catch { automation = null; }
  }
  const advanceOrder = advancer(deps);
  const { orderId, action } = route;
  try {
    const result = await receive({
      action, orderId, rawBody, headers: request.headers,
      company: { ...company, automation_enabled: automation !== null },
      resolveSecret: deps.resolveSecret, db: deps.db, advanceOrder,
      automation: automation ?? undefined, now: deps.now(),
    });
    if (action === 'create' && automation && result.order?.queue === 'automation'
      && await claimAutomationStart(deps.db, result.order.id, new Date(deps.now()).toISOString())) {
      const order = result.order;
      automation.defer(() => startLineAutomation({
        db: deps.db, order, automation, advanceOrder, duoplus: automation.duoplus, power: automation.power,
      }));
    }
    deps.log('line-orders request', { company: company.slug, action, order: orderId, status: 200 });
    return reply(200, { ok: true });
  } catch (error) {
    const status = statusOf(error);
    deps.log('line-orders request', { company: company.slug, action, order: orderId, status });
    return reply(status, { error: ERRORS[status] });
  }
}

async function runTimer(job, deps, switches) {
  const db = deps.db;
  const now = deps.now();
  if (job === 'retries') {
    const allowed = (slug) => switches.automationCompanies.has(slug);
    const automation = switches.automationCompanies.size > 0 ? await automationFor({ deps, switches, allowed }) : null;
    if (!automation) return { status: 503, body: { error: 'automation off', job } };
    // One order per minute, so each retry has a whole run to itself.
    automation.defer(() => runRetries({ db, automation, advanceOrder: advancer(deps), limit: 1 }));
    return { status: 202, body: { ok: true, job, accepted: true } };
  }
  if (job === 'nocode') {
    const allowed = (slug) => switches.automationCompanies.has(slug);
    const automation = switches.automationCompanies.size > 0 ? await automationFor({ deps, switches, allowed }) : null;
    if (!automation) return { status: 503, body: { error: 'automation off', job } };
    const companies = [...switches.automationCompanies];
    // First the orders whose phone was still starting when their run ended; then (only with the call fallback on)
    // the orders still waiting for an SMS code. One background run.
    // A resumed start can use the whole run, so the no-SMS step runs only in a run that resumed nothing.
    automation.defer(async () => {
      const resumed = await runResumes({ db, automation, advanceOrder: advancer(deps), limit: 1, companies });
      if (resumed.length) return resumed;
      // Then an order whose run was killed, or that stands still.
      const stopped = await runStopped({ db, automation, advanceOrder: advancer(deps), limit: 1, companies });
      if (stopped.length || !automation.callFallback) return stopped;
      return runNoCode({ db, automation, advanceOrder: advancer(deps), minutes: automation.noCodeMinutes, limit: 1, companies });
    });
    return { status: 202, body: { ok: true, job, accepted: true, ...(automation.callFallback ? {} : { call_fallback: 'off' }) } };
  }
  if (job === 'live') {
    // Orders the company moved to live by itself (its gateway reported WORKING): closed here too.
    const results = await syncLiveOrders({ db, companyState: companyStateFor(deps), limit: 10 });
    return { status: 200, body: { ok: true, job, checked: results.length, live: results.filter((row) => row.marked_live).length } };
  }
  const shortId = (id) => `…${String(id ?? '').slice(-2)}`;
  if (job === 'keepalive') {
    if (!switches.duoplusApiKey) return { status: 503, body: { error: 'not configured', job } };
    const settings = await lineSettings(db);
    const duoplus = createDuoPlusClient({ apiKey: switches.duoplusApiKey, fetchImpl: deps.fetch, settings, db, actor: 'edge:line-orders:keepalive' });
    const { actions } = await runKeepAlive({
      db, duoplus, settings: settings.keepalive ?? {}, now,
      power: { priceCeilingUsd: settings.power_price_ceiling_usd, estimatedPriceUsd: settings.power_unit_price_usd },
      exitOf: (id) => proxyExit(duoplus, id),
    });
    for (const action of actions) {
      if (action.type !== 'skip' && action.type !== 'wait') deps.log('line-orders keepalive', { phone: shortId(action.id), action: action.type, ok: action.ok, exit: action.exit ?? undefined });
    }
    // Phone ids shortened in logs and in the timer's answer (the last 2 characters only).
    return { status: 200, body: { ok: true, job, actions: actions.map(({ id, type, reason, ok }) => ({ phone: shortId(id), type, reason, ok })) } };
  }
  if (job === 'caps') {
    const companies = await activeCompanies(db);
    const results = await deliverCaps({
      db, companyFor: async (slug) => companies.get(slug) ?? null, resolveSecret: deps.resolveSecret, fetchImpl: deps.fetch, now, limit: 20,
    });
    return { status: 200, body: { ok: true, job, delivered: results.filter((row) => row.delivered).length, failed: results.filter((row) => row.delivered === false).length } };
  }
  if (job === 'probe') {
    // Safety net for ADB (16 Dec 2026): a robot run killed before its `finally` leaves ADB open; close it here.
    // It runs whatever the probe does (review 17, I3): a company that refuses the probe must not keep ADB open.
    let adbClosed = [];
    const sweep = async () => {
      if (!switches.duoplusApiKey) return;
      try {
        const settings = await lineSettings(db);
        const duoplus = createDuoPlusClient({ apiKey: switches.duoplusApiKey, fetchImpl: deps.fetch, settings, db, actor: 'edge:line-orders:adb-sweep' });
        adbClosed = await sweepAdb({ db, duoplus });
      } catch { adbClosed = []; }
    };
    let result;
    try { result = await probeLines(); } finally { await sweep(); }
    return { status: 200, body: { ok: true, job, sessions: Object.keys(result.state).length, changes: result.changes.length, ...(adbClosed.length ? { adb_closed: adbClosed.length } : {}) } };
  }
  async function probeLines() {
    const gateways = (await db.query("SELECT id, origin, status FROM public.wa_gateways WHERE status = 'active' ORDER BY id")).rows;
    const tenants = (await db.query(
      `SELECT t.gateway_id, t.company, t.tenant, t.key_secret_name
         FROM public.wa_gateway_tenants t JOIN public.wa_gateways g ON g.id = t.gateway_id
        WHERE g.status = 'active' AND t.removed_at IS NULL`,
    )).rows;
    for (const gateway of gateways) gateway.tenants = tenants.filter((tenant) => tenant.gateway_id === gateway.id);
    const tenantKeys = new Set(tenants.map((tenant) => tenant.key_secret_name));
    const prev = Object.fromEntries((await db.query('SELECT session, observation FROM public.wa_line_probe_state')).rows
      .map((row) => [row.session, row.observation]));
    const companies = Object.fromEntries(await activeCompanies(db));
    const result = await runProbe({
      gateways, prev, fetchImpl: deps.fetch, resolveSecret: deps.resolveSecret, companies, now: new Date(now), db,
      // Only keys named by an active tenant row are read.
      resolveTenantKey: async (name) => {
        if (!tenantKeys.has(name)) throw new Error('unknown tenant key');
        const key = await deps.readControlSecret(name);
        if (!key) throw new Error('tenant key unavailable');
        return key;
      },
    });
    const save = async (client) => {
      for (const [session, observation] of Object.entries(result.state)) {
        await client.query(
          `INSERT INTO public.wa_line_probe_state(session, observation, updated_at) VALUES ($1, $2::text::jsonb, now())
           ON CONFLICT (session) DO UPDATE SET observation = excluded.observation, updated_at = now()`,
          [session, JSON.stringify(observation)],
        );
      }
    };
    if (typeof db.transaction === 'function') await db.transaction(save); else await save(db);
    return result;
  }
  if (job === 'usage') {
    if (!switches.dataImpulse) return { status: 503, body: { error: 'not configured', job } };
    const settings = await lineSettings(db);
    const phones = (await db.query(
      `SELECT id, company, proxy_subuser_id FROM public.wa_phones
        WHERE state IN ('reserved', 'in_use') AND company IS NOT NULL AND proxy_subuser_id IS NOT NULL`,
    )).rows;
    const client = createDataImpulseClient({ ...switches.dataImpulse, fetchImpl: deps.fetch, actor: 'edge:line-orders' });
    const result = await collectUsage({ db, client, phones, settings });
    return { status: 200, body: { ok: true, job, phones: phones.length, rows: result.rows.length, alerts: result.alerts.length } };
  }
  if (job === 'stock') {
    // A plan only: buying or renewing a phone spends money and stays a person's decision.
    const settings = await lineSettings(db);
    const phones = (await db.query('SELECT id, duoplus_id, state, renew_on::text AS renew_on FROM public.wa_phones')).rows;
    const actions = planStock({ phones, settings, now: new Date(now) });
    const purchase = actions.find((item) => item.type === 'purchase');
    return { status: 200, body: { ok: true, job, stock: phones.filter((phone) => phone.state === 'stock').length, purchase_quantity: purchase?.quantity ?? 0, renewals: actions.filter((item) => item.type === 'renewal').length } };
  }
  if (job === 'power') {
    // Records when a powered phone was seen. Power changes stay a plan (sleep mode is off by default).
    const settings = await lineSettings(db);
    const phones = (await db.query(
      `SELECT p.id, p.duoplus_id, p.state, p.power_mode, p.power_status, p.last_power_on_at, p.next_power_on_at,
              p.restricted_at, p.relink_until, o.state AS order_state
         FROM public.wa_phones p LEFT JOIN public.wa_line_service_orders o ON o.id = p.line_order_id`,
    )).rows;
    const actions = planPower({ phones, now: new Date(now), settings });
    let seen = 0;
    for (const item of actions) {
      if (item.type !== 'record_phone_seen') continue;
      await recordPhoneSeen(db, item.phone, item.at);
      seen += 1;
    }
    return { status: 200, body: { ok: true, job, seen, planned: actions.filter((item) => item.type !== 'record_phone_seen').length } };
  }
  return { status: 404, body: { error: 'not found' } };
}

async function handleTimer(request, route, deps, switches) {
  if (request.method !== 'POST') return reply(405, { error: 'method not allowed' });
  let expected;
  try { expected = await deps.readControlSecret(CRON_SECRET_NAME); } catch { return reply(503, { error: 'unavailable' }); }
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!await sameSecret(bearer, expected)) return reply(401, { error: 'unauthorized' });
  if (!switches.timers.has(route.job)) return reply(503, { error: 'timer off', job: route.job });
  try {
    const { status, body } = await runTimer(route.job, deps, switches);
    deps.log('line-orders timer', { job: route.job, status });
    return reply(status, body);
  } catch {
    deps.log('line-orders timer', { job: route.job, status: 503 });
    return reply(503, { error: 'timer failed', job: route.job });
  }
}

/**
 * The whole service. `deps`: env(name), now() -> ms, bootAt (ms, when this worker started), db
 * ({ query, transaction }), resolveCompany(origin), resolveSecret(name) for company keys, readControlSecret(name),
 * fetch, defer(promise) (EdgeRuntime.waitUntil), log(message, detail) for redacted events.
 */
export async function handleLineOrders(request, deps) {
  const route = routeOf(new URL(request.url).pathname);
  if (!route) return reply(404, { error: 'not found' });
  const switches = lineServiceSwitches(deps.env);
  return route.kind === 'order' ? handleOrder(request, route, deps, switches) : handleTimer(request, route, deps, switches);
}
