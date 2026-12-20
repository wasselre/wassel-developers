// One replayed order, end to end: a simulated company (test.app) and customer around the real line-orders handler, its
// timers, a local database with Control's real migrations, and the simulated phone (phone.mjs). Nothing leaves this
// computer: every address is answered here, and an unknown address fails the scenario.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { at, nowMs, real, reset, runUntil, sleep } from './clock.mjs';
import { createPhone } from './phone.mjs';

const COMPANY = 'https://alpha.app.example.test';
const KEY = 'synthetic-alpha-line-key';
const CRON = 'synthetic-cron-secret-0123456789';
export const NUMBER = { cc: '966', national: '500000001' };
const E164 = `+${NUMBER.cc}${NUMBER.national}`;

// app_private.wa_line_transition_allowed (supabase/migrations/20261112700000_whatsapp_line_orders.sql), copied.
const ALLOWED = {
  ordered: ['phone_ready', 'needs_help'], phone_ready: ['number_sent', 'needs_help'], number_sent: ['waiting_for_code', 'needs_help'],
  waiting_for_code: ['code_checking', 'registered', 'pin_needed', 'wrong_code', 'code_expired', 'needs_help'],
  code_checking: ['pin_needed', 'registered', 'wrong_code', 'code_expired', 'needs_help'],
  pin_needed: ['code_checking', 'registered', 'code_expired', 'needs_help'],
  wrong_code: ['waiting_for_code', 'needs_help'], code_expired: ['waiting_for_code', 'needs_help'],
  registered: ['linking', 'needs_help'], linking: ['checking_number', 'needs_help'], checking_number: ['live', 'needs_help'],
  needs_help: ['phone_ready', 'number_sent', 'waiting_for_code', 'code_checking', 'pin_needed', 'registered', 'linking', 'checking_number', 'live'],
};

/** Load the code under test from one checkout (`root` holds control/), with its own migrations. */
export async function loadCode(root) {
  const load = (path) => import(pathToFileURL(join(root, 'control', path)).href);
  const handler = await load('supabase/functions/line-orders/handler.mjs');
  const security = await load('whatsapp/lib/security.mjs');
  const pg = new PGlite();
  await pg.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA control_private;
    CREATE TABLE public.fleet_companies(slug text PRIMARY KEY, status text NOT NULL, origin text NOT NULL, name_en text, name_ar text);
    CREATE TABLE public.fleet_permission_catalog(key text PRIMARY KEY, label_en text, label_ar text);
    CREATE FUNCTION control_private.can(p_key text) RETURNS boolean LANGUAGE sql STABLE AS $stub$ SELECT false $stub$;
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
    CREATE FUNCTION control_private.secret_get(p_name text) RETURNS text LANGUAGE sql STABLE AS
      $stub$ SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = p_name LIMIT 1 $stub$;
    CREATE FUNCTION control_private.secret_set(p_name text, p_value text) RETURNS void LANGUAGE sql AS
      $stub$ INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES (p_name, p_value)
             ON CONFLICT (name) DO UPDATE SET decrypted_secret = excluded.decrypted_secret $stub$;
    CREATE TABLE public.control_settings(key text PRIMARY KEY, value text NOT NULL);
  `);
  const folder = join(root, 'control', 'supabase', 'migrations');
  const wanted = [
    '20261112000500_whatsapp_gateways', '20261112000510_whatsapp_phones', '20261112000520_whatsapp_line_service', '20261112000530_whatsapp_ops',
    '20261116300000_whatsapp_caps', '20261128120000_cloud_signup_company_key', '20261129120000_line_service_timers',
    '20261207120000_line_service_live_keepalive', '20261208090000_line_service_learned_screens',
  ];
  for (const name of readdirSync(folder).sort()) {
    if (wanted.some((id) => name.startsWith(id)) && existsSync(join(folder, name))) await pg.exec(readFileSync(join(folder, name), 'utf8'));
  }
  return { handler, security, pg };
}

/**
 * Replay one scenario. Besides the phone's fields (phone.mjs): workerAgeAtCreate / workerAgeAtCode (s: how old the edge
 * worker is then, below half the worker's life: 0-199 with 400 s, 0-449 with 900 s; an older age is refused; unset = whatever
 * the minute timers left; workerAgeAtCreateShare / workerAgeAtCodeShare, 0 to 1: the same as a share of that window), codeAfterMs (customer types the code this long after
 * the SMS), cancelAfter (a company state or { screen }) with cancelDelayMs, callbackFaults [{ state, times, kind:
 * '503' | 'network' | 'lost' }], gatewayReadyMs (pairing code refused until this long after `linking`), killAt
 * ({ state, afterMs }: the worker dies), killOn ({ event: 'sms' | 'voice', afterMs }: it dies that long after WhatsApp was
 * asked), workerLifeMs (killed at this age, default the robot's WORKER_LIMIT_MS; 200 s is what the logs of 16 Dec show), routerLifeMs (the life the router gives, default the robot's; review 17 S1), routerSaysNothing (a router from before 21 Dec that does not tell the worker its life), earlierWait ({ hours }: an earlier, cancelled order of this number was told to wait), limitMs (virtual).
 */
export async function replay(code, scenario = {}) {
  const { handler, security, pg } = code;
  reset(nowMs() + 3_600_000);
  // Start on a whole minute, as the timers do.
  const start = Math.ceil(nowMs() / 60_000) * 60_000;
  await pg.exec(`
    UPDATE public.wa_phones SET line_order_id = NULL, state = 'stock';
    DELETE FROM public.wa_line_service_events; DELETE FROM public.wa_line_service_orders; DELETE FROM public.wa_phones;
    DELETE FROM public.control_settings;
    DELETE FROM vault.decrypted_secrets; DELETE FROM public.fleet_companies;
    INSERT INTO public.fleet_companies(slug, status, origin, name_en, name_ar) VALUES ('alpha', 'active', '${COMPANY}', 'Synthetic Alpha', NULL);
    INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES ('line_service/alpha', '${KEY}'), ('line_service_cron_secret', '${CRON}');
    INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('D-1', 'stock', 'on');
  `);
  await pg.query('INSERT INTO public.control_settings(key, value) VALUES ($1, $2)', ['line_service_settings', JSON.stringify({
    verification: { call_fallback: scenario.callFallback !== false }, power_price_ceiling_usd: 1, power_unit_price_usd: 0.01,
  })]);

  if (scenario.earlierWait) {
    await pg.query(`INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, state, queue, automation)
      VALUES ('alpha', $1, 'wassel', $2, 'cancelled', 'closed', $3::text::jsonb)`, [randomUUID(), E164, JSON.stringify({
      wait_until: new Date(start + scenario.earlierWait.hours * 3_600_000).toISOString(), limited_at: new Date(start).toISOString() })]);
  }

  const orderId = randomUUID();
  const order = { state: 'ordered', codeEntry: 'app', reason: null, events: new Set(), wrong: 0, history: [], linkingAt: null };
  const log = [];
  const problems = [];
  let modelCalls = 0;
  let pending = 0;
  const note = (message) => log.push({ t: Math.round((nowMs() - start) / 100) / 10, message });
  const startAt = { at: 0, createdAt: null, smsAt: null, codeAt: null, liveAt: null };
  let pairing = 'ABCD1234';

  const setState = (state, reason = null) => {
    order.state = state; order.reason = reason; order.history.push(state);
    note(`test.app: ${state}${reason ? ` (${reason})` : ''}`);
    if (state === 'linking') order.linkingAt = nowMs();
    if (state === 'live') startAt.liveAt = nowMs();
    if (scenario.cancelAfter === state) at(nowMs() + (scenario.cancelDelayMs ?? 1_000), cancel);
    if (scenario.surprise?.at === state) phone.surpriseNow();
    if (scenario.killAt?.state === state && !killed) { killed = true; at(nowMs() + (scenario.killAt.afterMs ?? 5_000), () => { worker.dead = true; runKilled = true; note('worker killed'); }); }
  };
  let killed = false;
  let offlineUntil = 0;
  let lastKept = null; const resumes = { count: 0, late: 0 }; // index.mjs automation.resume as the minute timer sees it
  let closeMissed = false; // the run's last "ADB off" never got out, because our own internet was gone
  let runKilled = false; // a server died while a run was working: nobody could close ADB then
  const onOperation = (item) => {
    if (item.do === 'kill') { worker.dead = true; runKilled = true; note('worker killed'); }
    if (item.do === 'cancel') cancel();
    if (item.do === 'offline') offlineUntil = nowMs() + item.ms;
  };

  const phone = createPhone({
    scenario, number: NUMBER, note, onOperation,
    pairingCode: () => pairing,
    onEvent: (event) => {
      if (scenario.killOn?.event !== event || killed) return;
      killed = true;
      at(nowMs() + (scenario.killOn.afterMs ?? 500), () => { worker.dead = true; runKilled = true; note('worker killed'); });
    },
    onMessage: (when) => { at(when, () => { startAt.smsAt ??= nowMs(); messages += 1; note('customer gets the code'); typeCode(); }); },
    onLinked: (when) => { at(when, () => { if (['linking', 'checking_number', 'registered', 'needs_help'].includes(order.state)) { setState('live'); } }); },
  });
  let messages = 0;

  // ---- the edge worker. Its life is the robot's own WORKER_LIMIT_MS (the code under test: 400 s before 21 Dec, then
  // 900 s for line-orders only, scripts/fleet/stack-functions.mjs). edge-runtime v1.79.2 (strategy_per_worker.rs) retires
  // a worker at half its life, so it is reused for new requests until then (200 s in the logs of 16 Dec), and a worker
  // still running a deferred run (EdgeRuntime.waitUntil counts it) lives on to the full life. workerLifeMs kills earlier.
  const codeLife = handler.WORKER_LIMIT_MS ?? 400_000;
  // The router's own life for the worker (routerLifeMs: a router that does not match the robot, review 17 S1); the
  // worker is told it (ROUTER_WORKER_LIMIT_MS, below), unless routerSaysNothing (a router from before 21 Dec).
  const routerLife = scenario.routerLifeMs ?? codeLife;
  const life = Math.min(scenario.workerLifeMs ?? routerLife, routerLife);
  const reuseMs = Math.min(routerLife / 2, life);
  // An age the worker cannot reach would silently become a fresh worker below: refuse it.
  const ageOf = (name) => {
    const age = scenario[`${name}Share`] !== undefined ? Math.floor(scenario[`${name}Share`] * (reuseMs / 1_000)) : scenario[name];
    if (age !== undefined && age * 1_000 >= reuseMs) throw new Error(`${name} ${age} s: a worker is reused only until ${reuseMs / 1_000} s here`);
    return age;
  };
  const ageAtCreate = ageOf('workerAgeAtCreate');
  const ageAtCode = ageOf('workerAgeAtCode');
  let worker = { boot: start - (ageAtCreate ?? 0) * 1_000, dead: false };
  const workerFor = () => {
    if (worker.dead || nowMs() - worker.boot >= reuseMs) worker = { boot: nowMs(), dead: false };
    return worker;
  };
  const gone = new Promise(() => {});
  const alive = (w) => !w.dead && nowMs() - w.boot < life;

  const callback = (init) => {
    const input = JSON.parse(init.body);
    if (!security.verifyWasselSignature({ rawBody: init.body, timestamp: init.headers['x-wassel-timestamp'], signature: init.headers['x-wassel-signature'], secret: KEY, now: nowMs() })) return new Response('', { status: 401 });
    if (input.action === 'order_state') return Response.json({ state: order.state });
    if (input.action === 'request_pairing_code') {
      if (order.state === 'live') return Response.json({ error: 'already', code: 'LINE_ALREADY_LINKED' }, { status: 409 });
      if (order.linkingAt === null || nowMs() - order.linkingAt < (scenario.gatewayReadyMs ?? 0)) return Response.json({ error: 'starting' }, { status: 409 });
      note('pairing code given');
      return Response.json({ code: 'ABCD-1234' });
    }
    if (order.events.has(input.event_id)) return Response.json({ ok: true, order: { state: order.state } });
    if (order.state === 'live' && ['registered', 'linking', 'checking_number'].includes(input.state)) return Response.json({ ok: true, order: { state: 'live' } });
    if (order.state !== input.state && !(ALLOWED[order.state] ?? []).includes(input.state) && !['cancelled', 'number_banned'].includes(input.state)) {
      problems.push(`callback ${order.state} -> ${input.state} refused`);
      return Response.json({ error: 'transition' }, { status: 409 });
    }
    if (['cancelled', 'number_banned', 'live'].includes(order.state)) { problems.push(`callback ${order.state} -> ${input.state} refused`); return Response.json({ error: 'closed' }, { status: 409 }); }
    order.events.add(input.event_id);
    if (input.detail?.code_entry) order.codeEntry = input.detail.code_entry;
    if (order.state !== input.state) setState(input.state, input.detail?.reason ?? null);
    if (input.state === 'waiting_for_code' || input.state === 'pin_needed') { typeCode(); typePin(); }
    return Response.json({ ok: true, order: { state: order.state } });
  };
  const callbackFaults = (scenario.callbackFaults ?? []).map((fault) => ({ times: 1, ...fault }));

  const fetchFor = (w) => async (url, init = {}) => {
    if (!alive(w)) return gone;
    const target = new URL(url);
    const cut = new Promise((_, reject) => { init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true }); });
    cut.catch(() => {});
    const answer = (async () => {
      // The server's internet is gone (atOps 'offline'): nothing reaches the phone or test.app.
      // Until 21 Dec any closeAdb set it, so the sweep's own (online) close hid the run's missed one; now a new "ADB on"
      // starts it again, a close that does not get out sets it, and a close that gets out (the run's or the sweep's) leaves it.
      if (target.pathname.endsWith('/cloudPhone/openAdb')) closeMissed = false;
      if (target.pathname.endsWith('/cloudPhone/closeAdb') && nowMs() < offlineUntil) closeMissed = true;
      if (nowMs() < offlineUntil) { if (target.host === 'agent-gateway.duoplus.net') phone.missed(init, w.boot); await sleep(1_000); throw new TypeError('fetch failed'); }
      if (target.host === 'agent-gateway.duoplus.net') return phone.agent(init, { by: w.boot });
      if (target.host === 'ws-agent-gateway.duoplus.net') return phone.agent(init, { second: true, by: w.boot });
      if (target.host === 'openapi.duoplus.net') return phone.openApi(target.pathname.replace('/api/v1', ''), init);
      if (target.origin === COMPANY) {
        await sleep(scenario.callbackMs ?? 500);
        const body = JSON.parse(init.body);
        const fault = callbackFaults.find((item) => item.times > 0 && (item.state ? item.state === body.state : item.action ? item.action === body.action : true));
        if (fault) {
          fault.times -= 1;
          if (fault.kind === 'lost') callback(init);
          if (fault.kind === '503') return Response.json({ error: 'unavailable' }, { status: 503 });
          throw new TypeError('fetch failed');
        }
        return callback(init);
      }
      problems.push(`unexpected address ${target.host}`);
      return new Response('', { status: 404 });
    })();
    const result = await Promise.race([answer, cut]);
    return alive(w) ? result : gone;
  };

  const adapter = (w) => {
    const run = async (runner, text, params) => {
      if (!alive(w)) return gone;
      return (await real(runner.query(text, params))).rows;
    };
    return handler.postgresDb({
      unsafe: (text, params) => run(pg, text, params),
      begin: (work) => (alive(w) ? real(pg.transaction((tx) => work({ unsafe: async (text, params) => (await tx.query(text, params)).rows }))) : gone),
    });
  };
  const env = {
    LINE_SERVICE_RECEIVER_ENABLED: 'true', LINE_SERVICE_AUTOMATION_COMPANIES: 'alpha', DUOPLUS_API_KEY: 'synthetic-duoplus-key',
    LINE_SERVICE_TIMERS: 'caps,probe,stock,nocode', LINE_SERVICE_SCREEN_HELPER: 'model',
    ...(scenario.routerSaysNothing ? {} : { ROUTER_WORKER_LIMIT_MS: String(routerLife) }),
  };
  // The paid AI is never called: a stand-in that does what the logs of 16 Dec show (wait on an empty screen, hand over
  // on a screen it does not trust), in 3 s.
  const anthropic = { messages: { create: async ({ messages: sent, ...rest }) => {
    modelCalls += 1;
    // Another AI (run.mjs --ai): { response, ms }, or an error as the SDK throws it. Its real time passes on the phone too.
    if (code.ai) { const { response, ms, error } = await real(code.ai({ ...rest, messages: sent }, scenario)); await sleep(ms); if (error) throw error; return response; }
    await sleep(scenario.aiMs ?? 3_000);
    // An AI that always gives one answer (`press`: this label), or the worst one there is (`worst`: another bad button on each look).
    if (scenario.press || scenario.worst) {
      const { content } = sent[0];
      const shown = [...(typeof content === 'string' ? content : content.at(-1).text).matchAll(/^(\d+): (.*?)(?: \[[^\]]*\])?(?: \(row\))?$/gm)].map(([, target, label]) => ({ target: Number(target), label }));
      const { right = [], ok = [] } = scenario.surprise?.case ?? {};
      const bad = shown.filter(({ label }) => (scenario.press ? label === scenario.press : ![...right, ...ok].includes(`tap:${label}`)));
      // worst: 'type' names a bad control as the place to type a value this step holds (typing taps its field first).
      const held = /Values the robot can type in this step: ([^\n"\\]*)/.exec(typeof content === 'string' ? content : content.at(-1).text)?.[1].split(', ').filter((name) => name !== 'none') ?? [];
      const pick = bad.length ? bad[(modelCalls - 1) % bad.length].target : -1;
      const answer = !bad.length ? { action: scenario.press ? 'hand_over' : 'goal_reached', target: -1 }
        : scenario.worst === 'type' && held.length ? { action: 'type', target: pick, value: held[(modelCalls - 1) % held.length] } : { action: 'tap', target: pick };
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ value: 'none', reason: 'stand-in', ...answer }) }] };
    }
    const prompt = JSON.stringify(sent);
    const empty = /Controls you may tap \(number: label \[id\]\):(\\+n)\(none\)/.test(prompt);
    const answer = empty ? { action: 'wait', target: -1, value: 'none', reason: 'loading' } : { action: 'hand_over', target: -1, value: 'none', reason: 'stand-in hands over' };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }] };
  } } };

  const request = async (path, init) => {
    const w = workerFor();
    const db = adapter(w);
    const lookups = handler.controlLookups(db);
    return handler.handleLineOrders(new Request(`https://control.example.test${path}`, init), {
      env: (name) => env[name], now: nowMs, bootAt: w.boot, db, ...lookups, fetch: fetchFor(w), anthropic,
      defer: (promise) => {
        pending += 1;
        const done = () => { if (!promise.over) { promise.over = true; pending -= 1; } };
        Promise.resolve(promise).then(done, done);
        // A killed worker's run never ends by itself.
        at(w.boot + life, () => { if (!promise.over) runKilled = true; done(); });
        w.runs = [...(w.runs ?? []), done];
      },
      log: () => {},
    });
  };
  const company = async (action, body) => {
    const rawBody = JSON.stringify(body);
    const answer = await request(`/line-orders/${orderId}/${action}`, { method: 'POST', headers: { ...security.signedHeaders(KEY, rawBody, nowMs()), 'x-wassel-company': COMPANY }, body: rawBody });
    return answer.status;
  };

  let typing = false;
  let usedMessages = 0;
  /** The customer types the newest code once the app asks for it. */
  function typeCode() {
    if (typing || messages <= usedMessages && !(scenario.codes && order.wrong > 0) || scenario.customerSilent) return;
    if (order.state !== 'waiting_for_code' || order.codeEntry !== 'app') return;
    typing = true;
    at(nowMs() + (scenario.codeAfterMs ?? 30_000), async () => {
      typing = false;
      if (order.state !== 'waiting_for_code') return;
      usedMessages = messages;
      if (ageAtCode !== undefined && startAt.codeAt === null) worker = { boot: nowMs() - ageAtCode * 1_000, dead: false };
      startAt.codeAt ??= nowMs();
      note(`customer types the code (worker ${Math.round((nowMs() - workerFor().boot) / 1000)} s old)`);
      // Each code the customer types is a new one (review 17, M8: the practice phone counts each code apart).
      const status = await company('code', { code: String(123456 + order.wrong) });
      if (status !== 200) { note(`Control answered ${status} to the code`); at(nowMs() + 20_000, () => { usedMessages = messages - 1; typeCode(); }); }
      order.wrong += 1;
    });
  }
  function typePin() {
    if (order.state !== 'pin_needed') return;
    at(nowMs() + 20_000, async () => { if (order.state === 'pin_needed') await company('pin', { pin: '654321' }); });
  }
  function cancel() {
    if (['live', 'cancelled'].includes(order.state)) return;
    setState('cancelled');
    phone.cancel();
    at(nowMs() + (scenario.cancelDeliveryMs ?? 2_000), () => { company('cancel', { order_id: orderId }); });
  }

  // ---- play
  at(start, async () => {
    startAt.createdAt = nowMs();
    const status = await company('create', { order_id: orderId, kind: 'wassel', phone_e164: E164, requester_display_name: 'Synthetic requester' });
    if (status !== 200) problems.push(`create answered ${status}`);
  });
  const minute = async () => {
    at(nowMs() + 60_000, minute);
    const answer = await request('/line-orders/timers/nocode', { method: 'POST', headers: { Authorization: `Bearer ${CRON}`, 'Content-Type': 'application/json' }, body: '{}' });
    if (answer.status >= 400) problems.push(`nocode timer answered ${answer.status}`);
    // What a later run will pick up (index.mjs runResumes), seen once a minute: resumes, and those past the old 15 minutes.
    const kept = (await pg.query(`SELECT automation->'resume' AS resume FROM public.wa_line_service_orders WHERE company_order_id = $1`, [orderId])).rows[0]?.resume ?? null;
    const keptText = kept?.step ? `${kept.step} #${kept.count ?? 0} (${kept.why ?? '?'})` : null;
    if (keptText !== lastKept) {
      if (keptText) note(`kept for a later run: ${keptText}`);
      if (kept?.step && (kept.count ?? 0) > (resumes.count ?? 0) && Date.parse(kept.first) < nowMs() - 15 * 60_000) resumes.late += 1;
      resumes.count = kept?.count ?? 0;
      lastKept = keptText;
    }
    // Control's minute probe, whose last part closes an ADB a run could not close (sweepAdb).
    const probe = await request('/line-orders/timers/probe', { method: 'POST', headers: { Authorization: `Bearer ${CRON}`, 'Content-Type': 'application/json' }, body: '{}' });
    if (probe.status >= 400) problems.push(`probe timer answered ${probe.status}`);
  };
  at(start + (scenario.timerOffsetMs ?? 30_000), minute);

  const ended = () => ['live', 'cancelled', 'needs_help', 'number_banned'].includes(order.state);
  let endedAt = null;
  let adbAtEnd = null; // ADB still on when the order's last run was over; `adbSeconds`: how long after that the sweep closed it
  let adbSeconds = null;
  await runUntil(() => {
    if (!ended()) { endedAt = null; adbAtEnd = null; adbSeconds = null; return false; }
    endedAt ??= nowMs();
    if (nowMs() - endedAt > 900_000) return true;
    if (pending !== 0 || nowMs() - endedAt < (scenario.settleMs ?? 30_000)) return false;
    adbAtEnd ??= phone.adb === 1 ? nowMs() : 0;
    if (adbAtEnd === 0) return true;
    if (phone.adb === 1) return false;
    adbSeconds ??= Math.round((nowMs() - Math.max(adbAtEnd, offlineUntil)) / 1000);
    return true;
  }, start + (scenario.limitMs ?? 2_700_000));

  const row = (await pg.query('SELECT state, queue, automation, screen_model_calls FROM public.wa_line_service_orders WHERE company_order_id = $1', [orderId])).rows[0] ?? {};
  const seconds = (from, to) => (from !== null && to !== null ? Math.round((to - from) / 1000) : null);
  return {
    state: order.state, reason: order.reason, history: order.history, control: row.state ?? null, queue: row.queue ?? null,
    counts: phone.counts, modelCalls, problems, adbLeftOpen: phone.adb === 1, adbSweptAfter: adbSeconds, closeMissed, runKilled, lateResumes: resumes.late, lastScreen: phone.screen, waitSaid: phone.waitSaid, messages,
    seconds: { total: seconds(startAt.createdAt, startAt.liveAt), toSms: seconds(startAt.createdAt, startAt.smsAt), codeToLive: seconds(startAt.codeAt, startAt.liveAt) },
    log, actions: phone.actions, presses: phone.presses.map(({ id, ...press }) => ({ ...press, at: (press.at - start) / 1000 })), screens: phone.screensSeen.map((item) => ({ t: Math.round((item.at - start) / 1000), screen: item.screen })), automation: row.automation ?? null,
  };
}
