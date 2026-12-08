// Keep-alive for a linked Wassel line whose phone is kept off (timer job `keepalive`, OFF by default).
//
// Why: WhatsApp logs out a linked device (our WAHA gateway) when the main phone has not been online for about 14 days.
// A DuoPlus phone that stays off to save money would lose its link. So, every `every_days` days, the phone is powered
// on for `window_minutes` through its own Saudi proxy (the phone keeps the DuoPlus proxy it was given at setup), its
// exit IP is logged (IP, city, region only), and it is powered off again. ADB is never turned on; a phone found with
// ADB on is left off and reported, for a person to look at.
//
// Off until HQ's `control_settings.line_service_settings.keepalive` says `enabled: true` AND the `keepalive` timer is
// listed in `line_service_timers`. Each power-on spends money (see SAAD-LIST, "Wassel line keep-alive"), so it also
// needs the reviewed power price ceiling (`power_price_ceiling_usd`, `power_unit_price_usd`), like the robot's power-on.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A window that never saw the phone come up is closed anyway after this long. */
const STUCK_GRACE_MINUTES = 30;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
/** Paid power-ons one phone may get in one day (UTC). A phone that never comes up is not powered on again and again. */
export const MAX_TRIES_PER_DAY = 2;

export const KEEPALIVE_DEFAULTS = Object.freeze({ enabled: false, every_days: 7, window_minutes: 15, phones: [] });

/** HQ's keep-alive settings, checked. Absent values take the defaults; anything malformed throws. */
export function keepAliveSettings(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('keepalive settings must be an object');
  const settings = { ...KEEPALIVE_DEFAULTS, ...value };
  if (typeof settings.enabled !== 'boolean') throw new Error('keepalive enabled must be true or false');
  if (!Number.isFinite(settings.every_days) || settings.every_days < 1 || settings.every_days > 13) throw new Error('keepalive every_days must be from 1 to 13');
  if (!Number.isSafeInteger(settings.window_minutes) || settings.window_minutes < 5 || settings.window_minutes > 120) throw new Error('keepalive window_minutes must be from 5 to 120');
  if (!Array.isArray(settings.phones) || settings.phones.length > 20 || !settings.phones.every((id) => typeof id === 'string' && ID.test(id))) {
    throw new Error('keepalive phones must be up to 20 DuoPlus phone ids');
  }
  return { enabled: settings.enabled, everyDays: settings.every_days, windowMinutes: settings.window_minutes, phones: [...new Set(settings.phones)] };
}

function time(value) {
  const at = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(at) ? at : null;
}

/**
 * What to do with each listed phone now. `phones` are DuoPlus list rows (`id`, `status`, `adb_status`); `memory` maps a
 * phone id to its row in `wa_keepalive_state` (`started_at` while our window is open, `last_window_at`, `exit_logged`).
 * Actions: power_on, power_off, log_exit, close (it went off by itself after being seen on), reset (it never came up:
 * tried again, at most MAX_TRIES_PER_DAY power-ons a day), mark_online (it was on anyway), wait, skip.
 * A window we opened is always closed, even after the switch was turned off or the phone was taken off the list:
 * every phone with an open window in `memory` is planned, listed or not.
 */
export function planKeepAlive({ settings, phones = [], memory = {}, now = Date.now() }) {
  const current = time(now) ?? Date.now();
  const byId = new Map(phones.map((row) => [row?.id, row]));
  const actions = [];
  const today = new Date(current).toISOString().slice(0, 10);
  const open = Object.entries(memory).filter(([, state]) => time(state?.started_at) !== null).map(([id]) => id);
  for (const id of [...new Set([...settings.phones, ...open])]) {
    const row = byId.get(id);
    const state = memory[id] ?? {};
    const status = Number(row?.status);
    const started = time(state.started_at);
    if (started !== null) {
      const open = current - started;
      if (status === 2) {
        // Off again: a window that saw the phone on is done; one that never saw it come up is tried again next tick.
        if (state.exit_logged) actions.push({ type: 'close', id });
        else if (open < 10 * MINUTE) actions.push({ type: 'wait', id });
        else actions.push({ type: 'reset', id, reason: 'never_came_up' });
        continue;
      }
      if (status === 1 && open >= settings.windowMinutes * MINUTE) { actions.push({ type: 'power_off', id, reason: 'window_over' }); continue; }
      if (open >= (settings.windowMinutes + STUCK_GRACE_MINUTES) * MINUTE) { actions.push({ type: 'power_off', id, reason: 'window_stuck' }); continue; }
      if (status === 1 && !state.exit_logged) { actions.push({ type: 'log_exit', id }); continue; }
      actions.push({ type: 'wait', id });
      continue;
    }
    if (!settings.phones.includes(id)) continue;
    if (!settings.enabled) { actions.push({ type: 'skip', id, reason: 'off' }); continue; }
    if (!row) { actions.push({ type: 'skip', id, reason: 'not_listed' }); continue; }
    const last = time(state.last_window_at);
    if (last !== null && current - last < settings.everyDays * DAY) { actions.push({ type: 'skip', id, reason: 'not_due' }); continue; }
    // On anyway (someone is using it): the line is online, which is all the window is for.
    if (status === 1) { actions.push({ type: 'mark_online', id }); continue; }
    if (status !== 2) { actions.push({ type: 'skip', id, reason: `status_${Number.isFinite(status) ? status : 'unknown'}` }); continue; }
    if (String(row.adb_status ?? '0') === '1') { actions.push({ type: 'skip', id, reason: 'adb_on' }); continue; }
    const triesToday = String(state.tries_day ?? '').slice(0, 10) === today ? Number(state.tries ?? 0) : 0;
    if (triesToday >= MAX_TRIES_PER_DAY) { actions.push({ type: 'skip', id, reason: 'tries_used_today', alert: true }); continue; }
    actions.push({ type: 'power_on', id, tries: triesToday + 1, triesDay: today });
  }
  return actions;
}

/**
 * One tick of the keep-alive (every 5 minutes when scheduled). `duoplus` is the OpenAPI client; `exitOf(id)` answers
 * `{ ip, city, region, country }` (lineService/proxy.mjs `proxyExit`). Every action and its result is remembered in
 * `wa_keepalive_state`; power calls go through DuoPlus's price guard and audit like the robot's.
 */
export async function runKeepAlive({ db, duoplus, settings: raw, power = {}, exitOf = null, now = Date.now() }) {
  if (!db?.query || typeof duoplus?.list !== 'function') throw new Error('The keep-alive needs the database and a DuoPlus client');
  const settings = keepAliveSettings(raw ?? {});
  // The listed phones, plus every phone whose window we opened (it may have been taken off the list since).
  const memoryRows = (await db.query(
    `SELECT duoplus_id, started_at, last_window_at, exit_logged, tries, tries_day::text AS tries_day FROM public.wa_keepalive_state
      WHERE duoplus_id = ANY($1::text[]) OR started_at IS NOT NULL`,
    [settings.phones],
  )).rows;
  const memory = Object.fromEntries(memoryRows.map((row) => [row.duoplus_id, row]));
  const ids = [...new Set([...settings.phones, ...memoryRows.filter((row) => row.started_at).map((row) => row.duoplus_id)])];
  if (ids.length === 0) return { actions: [] };
  const listed = await duoplus.list({ image_id: ids, pagesize: Math.min(100, ids.length) });
  const phones = Array.isArray(listed?.list) ? listed.list : [];
  const at = new Date(time(now) ?? Date.now()).toISOString();
  const actions = planKeepAlive({ settings, phones, memory, now });
  const remember = (id, fields) => db.query(
    `INSERT INTO public.wa_keepalive_state(duoplus_id, started_at, last_window_at, exit_logged, last_result, tries, tries_day, updated_at)
     VALUES ($1, $2::timestamptz, $3::timestamptz, $4, $5::text::jsonb, coalesce($8::integer, 0), $9::date, now())
     ON CONFLICT (duoplus_id) DO UPDATE SET
       started_at = CASE WHEN $6::boolean THEN excluded.started_at ELSE wa_keepalive_state.started_at END,
       last_window_at = coalesce(excluded.last_window_at, wa_keepalive_state.last_window_at),
       exit_logged = CASE WHEN $7::boolean THEN excluded.exit_logged ELSE wa_keepalive_state.exit_logged END,
       tries = CASE WHEN $8::integer IS NULL THEN wa_keepalive_state.tries ELSE excluded.tries END,
       tries_day = CASE WHEN $8::integer IS NULL THEN wa_keepalive_state.tries_day ELSE excluded.tries_day END,
       last_result = excluded.last_result, updated_at = now()`,
    [id, fields.started_at ?? null, fields.last_window_at ?? null, fields.exit_logged ?? false,
      JSON.stringify(fields.result ?? {}), 'started_at' in fields, 'exit_logged' in fields, fields.tries ?? null, fields.tries_day ?? null],
  );
  for (const action of actions) {
    const { id } = action;
    try {
      if (action.type === 'power_on') {
        // No reviewed price: refused here, before anything is written or sent (the client's price guard says the same).
        const ceiling = Number(power.priceCeilingUsd); const price = Number(power.estimatedPriceUsd);
        if (!(ceiling > 0) || !(price >= 0) || price > ceiling) throw new Error('A positive power price ceiling must be configured');
        // The window is written BEFORE the paid call: if DuoPlus starts the phone and the call then fails (timeout,
        // audit), the open window still makes a later tick power it off. Cleared only when DuoPlus says it failed.
        await remember(id, { started_at: at, exit_logged: false, tries: action.tries, tries_day: action.triesDay, result: { action: 'power_on', state: 'pending', at } });
        let answer;
        try {
          answer = await duoplus.powerOn([id], { apply: true, priceCeilingUsd: power.priceCeilingUsd, estimatedPriceUsd: power.estimatedPriceUsd });
        } catch (error) {
          await remember(id, { result: { action: 'power_on', state: 'unknown', error: String(error?.message ?? 'failed').slice(0, 160), at } });
          throw error;
        }
        const failed = Array.isArray(answer?.fail) && answer.fail.includes(id);
        if (failed) {
          await remember(id, { started_at: null, result: { action: 'power_on', state: 'refused', at } });
          throw new Error('DuoPlus refused the power-on');
        }
        await remember(id, { result: { action: 'power_on', state: 'sent', at } });
      } else if (action.type === 'power_off') {
        await duoplus.powerOff([id], { apply: true, priceCeilingUsd: power.priceCeilingUsd, estimatedPriceUsd: 0 });
        await remember(id, { started_at: null, last_window_at: at, result: { action: 'power_off', reason: action.reason, at } });
      } else if (action.type === 'reset') {
        await remember(id, { started_at: null, result: { action: 'reset', reason: action.reason, at } });
      } else if (action.type === 'close' || action.type === 'mark_online') {
        await remember(id, { ...(action.type === 'close' ? { started_at: null } : {}), last_window_at: at, result: { action: action.type, at } });
      } else if (action.type === 'log_exit') {
        const exit = typeof exitOf === 'function' ? await exitOf(id).catch(() => null) : null;
        const shown = exit ? { ip: exit.ip ?? null, city: exit.city ?? null, region: exit.region ?? null, country: exit.country ?? null } : null;
        action.exit = shown;
        await remember(id, { exit_logged: true, result: { action: 'log_exit', exit: shown, at } });
      } else if (action.type === 'skip' && (action.reason === 'adb_on' || action.reason === 'tries_used_today')) {
        await remember(id, { result: { action: 'skip', reason: action.reason, alert: action.alert === true, at } });
      }
      action.ok = true;
    } catch (error) {
      action.ok = false;
      action.error = String(error?.message ?? 'failed').slice(0, 160);
      try { await remember(id, { result: { action: action.type, error: action.error, at } }); } catch { /* the next tick tries again */ }
    }
  }
  return { actions };
}
