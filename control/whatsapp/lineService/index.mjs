import { randomUUID } from 'node:crypto';
import { assistedChecklist, ORDER_STATES, targetStateForStep } from './checklist.mjs';
import { assertObject, companyCallbackUrl, redact, signedJsonRequest, verifyWasselSignature } from '../lib/security.mjs';
import { automateNoCode, automateNumber, automateResume, automateRetry, automateSecret, handOver } from './automate.mjs';
import { failureNote } from './failure.mjs';
import { reservePhone } from '../stock.mjs';
import { PROXY_STEP, phoneIsFresh, proxyExit, setPhoneProxy } from './proxy.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(['create', 'code', 'pin', 'cancel']);
const TERMINAL = new Set(['live', 'cancelled', 'number_banned']);

function header(headers, name) {
  if (typeof headers?.get === 'function') return headers.get(name);
  return headers?.[name] ?? headers?.[name.toLowerCase()] ?? null;
}

function companySlug(company) {
  const slug = company?.slug ?? company?.company;
  if (typeof slug !== 'string' || !slug) throw new Error('A company is required');
  return slug;
}

function keyReference(company) {
  return company?.key_secret_name ?? company?.keySecretName ?? company?.line_service_key_secret_name;
}

async function signingKey(company, resolveSecret) {
  const reference = keyReference(company);
  if (!reference || typeof resolveSecret !== 'function') throw new Error('A Vault reference and secret resolver are required');
  const key = await resolveSecret(reference);
  if (typeof key !== 'string' || !key) throw new Error('The Vault signing key is unavailable');
  return key;
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The Vault name of a company's line-service key: the same value as its APP_WHATSAPP_LINE_SERVICE_KEY. */
export const lineServiceKeyName = slug => `line_service/${slug}`;

function originOnly(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Which company sent this request? Every company calls the same line-service address, so the request names
 * its deployment origin in `x-wassel-company` (api/_lib/whatsappLineOrders.ts) and the receiver looks the
 * company up by it, as wd-control's cloud-signup service does. `resolveCompany(origin)` answers
 * `{ slug, status, automation_enabled? }` from `fleet_companies` (or null). The result is the `company` that
 * `receive()` takes: its key is read from Vault by name, so `receive()` still checks the signature, and a
 * request naming another company fails it. Unknown, inactive or malformed companies get 401 with no detail,
 * so the answer never tells a stranger which companies exist; a failed lookup is 503.
 */
export async function companyForRequest({ headers, resolveCompany } = {}) {
  if (typeof resolveCompany !== 'function') throw new Error('A company resolver is required');
  const refused = status => Object.assign(new Error(status === 503 ? 'Company lookup unavailable' : 'Unknown line-service company'), { status });
  const origin = originOnly(header(headers, 'x-wassel-company'));
  if (!origin) throw refused(401);
  let company;
  try { company = await resolveCompany(origin); } catch { throw refused(503); }
  if (!company || company.status !== 'active' || !SLUG.test(company.slug ?? '')) throw refused(401);
  return {
    slug: company.slug,
    key_secret_name: lineServiceKeyName(company.slug),
    callback_origin: origin,
    automation_enabled: company.automation_enabled === true,
  };
}

export function lineServicePath(orderId, action) {
  if (!UUID.test(orderId ?? '') || !ACTIONS.has(action)) throw new Error('Invalid line service path');
  return `/v1/line-orders/${orderId}/${action}`;
}

async function loadOrder(db, company, orderId) {
  const result = await db.query(
    'SELECT * FROM public.wa_line_service_orders WHERE company = $1 AND company_order_id = $2',
    [companySlug(company), orderId],
  );
  if (!result.rows[0]) throw new Error('Line order not found');
  return result.rows[0];
}

function markSecretArrival(order, action, at) {
  const stepName = action === 'code' ? 'wait_for_code' : 'type_pin';
  const field = action === 'code' ? 'code_received_at' : 'pin_received_at';
  return order.checklist.map(step => step.name === stepName ? { ...step, [field]: at } : step);
}

export async function receive({
  action,
  orderId,
  rawBody,
  headers,
  company,
  resolveSecret,
  db,
  phoneStep,
  advanceOrder,
  automation,
  now = Date.now(),
} = {}) {
  if (!ACTIONS.has(action) || !UUID.test(orderId ?? '')) throw new Error('Invalid line service request');
  if (typeof rawBody !== 'string' || new TextEncoder().encode(rawBody).length > 16_384) throw new Error('Invalid line service body');
  const secret = await signingKey(company, resolveSecret);
  const valid = verifyWasselSignature({
    rawBody,
    timestamp: header(headers, 'x-wassel-timestamp'),
    signature: header(headers, 'x-wassel-signature'),
    secret,
    now,
  });
  if (!valid) {
    const error = new Error('Invalid line-service signature');
    error.status = 401;
    throw error;
  }
  let input;
  try { input = assertObject(JSON.parse(rawBody), 'Request'); } catch { throw new Error('Invalid JSON body'); }
  const at = new Date(now).toISOString();
  if (!db?.query) return { dryRun: true, action, orderId };

  if (action === 'create') {
    if (input.order_id !== orderId || !['wassel', 'official'].includes(input.kind) || !/^\+[1-9][0-9]{7,14}$/.test(input.phone_e164 ?? '')) {
      throw new Error('Invalid create order request');
    }
    const checklist = assistedChecklist();
    const automation = company.automation_enabled === true || company.automation === true;
    const requester = typeof input.requester_display_name === 'string' ? input.requester_display_name.trim().slice(0, 120) || null : null;
    await db.query(
      `INSERT INTO public.wa_line_service_orders(
         company, company_order_id, kind, phone_e164, queue, checklist, callback_origin, callback_key_secret_name, requester_name
       ) VALUES ($1, $2, $3, $4, $5, $6::text::jsonb, $7, $8, $9)
       ON CONFLICT (company, company_order_id) DO NOTHING`,
      [companySlug(company), orderId, input.kind, input.phone_e164, automation ? 'automation' : 'assisted', JSON.stringify(checklist), company.callback_origin ?? null, keyReference(company), requester],
    );
    const order = await loadOrder(db, company, orderId);
    if (order.kind !== input.kind || order.phone_e164 !== input.phone_e164) throw new Error('The order id is already used for another request');
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'inbound', 'create', 'ordered', '{}'::jsonb) ON CONFLICT DO NOTHING`,
      [order.id, `inbound:create:${orderId}`],
    );
    return { ok: true, assisted: order.queue !== 'automation', order };
  }

  const order = await loadOrder(db, company, orderId);
  if (action === 'cancel') {
    await db.query(
      `UPDATE public.wa_line_service_orders SET state = 'cancelled', queue = 'closed', updated_at = now() WHERE id = $1`,
      [order.id],
    );
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'inbound', 'cancel', 'cancelled', '{}'::jsonb) ON CONFLICT DO NOTHING`,
      [order.id, `inbound:cancel:${randomUUID()}`],
    );
    return { ok: true, state: 'cancelled', releaseRequired: !!order.phone };
  }

  const expected = action === 'code' ? 'waiting_for_code' : 'pin_needed';
  // The client does not remember the two-step PIN: a Wassel person takes over at once.
  if (action === 'pin' && input.forgotten === true) {
    if (order.state !== expected) throw new Error('This order is not waiting for a pin');
    if (typeof advanceOrder !== 'function') throw new Error('Handing over needs company callback wiring');
    const base = automationContext({ db, order, automation: automation ?? {}, advanceOrder, device: null });
    const help = await handOver({ ...base, step: 'type_pin', result: { reason: 'pin_forgotten', screen: 'pin_entry' } });
    return { ok: true, handedOver: true, help: help.help };
  }
  const value = input[action];
  if (typeof value !== 'string' || !/^\d{6}$/.test(value)) throw new Error(`A six-digit ${action} is required`);
  if (order.state !== expected) throw new Error(`This order is not waiting for a ${action}`);
  // Automatic orders type the code on the phone in the background (the company waits 15 seconds at most);
  // assisted orders keep the injected phone step.
  const automatic = order.queue === 'automation' && automation && typeof automation.deviceFor === 'function';
  if (!automatic) {
    if (typeof phoneStep !== 'function') throw new Error(`No phone step is available for this ${action}`);
    try {
      await phoneStep({ action, secret: value, order });
    } catch {
      throw new Error(`The ${action} could not be passed to the phone`);
    }
  }
  const checklist = markSecretArrival(order, action, at);
  await db.query('UPDATE public.wa_line_service_orders SET checklist = $2::text::jsonb, updated_at = now() WHERE id = $1', [order.id, JSON.stringify(checklist)]);
  await db.query(
    `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
     VALUES ($1, $2, 'inbound', $3, $4, $5::text::jsonb)`,
    [order.id, `inbound:${action}:${randomUUID()}`, `${action}_received`, order.state, JSON.stringify({ received_at: at })],
  );
  const updated = { ...order, checklist };
  const callback = typeof advanceOrder === 'function' ? await advanceOrder(updated, 'code_checking', {}, { retryWithinMs: CALLBACK_IN_REQUEST_MS }) : null;
  let background = null;
  if (automatic) {
    if (typeof advanceOrder !== 'function') throw new Error('Automatic setup needs company callback wiring');
    const run = () => runSecretAutomation({ db, order: updated, action, secret: value, automation, advanceOrder });
    const defer = typeof automation.defer === 'function' ? automation.defer : (task) => task();
    background = Promise.resolve(defer(run)).catch(() => null);
  }
  return {
    ok: true,
    order: updated,
    [`${action}ReceivedAt`]: at,
    ...(callback ? { callback } : { pendingCallback: { state: 'code_checking', detail: {} } }),
    ...(background ? { background } : {}),
  };
}

/** Store a hand-over on the control order: queue assisted, the step, the screen, when. */
export function saveHelpIn(db) {
  return async (order, help) => {
    if (!db?.query) return;
    await db.query(
      `UPDATE public.wa_line_service_orders
          SET queue = CASE WHEN queue = 'closed' THEN queue ELSE 'assisted' END,
              automation = coalesce(automation, '{}'::jsonb) || jsonb_build_object('help', $2::text::jsonb),
              updated_at = now()
        WHERE id = $1`,
      [order.id, JSON.stringify(redact(help))],
    );
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'internal', 'automation_hand_over', $3, $4::text::jsonb)`,
      [order.id, `automation:help:${randomUUID()}`, order.state ?? null, JSON.stringify(redact(help))],
    );
  };
}

export function saveWrongCodesIn(db) {
  return async (order, count) => {
    if (!db?.query) return;
    await db.query(
      `UPDATE public.wa_line_service_orders
          SET automation = coalesce(automation, '{}'::jsonb) || jsonb_build_object('wrong_codes', $2::integer), updated_at = now()
        WHERE id = $1`,
      [order.id, count],
    );
  };
}

export function saveResendsIn(db) {
  return async (order, count) => {
    if (!db?.query) return;
    await db.query(
      `UPDATE public.wa_line_service_orders
          SET automation = coalesce(automation, '{}'::jsonb) || jsonb_build_object('resends', $2::integer), updated_at = now()
        WHERE id = $1`,
      [order.id, count],
    );
  };
}

/**
 * The company moved the order to live (its gateway reported WORKING): Control's own order follows, closed, and its
 * phone becomes in use. Runs once; a second call changes nothing.
 */
export function markLiveIn(db) {
  return async (order) => {
    if (!db?.query) return false;
    const save = async (client) => {
      const updated = await client.query(
        `UPDATE public.wa_line_service_orders
            SET state = 'live', queue = 'closed', failure_reason = NULL,
                automation = (coalesce(automation, '{}'::jsonb) - 'help') || jsonb_build_object('live_at', now()::text),
                updated_at = now()
          WHERE id = $1 AND state <> 'live' AND state NOT IN ('cancelled', 'number_banned')
          RETURNING id, phone`,
        [order.id],
      );
      const row = updated.rows[0];
      if (!row) return false;
      await client.query(
        `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
         VALUES ($1, $2, 'internal', 'company_live', 'live', '{}'::jsonb) ON CONFLICT DO NOTHING`,
        [order.id, `company:live:${order.id}`],
      );
      if (row.phone) {
        await client.query(
          `UPDATE public.wa_phones SET state = 'in_use', updated_at = now()
            WHERE id = $1 AND line_order_id = $2 AND state = 'reserved'`,
          [row.phone, order.id],
        );
      }
      return true;
    };
    return typeof db.transaction === 'function' ? db.transaction(save) : save(db);
  };
}

/**
 * Log where the phone's internet comes out (DuoPlus's proxy check on the phone's own proxy): only the address, city,
 * region and country, as an internal event on the order. `probe(order)` answers those fields or null.
 */
export function exitLoggerIn(db, probe) {
  return async (order, step) => {
    if (!db?.query || typeof probe !== 'function') return null;
    const exit = await probe(order);
    const detail = exit
      ? { step, ip: exit.ip ?? null, city: exit.city ?? null, region: exit.region ?? null, country: exit.country ?? null, ...(exit.source ? { source: exit.source } : {}) }
      : { step, ip: null, unreadable: true };
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'internal', 'proxy_exit', $3, $4::text::jsonb)`,
      [order.id, `proxy:exit:${randomUUID()}`, order.state ?? null, JSON.stringify(detail)],
    );
    return detail;
  };
}

/** The exit check for one order's phone, through a DuoPlus client: see proxy.mjs `proxyExit`. */
export function exitProbeFor(db, duoplus) {
  return async (order) => {
    let duoplusId = order.duoplus_id ?? null;
    if (!duoplusId && order.phone && db?.query) {
      duoplusId = (await db.query('SELECT duoplus_id FROM public.wa_phones WHERE id = $1', [order.phone])).rows[0]?.duoplus_id ?? null;
    }
    return duoplusId ? proxyExit(duoplus, duoplusId) : null;
  };
}

export function saveWrongPinsIn(db) {
  return async (order, count) => {
    if (!db?.query) return;
    await db.query(
      `UPDATE public.wa_line_service_orders
          SET automation = coalesce(automation, '{}'::jsonb) || jsonb_build_object('wrong_pins', $2::integer), updated_at = now()
        WHERE id = $1`,
      [order.id, count],
    );
  };
}

/** Keep something on the order's automation note (what was asked of WhatsApp, WhatsApp's wait, ...). */
export function markIn(db) {
  return async (order, patch) => {
    if (db?.query) {
      await db.query(
        `UPDATE public.wa_line_service_orders SET automation = coalesce(automation, '{}'::jsonb) || $2::text::jsonb WHERE id = $1`,
        [order.id, JSON.stringify(patch)],
      );
    }
    order.automation = { ...(order.automation ?? {}), ...patch };
  };
}

/** How long a limit without a waiting time ("Couldn't send an SMS") keeps WhatsApp from being cleared. */
export const LIMIT_WITHOUT_TIME_HOURS = 24;

/**
 * Put WhatsApp back to its first start, only to remove an unfinished sign-up of an EARLIER order at the start of a
 * fresh one. Refused when this order already asked WhatsApp for anything, when the phone is not this order's fresh
 * phone (proxy.mjs phoneIsFresh), or when this number's or this phone's last orders met a wait or limit that still
 * runs: clearing is never a way past WhatsApp's limits. Logged on the order. Answers whether it was cleared.
 */
export function clearLeftOverIn(db) {
  return async (order, device) => {
    if (!db?.query || typeof device?.clearApp !== 'function' || !order?.phone) return false;
    const { rows } = await db.query(
      `SELECT p.*, coalesce(o.automation, '{}'::jsonb) AS note, EXISTS (
          SELECT 1 FROM public.wa_line_service_orders x
           WHERE (x.phone = o.phone OR x.phone_e164 = o.phone_e164)
             AND ((x.automation ->> 'wait_until')::timestamptz > now()
               OR (x.automation ->> 'limited_at')::timestamptz > now() - make_interval(hours => $2::integer)
               OR x.automation #>> '{help,reason}' = 'whatsapp_login_blocked' AND x.updated_at > now() - make_interval(hours => $2::integer))
        ) AS limited
         FROM public.wa_line_service_orders o JOIN public.wa_phones p ON p.id = o.phone
        WHERE o.id = $1 AND o.state IN ('ordered', 'phone_ready', 'needs_help')`,
      [order.id, LIMIT_WITHOUT_TIME_HOURS],
    );
    const phone = rows[0];
    if (!phone || phone.limited || phone.note.sms_requested_at || phone.note.voice_requested_at) return false;
    if (!await phoneIsFresh(db, order, phone)) return false;
    const cleared = await device.clearApp();
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'internal', 'whatsapp_cleared', $3, $4::text::jsonb)`,
      [order.id, `cleared:${randomUUID()}`, order.state ?? null, JSON.stringify({ why: 'unfinished sign-up of an earlier order', cleared })],
    );
    return cleared;
  };
}

/** WhatsApp's wait for this number that still runs, from any order of it: `sms_limited_wait_5h_3m`, or null. */
export async function numberWait(db, order) {
  if (!db?.query || !order?.phone_e164) return null;
  const { rows } = await db.query(
    // Re-check of review 17, I4: a wait WhatsApp gave without a length that we could read ("try again tomorrow", "at
    // 10:42 PM") keeps only limited_at; it counts as LIMIT_WITHOUT_TIME_HOURS, as for clearing. A wait with a length wins.
    `SELECT ceil(extract(epoch FROM max(until) - now()) / 60)::integer AS minutes
       FROM (SELECT coalesce((automation ->> 'wait_until')::timestamptz,
                             (automation ->> 'limited_at')::timestamptz + make_interval(hours => $2::integer)) AS until
               FROM public.wa_line_service_orders WHERE phone_e164 = $1) AS waits
      WHERE until > now()`,
    [order.phone_e164, LIMIT_WITHOUT_TIME_HOURS],
  );
  const minutes = Number(rows[0]?.minutes ?? 0);
  return minutes > 0 ? `sms_limited_wait_${Math.floor(minutes / 60)}h_${minutes % 60}m` : null;
}

/** One robot run per order: a run holds the order for this long and says so again every RUN_RENEW_MS while it lives. */
export const RUN_LEASE_SECONDS = 60;
const RUN_RENEW_MS = 20_000;
const RUN_POLL_MS = 3_000;
/** How long a typed code waits for the run before it (the voice-call run stops within a few seconds). */
const CODE_WAITS_MS = 120_000;
const RUN_FREE = "coalesce((automation #>> '{run,until}')::timestamptz, '-infinity'::timestamptz) < now()";
const runNote = (param) => `jsonb_build_object('run', jsonb_build_object('id', ${param}::text, 'until', (now() + make_interval(secs => ${RUN_LEASE_SECONDS}))::text))`;
export const BUSY = Symbol('another run holds this order');

/**
 * Do `work` as the order's only robot run. `id`: the hold a timer already took with the order, in one
 * statement. Waits at most `waitMs` for a run that holds it, then answers BUSY. A killed worker stops renewing, so its
 * hold ends by itself. The order's `updated_at` is left alone (the no-code timer counts from it).
 */
export async function runAlone({ db, order, id = null, waitMs = 0, sleep = pause }, work) {
  if (!db?.query || !order?.id) return work();
  const run = id ?? randomUUID();
  for (const started = Date.now(); ;) {
    const taken = (await db.query(
      `UPDATE public.wa_line_service_orders SET automation = coalesce(automation, '{}'::jsonb) || ${runNote('$2')}
        WHERE id = $1 AND (${RUN_FREE} OR automation #>> '{run,id}' = $2) RETURNING automation`, [order.id, run],
    )).rows[0];
    // What the run before this one left on the order counts for this one.
    if (taken) { order.automation = taken.automation; break; }
    const held = (await db.query(`SELECT NOT (${RUN_FREE}) AS held FROM public.wa_line_service_orders WHERE id = $1`, [order.id])).rows[0]?.held;
    // Freed between the two looks (review 17, M1): try to take it again, never work without it.
    if (held === false) { if (Date.now() - started > waitMs + RUN_POLL_MS) return BUSY; continue; }
    if (held !== true) break;
    if (Date.now() + RUN_POLL_MS - started > waitMs) return BUSY;
    await sleep(RUN_POLL_MS);
  }
  order.robot_run = run;
  let over = false;
  let timer = null;
  const renew = () => {
    timer = setTimeout(async () => {
      if (over) return;
      try {
        await db.query(`UPDATE public.wa_line_service_orders SET automation = automation || ${runNote('$2')} WHERE id = $1 AND automation #>> '{run,id}' = $2`, [order.id, run]);
      } catch { /* said again in RUN_RENEW_MS */ }
      if (!over) renew();
    }, RUN_RENEW_MS);
    timer?.unref?.();
  };
  renew();
  try { return await work(); } finally {
    over = true;
    clearTimeout(timer);
    try { await db.query("UPDATE public.wa_line_service_orders SET automation = automation - 'run' WHERE id = $1 AND automation #>> '{run,id}' = $2", [order.id, run]); } catch { /* ends by itself */ }
  }
}

/** States in which nothing may be done for an order any more. */
const CLOSED = new Set(['cancelled', 'number_banned']);

/** The company closed the order and its message has not arrived yet: Control's row follows now. */
async function closeAsCompany(db, order, state) {
  try {
    await db.query(
      `UPDATE public.wa_line_service_orders SET state = $2, queue = 'closed', updated_at = now()
        WHERE id = $1 AND state NOT IN ('live', 'cancelled', 'number_banned')`,
      [order.id, state],
    );
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'internal', 'company_closed', $3, '{}'::jsonb) ON CONFLICT DO NOTHING`,
      [order.id, `company:closed:${order.id}`, state],
    );
  } catch { /* the company's own message closes it */ }
}

/**
 * Why a run must stop now, or null. 'superseded': the order left the state this run works in (`expect`), e.g. the
 * customer typed the code, or another run holds the order by now. 'cancelled': the order is cancelled (or its number
 * banned). The company's cancel can reach Control late (16 Dec 2026: 20 minutes), so with `ask` the company is asked too,
 * and Control's row follows its answer. A company that does not answer does not stop the run (`silent` is told), and
 * neither does our own database: then the company alone answers. `states` is told where the
 * order stands at both, only when the company answered.
 */
export function stillWantedIn(db, { expect = null, companyState = null } = {}) {
  return async (order, { ask = false, silent = null, states = null } = {}) => {
    if (!db?.query || !order?.id) return null;
    let now = null;
    let known = true;
    try { now = (await db.query("SELECT state, automation #>> '{run,id}' AS run FROM public.wa_line_service_orders WHERE id = $1", [order.id])).rows[0] ?? null; } catch { known = false; }
    if (CLOSED.has(now?.state)) return 'cancelled';
    if (expect && now?.state && now.state !== expect) return 'superseded';
    // The hold is another run's, or was taken away: this run works on an order that is not its own any more.
    if (known && order.robot_run && now?.run !== order.robot_run) return 'superseded';
    if (!ask) return null;
    if (typeof companyState !== 'function') { if (!known) silent?.(); return null; }
    const there = await companyState(order).catch(() => { silent?.(); return null; });
    if (there) states?.({ control: now?.state ?? null, company: there });
    if (!CLOSED.has(there)) return null;
    await closeAsCompany(db, order, there);
    return 'cancelled';
  };
}

function automationContext({ db, order, automation, advanceOrder, device, expect = null }) {
  return {
    order,
    device,
    advanceOrder,
    getPairingCode: automation.getPairingCode,
    profile: typeof automation.profileFor === 'function' ? automation.profileFor(order) : automation.profile,
    saveHelp: automation.saveHelp ?? saveHelpIn(db),
    saveWrongCodes: automation.saveWrongCodes ?? saveWrongCodesIn(db),
    wrongCodes: Number(order.automation?.wrong_codes ?? 0) || 0,
    saveWrongPins: automation.saveWrongPins ?? saveWrongPinsIn(db),
    wrongPins: Number(order.automation?.wrong_pins ?? 0) || 0,
    saveResends: automation.saveResends ?? saveResendsIn(db),
    markLive: automation.markLive ?? markLiveIn(db),
    mark: automation.mark ?? markIn(db),
    clearLeftOver: automation.clearLeftOver ?? clearLeftOverIn(db),
    saveResume: automation.saveResume ?? saveResumeIn(db),
    companyState: automation.companyState,
    stillWanted: automation.stillWanted ?? stillWantedIn(db, { expect, companyState: automation.companyState }),
    logExit: automation.logExit,
    liveChecks: automation.liveChecks,
    liveCheckMs: automation.liveCheckMs,
    runOptions: automation.runOptions,
    callFallback: automation.callFallback === true,
  };
}

/** One line on the order's own steps (wa_line_service_events, internal kind 'adb'): what was asked and what DuoPlus did. */
export function adbLoggerIn(db) {
  return async (order, detail) => {
    if (!db?.query || !order?.id) return;
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'internal', 'adb', $3, $4::text::jsonb)`,
      [order.id, `adb:${detail.action}:${randomUUID()}`, order.state ?? null, JSON.stringify(detail)],
    );
  };
}

const ADB_POLLS = 3;
const ADB_POLL_MS = 2_000;
const ADB_CLOSE_PAUSES_MS = [2_000, 5_000, 10_000, 20_000, 25_000];

/**
 * ADB for one robot run on the order's own phone (the ⋮ menu's "Linked devices" row is tapped by its position, read from
 * a uiautomator dump that needs ADB). `open()` before any screen work: read `adb_status`, open it when off, read again a
 * few times. `close()` at the end of the run, always (success, hand-over, failure, time budget): the robot never leaves
 * remote ADB open on a phone that holds a line. Neither throws; each logs one step on the order. No key is ever logged.
 */
export function phoneAdb({ duoplus, phoneId, order, log = async () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), polls = ADB_POLLS, pollMs = ADB_POLL_MS, step = null } = {}) {
  const usable = typeof phoneId === 'string' && phoneId && typeof duoplus?.openAdb === 'function' && typeof duoplus?.closeAdb === 'function';
  const note = async (detail) => { try { await log(order, { step, ...detail }); } catch { /* a log line only */ } };
  const isOn = async () => {
    if (typeof duoplus?.info !== 'function') return null;
    try { return Number((await duoplus.info(phoneId))?.adb_status) === 1; } catch { return null; }
  };
  let on = false;
  return {
    get on() { return on; },
    async open() {
      if (!usable) { await note({ action: 'open', result: 'unavailable' }); return 'unavailable'; }
      if (await isOn() === true) { on = true; await note({ action: 'open', result: 'already_on' }); return 'already_on'; }
      try {
        await duoplus.openAdb([phoneId], { apply: true });
      } catch (error) {
        await note({ action: 'open', result: 'refused', why: String(error?.failReasons ?? '').slice(0, 120) || null });
        return 'refused';
      }
      for (let poll = 0; poll < polls; poll += 1) {
        const state = await isOn();
        if (state === true || state === null) { on = true; break; }
        await sleep(pollMs);
      }
      await note({ action: 'open', result: on ? 'opened' : 'not_on' });
      return on ? 'opened' : 'not_on';
    },
    /** Before a position tap: open again if the first open did not take (e.g. the phone was still starting). */
    async ensure() {
      if (on) return true;
      const result = await this.open();
      return result === 'opened' || result === 'already_on';
    },
    async close() {
      if (!usable) return 'unavailable';
      // Switching off twice harms nothing: tried for about a minute, so a short outage does not leave it open.
      for (let attempt = 0; ; attempt += 1) try {
        await duoplus.closeAdb([phoneId], { apply: true });
        on = false;
        await note({ action: 'close', result: 'closed' });
        return 'closed';
      } catch (error) {
        // DuoPlus's own refusal is an answer; only a connection that is down is tried again.
        const refused = error?.failReasons !== undefined || (Number(error?.code) > 0 && Number(error.code) < 500) || /HTTP request failed \(4\d\d\)/.test(String(error?.message ?? ''));
        if (!refused && attempt < ADB_CLOSE_PAUSES_MS.length) { await sleep(ADB_CLOSE_PAUSES_MS[attempt]); continue; }
        await note({ action: 'close', result: 'close_failed', why: String(error?.failReasons ?? '').slice(0, 120) || null });
        return 'close_failed';
      }
    },
  };
}

/** The device with ADB made sure of right before each position tap. */
function withAdbTaps(device, adb) {
  if (typeof device?.tapAt !== 'function') return device;
  return {
    ...device,
    async tapAt(selector) { await adb.ensure(); return device.tapAt(selector); },
    ...(typeof device.clearApp === 'function' ? { async clearApp() { return await adb.ensure() && device.clearApp(); } } : {}),
  };
}

/** The way to DuoPlus is down (no answer, or a 5xx): nothing was refused, the phone may be fine. */
const isConnectionDown = (error) => ['TypeError', 'TimeoutError', 'AbortError'].includes(error?.name) || Number(error?.code) >= 500
  || /temporarily unavailable|HTTP request failed \(5\d\d\)/.test(String(error?.message ?? ''));

async function withDevice({ db, order, automation, advanceOrder, expect = null }, step, run) {
  const base = automationContext({ db, order, automation, advanceOrder, device: null, expect });
  let device;
  const held = [order.phone_e164, base.profile?.businessName].filter(Boolean);
  const keepWhy = (error, reason) => {
    const note = failureNote(error, held);
    try { automation.log?.('line robot error', { order: order.id, step, reason, ...note }); } catch { /* a log line only */ }
    return note;
  };
  try {
    device = await automation.deviceFor(order);
    if (!device) throw new Error('no device');
  } catch (error) {
    const note = keepWhy(error, 'phone_unreachable');
    // Still down when a later run starts: a run after that goes on. A code that was not typed yet is gone with this run.
    if (isConnectionDown(error) && (order.state !== 'code_checking' || order.automation?.typed)) {
      const later = await base.saveResume(order, 'restart', 'phone_unreachable').catch(() => null);
      if (later) return later;
    }
    return handOver({ ...base, step, result: { reason: 'phone_unreachable', ...note } });
  }
  // ADB on for this run only, on this order's own phone; closed in `finally`, whatever the run ends with.
  const adb = phoneAdb({
    duoplus: automation.duoplus, phoneId: device.id ?? order.duoplus_id ?? null, order, step,
    log: automation.logAdb ?? adbLoggerIn(db), sleep: automation.adbSleep,
  });
  try {
    await adb.open();
    return await run({ ...base, device: withAdbTaps(device, adb) });
  } catch (error) {
    // The company refused a callback because the order had moved on or was cancelled: not a failure.
    const moved = await base.stillWanted(order, { ask: true });
    if (moved) return { status: moved };
    // The company could not be reached for a whole minute: the timer's next run asks it where the order stands and goes on.
    if (error?.companyDown === true) {
      const later = await base.saveResume(order, 'restart', 'company_unreachable').catch(() => null);
      if (later) return later;
    }
    // A company callback or the database failed mid-step: the order is still handed to a person, with the real reason.
    const note = keepWhy(error, 'automation_error');
    try { return await handOver({ ...base, device, step, result: { reason: `automation_error_${note.error}`, ...note } }); } catch (failure) { keepWhy(failure, 'hand_over_failed'); return { status: 'failed', step }; }
  } finally {
    await adb.close();
  }
}

export async function runSecretAutomation({ db, order, action, secret, automation, advanceOrder }) {
  const step = action === 'code' ? 'type_code' : 'type_pin';
  const left = Number.isFinite(automation.deadline) ? automation.deadline - Date.now() - NUMBER_STEP_RESERVE_MS : CODE_WAITS_MS;
  const done = await runAlone({ db, order, waitMs: Math.max(0, Math.min(CODE_WAITS_MS, left)), sleep: automation.sleep },
    () => withDevice({ db, order, automation, advanceOrder }, step, (context) => automateSecret(context, action, secret)));
  if (done !== BUSY) return done;
  return handOver({ ...automationContext({ db, order, automation, advanceOrder, device: null }), step, result: { reason: 'robot_busy' } });
}

/**
 * The phone this order already holds (a retry from reserve_phone, set_proxy or power_on keeps it), or a newly
 * reserved stock phone. Reserving a second phone for the same order would break the one-phone-per-order rule.
 */
async function phoneForOrder(db, order) {
  if (order.phone && db?.query) {
    const held = await db.query(
      `SELECT * FROM public.wa_phones WHERE id = $1 AND line_order_id = $2 AND state = 'reserved'`,
      [order.phone, order.id],
    );
    if (held.rows[0]) return held.rows[0];
  }
  return reservePhone(db, order.id, order.company ?? null);
}

/** Steps a retry resumes by starting the order again from the phone. */
const START_STEPS = new Set(['reserve_phone', PROXY_STEP, 'power_on']);

/**
 * Start an automatic order: reserve a stock phone, put its internet through a Saudi mobile proxy (proxy.mjs),
 * power it on (only within the configured price ceiling), tell the company the phone is ready, then enter the
 * number. Anything missing hands the order to a person.
 */
export async function startLineAutomation(options) {
  const { db, order, automation } = options;
  if (order.queue !== 'automation' || !automation || typeof automation.deviceFor !== 'function') return { status: 'assisted' };
  const done = await runAlone({ db, order }, () => startLine(options));
  return done === BUSY ? { status: 'busy' } : done;
}

async function startLine({ db, order, automation, advanceOrder, duoplus, power = {} }) {
  const base = automationContext({ db, order, automation, advanceOrder, device: null });
  // WhatsApp told this number to wait, and the wait still runs: no phone is touched and nothing is asked again. A new
  // order is not a way around it.
  const wait = await numberWait(db, order);
  if (wait) return handOver({ ...base, step: 'enter_number', result: { reason: wait } });
  // Cancelled before the robot began (or between two starts): no phone is taken or switched on.
  const closed = await base.stillWanted(order, { ask: true });
  if (closed) return { status: closed };
  let phone;
  try {
    phone = await phoneForOrder(db, order);
  } catch {
    return handOver({ ...base, step: 'reserve_phone', result: { reason: 'stock_unavailable' } });
  }
  if (!phone) return handOver({ ...base, step: 'reserve_phone', result: { reason: 'no_stock_phone' } });
  if (db?.query) await db.query('UPDATE public.wa_line_service_orders SET phone = $2, updated_at = now() WHERE id = $1', [order.id, phone.id]);
  // No phone serves an order before its traffic goes through a Saudi mobile proxy.
  let internet;
  try {
    internet = await setPhoneProxy({ db, order, phone, duoplus, proxy: automation.proxy });
  } catch {
    internet = { ok: false, reason: 'proxy_setup_failed' };
  }
  // A resumed order that met a worker with too little time left is marked again, not handed over (review, 16 Dec).
  if (!internet.ok && internet.reason === 'time_budget' && order.automation?.start_resumes) {
    const again = await markResume(db, order, false);
    if (again) return again;
  }
  if (!internet.ok) return handOver({ ...base, step: PROXY_STEP, result: { reason: internet.reason } });
  // A resumed order's phone may still be starting (DuoPlus status 10): treated as starting, so nothing is tapped
  // before its screen answers.
  let starting = false;
  // The row's power_status is only a note: DuoPlus's real status decides (a row left 'on' for a phone that is off would
  // skip the power-on and wait for nothing).
  const real = await phoneStatus(duoplus, phone.duoplus_id);
  if (real === 10 || real === 11) starting = true;
  if (phone.power_status !== 'on' || (real !== null && real !== 1 && real !== 10)) {
    const powered = await powerPhoneOn({ duoplus, phone, power });
    if (!powered.ok) return handOver({ ...base, step: 'power_on', result: { reason: powered.reason } });
    starting = powered.starting === true;
    if (db?.query) {
      try { await db.query(`UPDATE public.wa_phones SET power_status = 'on', updated_at = now() WHERE id = $1`, [phone.id]); } catch { /* the row's note only */ }
    }
  }
  // Run 1 of test B (16 Dec 2026): a phone just switched on has no cloud IP for a while (DuoPlus status 10 for about
  // 6.5 minutes that day), and the device could not be reached, so the order went to a person 15 s after the order.
  // Wait for status 1 and an IP first. A phone still starting when this run's time is up is not handed to a person:
  // the order is marked to start again (the `nocode` timer's resume, every minute), for up to START_RESUME_MINUTES.
  if (!await waitForCloudIp(duoplus, phone.duoplus_id, power, automation.deadline)) {
    // Anything but a phone that is off (status 2) is given more time: starting, configuring, on without an IP yet, or
    // unreadable. The limit is time since the first mark (START_RESUME_MINUTES), not a count of runs.
    const status = await phoneStatus(duoplus, phone.duoplus_id);
    if (status !== 2) {
      const again = await markResume(db, order, true);
      if (again) return again;
    }
    return handOver({ ...base, step: 'power_on', result: { reason: 'phone_not_ready' } });
  }
  const withPhone = { ...order, phone: phone.id, duoplus_id: phone.duoplus_id };
  return withDevice({ db, order: withPhone, automation, advanceOrder }, 'enter_number', async (context) => {
    // A phone that was just switched on takes about 90 s to start (seen 6 Dec 2026); nothing is tapped before it answers.
    if (starting && !await phoneAnswers(context.device, power, { duoplus, imageId: phone.duoplus_id })) {
      return handOver({ ...context, step: 'power_on', result: { reason: 'phone_not_ready' } });
    }
    await advanceOrder(withPhone, 'phone_ready', {});
    return automateNumber(context);
  });
}

const CLOUD_IP_POLL_MS = 5_000;
const CLOUD_IP_TIMEOUT_MS = 300_000;
/** What the number step needs after the wait (open the app, type the number, the SMS request). */
export const NUMBER_STEP_RESERVE_MS = 120_000;

/**
 * Wait until DuoPlus lists the phone as on (status 1) with its cloud IP, which the device control needs. Polls every
 * 5 s for at most 5 minutes, and never past the run's deadline less the number step's time. An unreadable list is
 * read again. Answers true when the phone is up; true at once when the client cannot list (tests, dry runs).
 */
export async function waitForCloudIp(duoplus, imageId, power = {}, deadline = null, now = () => Date.now()) {
  if (typeof duoplus?.list !== 'function' || !imageId) return true;
  const wait = typeof power.sleep === 'function' ? power.sleep : pause;
  const poll = Number.isFinite(power.cloudIpPollMs) ? Math.max(0, power.cloudIpPollMs) : CLOUD_IP_POLL_MS;
  const limit = Number.isFinite(power.cloudIpTimeoutMs) ? Math.max(0, power.cloudIpTimeoutMs) : CLOUD_IP_TIMEOUT_MS;
  const started = now();
  const stopAt = Math.min(started + limit, Number.isFinite(deadline) ? deadline - NUMBER_STEP_RESERVE_MS : Infinity);
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    let item = null;
    try {
      const listed = await duoplus.list({ image_id: [imageId], pagesize: 1 });
      item = (Array.isArray(listed?.list) ? listed.list : []).find((entry) => entry?.id === imageId) ?? null;
    } catch { item = null; }
    if (Number(item?.status) === 1 && typeof item?.ip === 'string' && item.ip) return true;
    if (now() + poll > stopAt) return false;
    await wait(poll);
  }
  return false;
}

const POWER_TRIES = 3;
const POWER_RETRY_MS = 10_000;
const READY_POLL_MS = 5_000;
const READY_TIMEOUT_MS = 150_000;
/** A refusal by our own price guard or wiring: trying again cannot help. */
const POWER_NOT_ALLOWED = /price ceiling|ceiling must be configured|estimated price|audit database client|injected fetch|no DuoPlus client/i;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** DuoPlus status 1 is on and 10 is starting: either way the phone needs no second power-on. Answers that status, or null. */
async function phoneOnOrStarting(duoplus, imageId) {
  if (typeof duoplus?.status !== 'function') return null;
  try {
    const data = await duoplus.status([imageId]);
    const row = (Array.isArray(data?.list) ? data.list : []).find((item) => item?.id === imageId);
    const status = Number(row?.status);
    return status === 1 || status === 10 ? status : null;
  } catch {
    return null;
  }
}

/**
 * Switch the reserved phone on within the configured price ceiling. DuoPlus can refuse a power-on for a moment, e.g.
 * right after the phone's proxy was changed (seen 6 Dec 2026: "1 failed item", then the same call worked a minute
 * later), so a provider refusal is tried again (3 tries, 10 s apart). A phone already on or starting is not powered
 * on again. Our own price guard's refusal is final: `power_on_not_allowed`; three provider refusals: `power_on_failed`.
 * `starting` says whether the phone is still starting (just powered on, or DuoPlus status 10), so the robot waits.
 */
export async function powerPhoneOn({ duoplus, phone, power = {} }) {
  if (typeof duoplus?.powerOn !== 'function') return { ok: false, reason: 'power_on_not_allowed' };
  const tries = Math.max(1, Number.isSafeInteger(power.tries) ? power.tries : POWER_TRIES);
  const wait = typeof power.sleep === 'function' ? power.sleep : pause;
  // DuoPlus status 11 ("configuring", e.g. right after the proxy changed) refuses a power-on: wait it out first.
  if (!await waitWhileConfiguring(duoplus, phone.duoplus_id, power, wait)) return { ok: false, reason: 'phone_configuring' };
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    const status = await phoneOnOrStarting(duoplus, phone.duoplus_id);
    if (status !== null) return { ok: true, starting: status === 10 };
    try {
      await duoplus.powerOn([phone.duoplus_id], { apply: true, priceCeilingUsd: power.priceCeilingUsd, estimatedPriceUsd: power.estimatedPriceUsd });
      return { ok: true, starting: true };
    } catch (error) {
      if (POWER_NOT_ALLOWED.test(String(error?.message ?? ''))) return { ok: false, reason: 'power_on_not_allowed' };
      if (attempt < tries) await wait(Number.isFinite(power.retryDelayMs) ? power.retryDelayMs : POWER_RETRY_MS);
    }
  }
  return { ok: false, reason: 'power_on_failed' };
}

const CONFIGURING = 11;
const CONFIGURING_POLL_MS = 5_000;
const CONFIGURING_TIMEOUT_MS = 120_000;

/**
 * Wait while DuoPlus says the phone is configuring (status 11), polling 5 s apart for at most 120 s. Answers false
 * when it is still configuring at the end; an unreadable status does not wait.
 */
export async function waitWhileConfiguring(duoplus, imageId, power = {}, wait = pause) {
  const poll = Number.isFinite(power.configuringPollMs) ? Math.max(0, power.configuringPollMs) : CONFIGURING_POLL_MS;
  const tries = Number.isSafeInteger(power.configuringTries) && power.configuringTries > 0
    ? power.configuringTries
    : Math.floor(CONFIGURING_TIMEOUT_MS / Math.max(poll, 1)) + 1;
  for (let attempt = 1; attempt <= Math.min(tries, 1_000); attempt += 1) {
    if (await phoneStatus(duoplus, imageId) !== CONFIGURING) return true;
    if (attempt < tries) await wait(poll);
  }
  return false;
}

/** DuoPlus's power status of one phone (1 on, 2 off, 10 starting, 11 configuring …), or null when it cannot be read. */
async function phoneStatus(duoplus, imageId) {
  if (typeof duoplus?.status !== 'function') return null;
  try {
    const data = await duoplus.status([imageId]);
    const row = (Array.isArray(data?.list) ? data.list : []).find((item) => item?.id === imageId);
    const status = Number(row?.status);
    return Number.isFinite(status) ? status : null;
  } catch {
    return null;
  }
}

/**
 * Wait until a phone that was just switched on can take actions: DuoPlus says it is on (status 1) and its screen
 * can be read with elements on it. Recorded 6 Dec 2026: the agent's ready() answered true one second after power-on
 * while the phone was still starting (status 10), and the first action failed; a start took 20 to 90 s that day.
 * Polls 5 s apart, at most 150 s. Waits while the status is readable and not 1, while the screen has no elements, or
 * while the agent says it is not ready. The run's time budget ends the wait as not ready. An unreadable status, or
 * any other agent answer, means the agent is up: the step goes on and handles it as before.
 */
export async function phoneAnswers(device, power = {}, { duoplus = null, imageId = null } = {}) {
  if (typeof device?.readScreen !== 'function') return true;
  const wait = typeof power.sleep === 'function' ? power.sleep : pause;
  const poll = Number.isFinite(power.readyPollMs) ? Math.max(0, power.readyPollMs) : READY_POLL_MS;
  const tries = Number.isSafeInteger(power.readyTries) && power.readyTries > 0
    ? power.readyTries
    : Math.floor(READY_TIMEOUT_MS / Math.max(poll, 1)) + 1;
  for (let attempt = 1; attempt <= Math.min(tries, 1_000); attempt += 1) {
    const status = imageId ? await phoneStatus(duoplus, imageId) : null;
    if (status === null || status === 1) {
      try {
        const screen = await device.readScreen();
        if (Array.isArray(screen?.nodes) && screen.nodes.length > 0) return true;
      } catch (error) {
        if (error?.reason === 'time_budget' || /time budget|used its time/i.test(String(error?.message ?? ''))) return false;
        if (error?.reason !== 'not_ready' && !/not ready/i.test(String(error?.message ?? ''))) return true;
      }
    }
    if (attempt < tries) await wait(poll);
  }
  return false;
}

/** Pauses between the tries of a callback (about a minute in all); only a lost connection or a 5xx is tried again. */
const CALLBACK_PAUSES_MS = [1_000, 3_000, 6_000, 10_000, 15_000, 20_000];
/** `receive()` answers the company within its 15 s: no new try of the callback inside it starts later than this. */
export const CALLBACK_IN_REQUEST_MS = 10_000;

/**
 * Send one signed callback, up to seven times with the same body, so the same event id: the company knows it has it
 * already when only its answer was lost. A refusal (4xx) is final at once.
 */
async function sendCallback(request, { fetchImpl, sleep = pause, retryWithinMs = Infinity }) {
  const started = Date.now();
  for (let attempt = 0; ; attempt += 1) {
    let failure;
    try {
      const response = await fetchImpl(request.url, {
        method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(15_000),
      });
      if (response?.ok !== false && Number(response?.status ?? 200) < 400) return response;
      failure = Object.assign(new Error('The company refused the line-order callback'), { status: Number(response?.status ?? 0) || null });
      if (!(failure.status >= 500)) throw failure;
    } catch (error) {
      if (error?.status && error.status < 500) throw error;
      failure = error;
    }
    const wait = CALLBACK_PAUSES_MS[attempt];
    if (wait === undefined || Date.now() + wait - started > retryWithinMs) throw Object.assign(failure, { companyDown: true });
    await sleep(wait);
  }
}

export async function advance(order, state, detail = {}, options = {}) {
  if (!ORDER_STATES.includes(state)) throw new Error('Invalid company order state');
  const company = options.company ?? {
    slug: order.company,
    callback_origin: order.callback_origin,
    key_secret_name: order.callback_key_secret_name,
  };
  const secret = await signingKey(company, options.resolveSecret);
  const eventId = options.eventId ?? randomUUID();
  if (typeof eventId !== 'string' || !eventId || eventId.length > 200) throw new Error('Invalid event id');
  if (options.db?.query) {
    const replay = await options.db.query(
      'SELECT 1 FROM public.wa_line_service_events WHERE order_id = $1 AND event_id = $2',
      [order.id, eventId],
    );
    if (replay.rows.length > 0) return { ok: true, replay: true, eventId };
  }
  // Tell the company who takes the WhatsApp code: the app only when this order runs on automation.
  const codeEntry = order.queue === 'automation' ? 'app' : 'person';
  const body = { event_id: eventId, order_id: order.company_order_id, state, detail: { code_entry: codeEntry, ...redact(assertObject(detail, 'detail')) } };
  const request = signedJsonRequest({
    url: companyCallbackUrl(company.callback_origin, '/api/whatsapp/line-order-callback'),
    secret, body, now: options.now,
  });
  if (typeof options.fetchImpl !== 'function') return { dryRun: true, eventId, request };
  const response = await sendCallback(request, options);
  let answer = null;
  try { answer = typeof response?.json === 'function' ? await response.json() : null; } catch { answer = null; }
  const companyState = typeof answer?.order?.state === 'string' ? answer.order.state : null;
  const failureReason = ['wrong_code', 'code_expired', 'number_banned', 'needs_help', 'cancelled'].includes(state)
    ? body.detail.reason ?? body.detail.failure_reason ?? state
    : null;
  const save = async db => {
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'outbound', 'advance', $3, $4::text::jsonb)`,
      [order.id, eventId, state, JSON.stringify(body.detail)],
    );
    await db.query(
      `UPDATE public.wa_line_service_orders
          SET state = $2, failure_reason = $3, queue = $4, updated_at = now()
        WHERE id = $1 AND (state = $2 OR state NOT IN ('live', 'cancelled', 'number_banned'))`,
      [order.id, state, failureReason, TERMINAL.has(state) ? 'closed' : order.queue],
    );
  };
  if (options.db?.transaction) await options.db.transaction(save);
  else if (options.db?.query) await save(options.db);
  return { ok: true, eventId, companyState };
}

/**
 * Ask the company for its order's state (signed `order_state` request to the same callback address). Answers the
 * state string, e.g. 'live' once its gateway reported WORKING.
 */
export async function companyOrderState(order, options = {}) {
  const company = options.company ?? {
    slug: order.company,
    callback_origin: order.callback_origin,
    key_secret_name: order.callback_key_secret_name,
  };
  const secret = await signingKey(company, options.resolveSecret);
  const body = { event_id: options.eventId ?? randomUUID(), order_id: order.company_order_id, action: 'order_state' };
  const request = signedJsonRequest({
    url: companyCallbackUrl(company.callback_origin, '/api/whatsapp/line-order-callback'),
    secret, body, now: options.now,
  });
  if (typeof options.fetchImpl !== 'function') return null;
  const response = await options.fetchImpl(request.url, {
    method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('The company could not answer the order state');
  const result = await response.json();
  return typeof result?.state === 'string' && result.state.length <= 40 ? result.state : null;
}

/** Control orders that may have gone live on the company side without Control hearing of it. */
export const LIVE_SWEEP_STATES = Object.freeze(['registered', 'linking', 'checking_number', 'needs_help']);

/**
 * Timer job `live`: for Control orders past registration that are not live yet, ask the company; any it reports
 * live is set to live here too (markLive). This finishes orders the robot left at checking_number, and orders a
 * person linked by hand (e.g. 510f50f2 on 6 Dec 2026).
 */
/** Orders older than this are no longer asked about by the live sweep (a person looks at them). */
export const LIVE_SWEEP_MAX_AGE_DAYS = 7;

export async function syncLiveOrders({ db, companyState, markLive = markLiveIn(db), limit = 10 }) {
  if (!db?.query || typeof companyState !== 'function') return [];
  const { rows } = await db.query(
    `SELECT * FROM public.wa_line_service_orders
      WHERE state = ANY($1::text[]) AND callback_origin IS NOT NULL
        AND (state <> 'needs_help' OR automation #>> '{help,step}' IN ('set_profile', 'link_device'))
        AND created_at > now() - make_interval(days => $3::integer)
      -- Least recently asked first, so the same old orders cannot hold the 10 places for ever.
      ORDER BY last_live_check NULLS FIRST, created_at LIMIT $2`,
    [[...LIVE_SWEEP_STATES], limit, LIVE_SWEEP_MAX_AGE_DAYS],
  );
  if (rows.length) {
    await db.query('UPDATE public.wa_line_service_orders SET last_live_check = now() WHERE id = ANY($1::uuid[])', [rows.map((order) => order.id)]);
  }
  const results = [];
  for (const order of rows) {
    let state = null;
    try { state = await companyState(order); } catch { state = null; }
    const live = state === 'live' ? await markLive(order) : false;
    results.push({ order: order.id, company_state: state, marked_live: live === true });
  }
  return results;
}

export async function completeOperatorStep({ db, orderId, step, actor, advanceOrder, advanceOptions = {} }) {
  const nextState = targetStateForStep(step);
  if (!db?.query) return { dryRun: true, orderId, step, nextState };
  if (typeof advanceOrder !== 'function' && Object.keys(advanceOptions).length === 0) {
    throw new Error('Company callback wiring is required to complete an operator step');
  }
  const saveAndAdvance = async client => {
    const result = await client.query('SELECT public.wa_ops_order_step_done($1, $2, $3) AS value', [orderId, step, actor]);
    const order = result.rows[0]?.value;
    if (!order) throw new Error('The checklist update returned no order');
    const callback = typeof advanceOrder === 'function'
      ? await advanceOrder(order, nextState, {})
      : await advance(order, nextState, {}, { db: client, ...advanceOptions });
    return { order, nextState, callback };
  };
  if (typeof db.transaction === 'function') return db.transaction(saveAndAdvance);
  return saveAndAdvance(db);
}

export async function requestGatewayPairingCode(order, options = {}) {
  const company = options.company ?? {
    slug: order.company,
    callback_origin: order.callback_origin,
    key_secret_name: order.callback_key_secret_name,
  };
  const secret = await signingKey(company, options.resolveSecret);
  const eventId = options.eventId ?? randomUUID();
  const body = { event_id: eventId, order_id: order.company_order_id, action: 'request_pairing_code' };
  const request = signedJsonRequest({
    url: companyCallbackUrl(company.callback_origin, '/api/whatsapp/line-order-callback'),
    secret, body, now: options.now,
  });
  if (typeof options.fetchImpl !== 'function') return { dryRun: true, eventId, request };
  const response = await options.fetchImpl(request.url, {
    method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('The company could not provide a gateway pairing code');
  const result = await response.json();
  if (typeof result?.code !== 'string' || !result.code || result.code.length > 100) throw new Error('The company returned an invalid gateway pairing code');
  return { ok: true, eventId, code: result.code };
}

/**
 * The safety net behind `withDevice`'s `finally` (a run killed by the worker limit never reaches it): Wassel's own
 * phones that DuoPlus lists with ADB on, and whose order no living run holds (RUN_LEASE_SECONDS), get closeAdb at the next
 * probe, so a killed run leaves ADB open for about two minutes (ten minutes after the last opening until 20 Dec 2026).
 * Never touches a phone that is not in wa_phones. Answers the phones closed (ids only); never throws.
 */
export async function sweepAdb({ db, duoplus, log = adbLoggerIn(db) }) {
  if (!db?.query || typeof duoplus?.list !== 'function' || typeof duoplus?.closeAdb !== 'function') return [];
  const ours = (await db.query('SELECT id, duoplus_id, line_order_id FROM public.wa_phones WHERE duoplus_id IS NOT NULL')).rows;
  if (ours.length === 0) return [];
  // Every phone, 100 at a time (review 17, M2: only the first 100 were ever looked at).
  const listed = [];
  for (let from = 0; from < ours.length; from += 100) {
    try {
      const answer = await duoplus.list({ image_id: ours.slice(from, from + 100).map((phone) => phone.duoplus_id), pagesize: 100 });
      if (Array.isArray(answer?.list)) listed.push(...answer.list);
    } catch { /* this page is tried again at the next probe */ }
  }
  const closed = [];
  for (const phone of ours) {
    const item = listed.find((entry) => entry?.id === phone.duoplus_id);
    if (Number(item?.adb_status) !== 1) continue;
    // A run that works on this phone's order says so every 20 s: its ADB is left alone. A hold that cannot be read is
    // left alone too, and the sweep goes on with the next phone (review 17, M2).
    let working = false;
    if (phone.line_order_id) {
      try { working = (await db.query(`SELECT NOT (${RUN_FREE}) AS held FROM public.wa_line_service_orders WHERE id = $1`, [phone.line_order_id])).rows[0]?.held === true; } catch { continue; }
    }
    if (working) continue;
    try {
      await duoplus.closeAdb([phone.duoplus_id], { apply: true });
      closed.push(phone.duoplus_id);
      if (phone.line_order_id) { try { await log({ id: phone.line_order_id }, { step: 'sweep', action: 'close', result: 'closed' }); } catch { /* log only */ } }
    } catch { /* tried again at the next probe */ }
  }
  return closed;
}

/** How long (since the first mark) an order whose phone is still starting is started again before a person is told. */
export const START_RESUME_MINUTES = 15;

/**
 * Mark an order to be started again by the `nocode` timer (runResumes), logged as an internal event so staff can see
 * why it waits. Answers `{ status: 'starting', resumes }`, or null when the time limit since the first mark is used up.
 */
async function markResume(db, order, count) {
  if (!db?.query) return null;
  const first = Date.parse(order.automation?.first_resume_at ?? '') || Date.now();
  if (Date.now() - first > START_RESUME_MINUTES * 60_000) return null;
  const resumes = (Number(order.automation?.start_resumes ?? 0) || 0) + (count ? 1 : 0);
  await db.query(
    `UPDATE public.wa_line_service_orders
        SET automation = coalesce(automation, '{}'::jsonb) || jsonb_build_object(
              'resume_start_at', now()::text, 'start_resumes', $2::integer, 'first_resume_at', $3::text),
            updated_at = now()
      WHERE id = $1`,
    [order.id, resumes, new Date(first).toISOString()],
  );
  try {
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'internal', 'phone_starting', $3, $4::text::jsonb)`,
      [order.id, `starting:${randomUUID()}`, order.state ?? null, JSON.stringify({ resumes })],
    );
  } catch { /* a log line only */ }
  return { status: 'starting', resumes };
}

/** How often, and for how long since the first time, one step of an order may be picked up again by a later run. */
export const MAX_STEP_RESUMES = 4;
// Review 17, S4: was 15 minutes, set for 400 s workers. A 900 s worker's run may take up to 14 minutes, so 15 minutes
// left about one resume of the four; 60 minutes fits four runs and their pick-ups. After it a person, whatever the count.
export const STEP_RESUME_MINUTES = 60;

/**
 * A step whose run ran out of time (automate.mjs canResume): kept on the order, so the `nocode` timer's next run goes
 * on from that step. Answers `{ status: 'resuming' }`, or null when the step used up its resumes: then a person.
 */
export function saveResumeIn(db) {
  return async (order, step, why) => {
    if (!db?.query) return null;
    // 'restart' counts with the step it replaces while the order stands still, so the two cannot take turns for ever.
    const kept = order.automation?.resume ?? null;
    const last = kept && (kept.step === step || ([kept.step, step].includes('restart') && kept.state === order.state)) ? kept : null;
    const first = Date.parse(last?.first ?? '') || Date.now();
    const count = (Number(last?.count ?? 0) || 0) + 1;
    if (count > MAX_STEP_RESUMES || Date.now() - first > STEP_RESUME_MINUTES * 60_000) return null;
    const resume = { step, why, count, state: order.state ?? null, first: new Date(first).toISOString(), at: new Date().toISOString() };
    await markIn(db)(order, { resume });
    try {
      await db.query(
        `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
         VALUES ($1, $2, 'internal', 'robot_resume', $3, $4::text::jsonb)`,
        [order.id, `resume:${randomUUID()}`, order.state ?? null, JSON.stringify({ step, why, count })],
      );
    } catch { /* a log line only */ }
    return { status: 'resuming', step, why, count };
  };
}

/**
 * Orders a run left for a later one: the phone was still starting (`resume_start_at`, at least 30 s ago), or a step ran
 * out of time (`resume`, saveResumeIn). Each mark is taken once (removed in the same statement), and the order goes on
 * with the phone it holds. Robot companies only.
 */
export async function runResumes({ db, automation, advanceOrder, limit = 1, companies = null }) {
  if (!db?.query || !automation || typeof automation.deviceFor !== 'function') return [];
  const allowed = Array.isArray(companies) ? companies.filter((slug) => typeof slug === 'string') : null;
  if (allowed && allowed.length === 0) return [];
  const run = randomUUID();
  const rows = (await db.query(
    `UPDATE public.wa_line_service_orders o
        SET automation = ((coalesce(o.automation, '{}'::jsonb) - 'resume_start_at') #- '{resume,at}') || ${runNote('$3')}, updated_at = now()
      WHERE o.id IN (
        SELECT id FROM public.wa_line_service_orders
         WHERE queue = 'automation' AND phone IS NOT NULL AND (
                (state = 'ordered' AND (automation ->> 'resume_start_at')::timestamptz < now() - interval '30 seconds')
             OR (state NOT IN ('ordered', 'live', 'cancelled', 'number_banned', 'needs_help')
                 AND (automation #>> '{resume,at}')::timestamptz < now() - interval '10 seconds'))
           AND ${RUN_FREE}
           -- Asking for a new code makes sense only while one is waited for.
           AND NOT (coalesce(automation #>> '{resume,step}', '') = 'resend_code' AND state NOT IN ('waiting_for_code', 'code_expired'))
           AND ($2::text[] IS NULL OR company = ANY($2::text[]))
         ORDER BY updated_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING o.*`,
    [Math.max(1, Math.min(5, limit)), allowed, run],
  )).rows;
  const results = [];
  for (const order of rows) {
    const step = order.state === 'ordered' ? null : order.automation?.resume?.step ?? null;
    const ran = await runAlone({ db, order, id: run }, () => (step === 'restart' ? restart({ db, order, automation, advanceOrder }) : step
      ? withDevice({ db, order, automation, advanceOrder, expect: step === 'resend_code' ? order.state : null }, step, (context) => automateResume(context, step))
      : startLine({ db, order, automation, advanceOrder, duoplus: automation.duoplus, power: automation.power })));
    results.push({ order: order.id, ...ran });
  }
  return results;
}

/** How often a stopped order is picked up again before a person takes over. */
export const MAX_RESTARTS = 5;
/** An order the robot should be working on, without a run and without moving for this long, was left by a run that died. */
export const STALLED_MINUTES = 8;
/** States the robot itself must move on from; the others wait for the customer, or are closed. */
const ROBOT_STATES = ['ordered', 'phone_ready', 'number_sent', 'code_checking', 'wrong_code', 'code_expired', 'registered', 'linking', 'checking_number'];

/**
 * The server can be killed in the middle of a run (the worker's life: 900 s for line-orders, was 400 s; 200 s seen on 16 Dec 2026): nothing after
 * that moment happens, not even closing ADB. The `nocode` timer finds such an order: its run's hold ran out and nobody
 * gave it back, it has not moved for STALLED_MINUTES, or it was handed to a person and the company never heard. First ADB
 * is closed and the company is asked where the order stands (its answer to the dead run may be lost); then the order goes
 * on from that state. Nothing asked of WhatsApp or typed is repeated: a code that was not typed yet is gone with the run,
 * so a person asks for it again.
 */
export async function runStopped({ db, automation, advanceOrder, limit = 1, companies = null }) {
  if (!db?.query || !automation || typeof automation.deviceFor !== 'function') return [];
  const allowed = Array.isArray(companies) ? companies.filter((slug) => typeof slug === 'string') : null;
  if (allowed && allowed.length === 0) return [];
  const run = randomUUID();
  const rows = (await db.query(
    `UPDATE public.wa_line_service_orders o
        SET automation = coalesce(o.automation, '{}'::jsonb) || jsonb_build_object('restarts', coalesce((o.automation ->> 'restarts')::integer, 0) + 1) || ${runNote('$3')}, updated_at = now()
      WHERE o.id IN (
        SELECT w.id FROM public.wa_line_service_orders w
         WHERE ${RUN_FREE} AND w.state NOT IN ('live', 'cancelled', 'number_banned')
           AND ((w.queue = 'automation' AND w.state <> 'needs_help' AND (
                   w.automation #>> '{run,until}' IS NOT NULL
                   OR (w.state = ANY($4::text[]) AND w.updated_at < now() - make_interval(mins => ${STALLED_MINUTES}))))
             OR (w.queue = 'assisted' AND w.state <> 'needs_help' AND w.automation ? 'help'
                 AND w.updated_at BETWEEN now() - interval '1 hour' AND now() - interval '1 minute'
                 AND NOT EXISTS (SELECT 1 FROM public.wa_line_service_events e WHERE e.order_id = w.id AND e.direction = 'outbound'
                                  AND e.state = 'needs_help' AND e.at >= (w.automation #>> '{help,at}')::timestamptz)))
           -- Left for a later run on purpose: runResumes takes it.
           AND NOT (coalesce(w.automation ->> 'resume_start_at', w.automation #>> '{resume,at}', '-infinity')::timestamptz > now() - interval '3 minutes')
           AND ($2::text[] IS NULL OR w.company = ANY($2::text[]))
         ORDER BY w.updated_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING o.*`,
    [Math.max(1, Math.min(5, limit)), allowed, run, ROBOT_STATES],
  )).rows;
  const results = [];
  for (const order of rows) results.push({ order: order.id, stopped: true, ...(await runAlone({ db, order, id: run }, () => restart({ db, order, automation, advanceOrder }))) });
  return results;
}

async function restart({ db, order, automation, advanceOrder }) {
  const parts = { db, order, automation, advanceOrder };
  const base = automationContext({ ...parts, device: null });
  if (order.phone) {
    const phone = (await db.query('SELECT duoplus_id FROM public.wa_phones WHERE id = $1', [order.phone])).rows[0];
    await phoneAdb({ duoplus: automation.duoplus, phoneId: phone?.duoplus_id ?? null, order, step: 'restart', log: automation.logAdb ?? adbLoggerIn(db), sleep: automation.adbSleep }).close();
  }
  const there = typeof automation.companyState === 'function' ? await automation.companyState(order).catch(() => null) : null;
  if (there === 'live') { await base.markLive(order); return { status: 'live' }; }
  const closed = await base.stillWanted(order, { ask: true });
  if (closed) return { status: closed };
  // The company took the dead run's last message, but Control never saved it.
  if (ORDER_STATES.includes(there) && there !== order.state) {
    await db.query("UPDATE public.wa_line_service_orders SET state = $2, queue = CASE WHEN $2 = 'needs_help' THEN 'assisted' ELSE queue END WHERE id = $1", [order.id, there]);
    order.state = there;
  }
  if (order.state === 'needs_help') return { status: 'needs_help' };
  const person = (step, reason = 'robot_stopped') => handOver({ ...base, step, result: { reason } });
  // Handed to a person, and only the company does not know.
  const help = order.queue === 'assisted' ? order.automation?.help : null;
  if (help) return person(help.step, help.reason);
  const step = {
    ordered: 'power_on', phone_ready: 'enter_number', number_sent: 'enter_number', registered: 'set_profile', linking: 'link_device', checking_number: 'link_device', code_expired: 'resend_code',
    code_checking: order.automation?.typed?.kind === 'pin' ? 'type_pin' : 'type_code',
  }[order.state] ?? 'type_code';
  if (Number(order.automation?.restarts ?? 0) > MAX_RESTARTS) return person(step);
  switch (order.state) {
    case 'ordered': return startLine({ ...parts, duoplus: automation.duoplus, power: automation.power });
    case 'waiting_for_code':
      // The voice-call run died before it asked for the call: the timer may try once more.
      if (!order.automation?.voice_requested_at) await db.query("UPDATE public.wa_line_service_orders SET automation = automation - 'no_code_at' WHERE id = $1", [order.id]);
      return { status: 'waiting_for_code' };
    case 'pin_needed': return { status: 'pin_needed' };
    case 'wrong_code':
      await advanceOrder(order, 'waiting_for_code', {});
      return { status: 'waiting_for_code' };
    case 'checking_number': return person(step, 'gateway_not_live');
    case 'code_checking': if (!order.automation?.typed) return person(step); break;
    default: break;
  }
  return withDevice(parts, step, (context) => automateResume(context, step));
}

export const NO_CODE_MINUTES = 10;

/**
 * The `nocode` timer: automatic orders still waiting for their SMS code `minutes` after they last moved (default 10).
 * Each order is taken once (`automation.no_code_at` is set in the same statement that picks it), and only while the
 * company's call fallback is on; the robot then asks WhatsApp for the code by one voice call (automateNoCode).
 */
export async function runNoCode({ db, automation, advanceOrder, minutes = NO_CODE_MINUTES, limit = 1, companies = null }) {
  if (!db?.query || !automation || typeof automation.deviceFor !== 'function' || automation.callFallback !== true) return [];
  // Only companies the robot still serves (a company taken off the list is never handed to a person by this timer).
  const allowed = Array.isArray(companies) ? companies.filter((slug) => typeof slug === 'string') : null;
  if (allowed && allowed.length === 0) return [];
  const wait = Number.isSafeInteger(minutes) && minutes >= 3 && minutes <= 120 ? minutes : NO_CODE_MINUTES;
  const run = randomUUID();
  const rows = (await db.query(
    `UPDATE public.wa_line_service_orders o
        SET automation = coalesce(o.automation, '{}'::jsonb) || jsonb_build_object('no_code_at', now()::text) || ${runNote('$4')}, updated_at = now()
      WHERE o.id IN (
        SELECT id FROM public.wa_line_service_orders
         WHERE queue = 'automation' AND state = 'waiting_for_code' AND phone IS NOT NULL
           AND updated_at < now() - make_interval(mins => $1)
           AND NOT (coalesce(automation, '{}'::jsonb) ? 'no_code_at')
           -- One voice call per order: after WhatsApp's wait screen the code already came by voice.
           AND automation ->> 'voice_requested_at' IS NULL
           AND ${RUN_FREE}
           AND ($3::text[] IS NULL OR company = ANY($3::text[]))
         ORDER BY updated_at LIMIT $2 FOR UPDATE SKIP LOCKED)
      RETURNING o.*`,
    [wait, Math.max(1, Math.min(5, limit)), allowed, run],
  )).rows;
  const results = [];
  for (const order of rows) {
    results.push({ order: order.id, ...(await runAlone({ db, order, id: run },
      () => withDevice({ db, order, automation, advanceOrder, expect: 'waiting_for_code' }, 'resend_code', (context) => automateNoCode(context)))) });
  }
  return results;
}

/**
 * Orders a Wassel person asked HQ to retry automatically (hq_wa_line_retry). Each is taken once
 * (control_private.wa_line_retry_take), moved back to the automation queue, and resumed from its stopped step.
 */
export async function runRetries({ db, automation, advanceOrder, limit = 5 }) {
  if (!db?.query || !automation || typeof automation.deviceFor !== 'function') return [];
  const rows = (await db.query('SELECT * FROM control_private.wa_line_retry_take($1)', [limit])).rows;
  const results = [];
  for (const order of rows) {
    // The run that handed the order over may still be closing the phone.
    const ran = await runAlone({ db, order, waitMs: CODE_WAITS_MS, sleep: automation.sleep }, () => retryOrder({ db, order, automation, advanceOrder }));
    if (ran !== BUSY) { results.push({ order: order.id, ...ran }); continue; }
    const step = order.automation?.retry?.step ?? null;
    results.push({ order: order.id, ...(await handOver({ ...automationContext({ db, order, automation, advanceOrder, device: null }), step, result: { reason: 'robot_busy' } })) });
  }
  return results;
}

async function retryOrder({ db, order, automation, advanceOrder }) {
  const step = order.automation?.retry?.step ?? order.automation?.help?.step ?? null;
  if (START_STEPS.has(step)) return startLine({ db, order, automation, advanceOrder, duoplus: automation.duoplus, power: automation.power });
  // A person asked for this: the step gets its resumes again, and the gateway's code may be asked for and typed anew.
  if (db?.query) await markIn(db)(order, { resume: null, typed: null, pairing_typed_at: null, number_confirmed: null });
  // A wait of this number that still runs is not retried either.
  const wait = step === 'enter_number' ? await numberWait(db, order) : null;
  if (wait) return handOver({ ...automationContext({ db, order, automation, advanceOrder, device: null }), step, result: { reason: wait } });
  const retryReason = order.automation?.retry?.reason ?? null;
  return withDevice({ db, order, automation, advanceOrder }, step ?? 'retry', (context) => automateRetry({ ...context, retryReason }, step));
}
