// The phone's Saudi internet (automation step `set_proxy`): before a reserved DuoPlus phone serves an order,
// its traffic is put through a DataImpulse Saudi mobile proxy, so WhatsApp only ever sees a Saudi mobile network.
//
// When: right after the phone is reserved for the order and before it is powered on or WhatsApp is opened.
//   - A phone sits in stock for days or weeks, and nothing automatic puts it there (purchases are drafted only),
//     so a check made at stock time could be stale by the time the phone is used. At reservation it is fresh.
//   - initProxy gives a phone a new brand and model when none are named (help.duoplus.net/docs/proxy-init), and a
//     WhatsApp number whose phone changes identity can be flagged. So the step never lets it: it reads the phone's
//     current brand and model (cloudPhone/info) and names exactly those, refuses when it cannot read them, checks
//     afterwards that they did not change, and runs only on a phone reserved for this very order, not banned,
//     whose number this order has never sent to WhatsApp. Anything else goes to a person.
//   - Set before power-on, the phone boots straight onto the Saudi network, and a failed check costs no paid
//     power-on time.
//
// Where the proxy login comes from, in this order:
//   1. The phone row: `proxy_login` plus `proxy_password_secret_name`, a Vault name under `wa_proxy/`. For the
//      test line a person types a plan's login on the row and the plan's password into Vault; this needs no
//      DataImpulse reseller account.
//   2. Only when the reseller switch is on and its sign-in is configured: one new mobile, Saudi sub-user for this
//      phone, recorded on the row (login, sub-user id, Vault name `wa_proxy/<phone id>`); its password goes only to
//      Vault through control_private.secret_set.
//   3. Otherwise the order goes to a person (`automation:set_proxy:proxy_details_missing`).
//
// Then: a sticky port is taken for the order (never port 19999, which carries other work on the test plan), the
// proxy is checked through DuoPlus's proxy check (its exit address must be in Saudi Arabia), and only then put on
// the phone with initProxy, with the phone's language set to English (the recorded screens are English,
// RECORDINGS.md). The password lives only in this call: it is never logged, stored on an order or returned.
// Built to the published specs, not observed live.
import { stickySession } from '../lib/dataimpulse.mjs';

export const PROXY_STEP = 'set_proxy';
export const PROXY_HOST = 'gw.dataimpulse.com';
export const PROXY_PROTOCOL = 'socks5';
/** DataImpulse's country code for Saudi Arabia (the Saudi plan's own proxy login carries `__cr.sa`). */
export const SAUDI = 'sa';
/** Sticky ports this service never gives a phone. 19999 carries the TikTok work on the test plan. */
export const REFUSED_PORTS = Object.freeze([19999]);
/** Where phones' sticky ports come from unless HQ's settings name another range. It stays clear of 10000, the first
 * port DataImpulse's dashboard hands out, which hand-made phones may already use. */
export const DEFAULT_PORTS = Object.freeze({ start: 11000, end: 11999 });
/** The longest a sticky port keeps one address, in minutes (DataImpulse allows 1 to 120). */
export const DEFAULT_SESSION_MINUTES = 120;
/** English, so the WhatsApp Business screens match the recordings; country and time zone Saudi. */
export const PHONE_LOCALE = Object.freeze({ country: 'SA', timezone: 'Asia/Riyadh', language: 'en-GB' });
/** Proxy passwords are read from, and written to, Vault only under this prefix, so a phone row can never point the
 * step at another secret (a company key, the timer secret) and send it to DuoPlus. */
export const PROXY_SECRET_PREFIX = 'wa_proxy/';
const SECRET_NAME = /^wa_proxy\/[A-Za-z0-9._-]{1,80}$/;
const SCAN_CHANNELS = new Set(['ip2location', 'ipapi']);

/** The Vault name a reseller sub-user's password is kept under. */
export const proxySecretName = (phoneId) => `${PROXY_SECRET_PREFIX}${phoneId}`;

const fail = (reason) => ({ ok: false, reason });

function port(value, name) {
  if (!Number.isSafeInteger(value) || value < 10000 || value > 20000) throw new Error(`${name} must be a sticky port from 10000 to 20000`);
  return value;
}

/**
 * HQ's proxy settings (`control_settings.line_service_settings.proxy`), checked. Absent values take the defaults
 * above; anything malformed throws, and the order then goes to a person rather than guessing.
 *   { ports: { start, end }, reserved_ports: [..], session_minutes, ip_scan_channel }
 */
export function proxySettings(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('proxy settings must be an object');
  const ports = value.ports ?? DEFAULT_PORTS;
  const start = port(ports?.start, 'proxy ports.start');
  const end = port(ports?.end, 'proxy ports.end');
  if (start > end) throw new Error('proxy ports.start must not be after ports.end');
  const reserved = value.reserved_ports ?? [];
  if (!Array.isArray(reserved)) throw new Error('proxy reserved_ports must be a list');
  const minutes = value.session_minutes ?? DEFAULT_SESSION_MINUTES;
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 120) throw new Error('proxy session_minutes must be from 1 to 120');
  const channel = value.ip_scan_channel ?? 'ip2location';
  if (!SCAN_CHANNELS.has(channel)) throw new Error('proxy ip_scan_channel must be ip2location or ipapi');
  return {
    start, end,
    refused: new Set([...REFUSED_PORTS, ...reserved.map((entry) => port(entry, 'proxy reserved_ports entry'))]),
    sessionMinutes: minutes,
    ipScanChannel: channel,
  };
}

/** The lowest free port in the range, preferring the one this order already holds (a retry keeps its port). */
export function choosePort({ start, end, refused }, taken, own = null) {
  const blocked = new Set([...refused, ...taken]);
  if (Number.isSafeInteger(own) && own >= start && own <= end && !blocked.has(own)) return own;
  for (let candidate = start; candidate <= end; candidate += 1) if (!blocked.has(candidate)) return candidate;
  return null;
}

/**
 * Take a sticky port for this order, one no other open phone (reserved, in use or being wiped) holds. Ports are kept
 * on the order (`automation.proxy.port`), one order per phone, and taken under a transaction lock so two orders
 * starting together cannot take the same one.
 */
export async function claimProxyPort(db, orderId, settings) {
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('wa_proxy_port'))");
    const taken = (await tx.query(
      `SELECT (o.automation #>> '{proxy,port}')::integer AS port
         FROM public.wa_line_service_orders o
         JOIN public.wa_phones p ON p.line_order_id = o.id
        WHERE p.state IN ('reserved', 'in_use', 'wiping') AND o.id <> $1
          AND o.automation #>> '{proxy,port}' ~ '^[0-9]{5}$'`,
      [orderId],
    )).rows.map((row) => Number(row.port));
    const ownRow = (await tx.query(
      `SELECT automation #>> '{proxy,port}' AS port FROM public.wa_line_service_orders WHERE id = $1`,
      [orderId],
    )).rows[0];
    const own = /^[0-9]{5}$/.test(ownRow?.port ?? '') ? Number(ownRow.port) : null;
    const chosen = choosePort(settings, taken, own);
    if (chosen === null) return null;
    await saveProxyNote(tx, orderId, { port: chosen });
    return chosen;
  });
}

/** Merge facts about the order's proxy into `automation.proxy`: port, path, exit country and when it was checked. */
async function saveProxyNote(db, orderId, note) {
  await db.query(
    `UPDATE public.wa_line_service_orders
        SET automation = coalesce(automation, '{}'::jsonb)
              || jsonb_build_object('proxy', coalesce(automation -> 'proxy', '{}'::jsonb) || $2::text::jsonb),
            updated_at = now()
      WHERE id = $1`,
    [orderId, JSON.stringify(note)],
  );
}

async function readPassword(readSecret, name) {
  if (typeof name !== 'string' || !SECRET_NAME.test(name) || typeof readSecret !== 'function') return null;
  try {
    const value = await readSecret(name);
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

/** One mobile, Saudi sub-user for this phone; its password goes only to Vault, its login and id onto the row. */
async function createSubUser({ db, phone, reseller, sessionMinutes }) {
  let created;
  try {
    created = await reseller.createSubUser({
      label: `wassel-line-${String(phone.id).slice(0, 8)}`,
      pool_type: 'mobile',
      default_pool_parameters: { countries: [SAUDI], rotation_interval: sessionMinutes },
    }, { apply: true });
  } catch {
    return fail('subuser_failed');
  }
  const subuser = created?.subuser ?? created?.data ?? created;
  const { id, login, password } = subuser ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || typeof login !== 'string' || !login || typeof password !== 'string' || !password) {
    return fail('subuser_failed');
  }
  const secretName = proxySecretName(phone.id);
  try {
    await db.transaction(async (tx) => {
      await tx.query('SELECT control_private.secret_set($1, $2)', [secretName, password]);
      const saved = await tx.query(
        `UPDATE public.wa_phones
            SET proxy_login = $2, proxy_subuser_id = $3, proxy_password_secret_name = $4, updated_at = now()
          WHERE id = $1 AND proxy_subuser_id IS NULL
          RETURNING id`,
        [phone.id, login, id, secretName],
      );
      if (saved.rows.length !== 1) throw new Error('phone row changed');
    });
  } catch {
    // The sub-user exists at DataImpulse but is not on the row: the person sees its id and records or removes it.
    return { ...fail('subuser_not_recorded'), subuserId: id };
  }
  return { ok: true, login, password, mode: 'subuser', subuserId: id };
}

async function proxyLogin({ db, phone, proxy, sessionMinutes }) {
  if (phone.proxy_login || phone.proxy_password_secret_name) {
    if (typeof phone.proxy_login !== 'string' || !phone.proxy_login.trim()) return fail('proxy_details_missing');
    const password = await readPassword(proxy.readSecret, phone.proxy_password_secret_name);
    if (!password) return fail('proxy_password_missing');
    return { ok: true, login: phone.proxy_login.trim(), password, mode: phone.proxy_subuser_id ? 'subuser' : 'plan' };
  }
  if (proxy.reseller?.createSubUser) return createSubUser({ db, phone, reseller: proxy.reseller, sessionMinutes });
  return fail('proxy_details_missing');
}

/** Company states that mean this order's number already reached WhatsApp on the phone. */
export const AFTER_NUMBER_STATES = Object.freeze([
  'number_sent', 'waiting_for_code', 'code_checking', 'pin_needed', 'registered', 'linking', 'checking_number',
  'live', 'wrong_code', 'code_expired', 'number_banned',
]);

/**
 * The only phone the step may touch: reserved for this very order, never banned, and this order never told the
 * company its number reached WhatsApp. Anything else may already hold a WhatsApp account.
 */
export async function phoneIsFresh(db, order, phone) {
  if (phone.state !== 'reserved' || String(phone.line_order_id ?? '') !== String(order.id) || phone.banned_at) return false;
  const sent = await db.query(
    `SELECT 1 FROM public.wa_line_service_events
      WHERE order_id = $1 AND direction = 'outbound' AND state = ANY($2::text[]) LIMIT 1`,
    [order.id, [...AFTER_NUMBER_STATES]],
  );
  return sent.rows.length === 0;
}

/**
 * The phone's current brand and model from DuoPlus (`cloudPhone/info` `device`), or null when they cannot be read.
 * initProxy is always given exactly these, so it never assigns new ones.
 */
export async function phoneIdentity(duoplus, imageId) {
  let info;
  try { info = await duoplus.info(imageId); } catch { return null; }
  if (!info || info.dryRun || (info.id !== undefined && info.id !== imageId)) return null;
  const brand = typeof info.device?.brand === 'string' ? info.device.brand.trim() : '';
  const model = typeof info.device?.model === 'string' ? info.device.model.trim() : '';
  if (!brand || !model || brand.length > 64 || model.length > 64) return null;
  return { brand, model };
}

/** DuoPlus's answer to initProxy on a phone that was already set up: code 405, "The cloud phone is initialized". */
export function alreadyInitialized(error) {
  return error?.code === 405 || /\(405\) for \/api\/v1\/cloudPhone\/initProxy$/.test(String(error?.message ?? ''));
}

/**
 * For a phone DuoPlus already set up: add the checked endpoint as a DuoPlus proxy (`proxy/add` answers its id) and
 * point the phone at it (`cloudPhone/update`). Brand, model and locale stay as they are. Answers the proxy id, or null
 * when either call fails, answers no id, or the client cannot make the calls.
 */
async function addAndAssignProxy(duoplus, { phone, order, endpoint, port, ipScanChannel }) {
  if (typeof duoplus.addProxies !== 'function' || typeof duoplus.updatePhones !== 'function') return null;
  try {
    const added = await duoplus.addProxies({
      proxy_list: [{ ...endpoint, name: `wassel-line-${String(order.id).slice(0, 8)}-${port}` }],
      ip_scan_channel: ipScanChannel,
    }, { apply: true });
    const id = Array.isArray(added?.success) ? added.success.find((item) => item?.index === 0)?.id ?? added.success[0]?.id : null;
    if (typeof id !== 'string' || !id) return null;
    await duoplus.updatePhones({ images: [{ image_id: phone.duoplus_id, proxy: { id, dns: 1 } }] }, { apply: true });
    return id;
  } catch {
    return null;
  }
}

/**
 * Make sure the reserved phone's internet goes through a Saudi mobile proxy. Answers `{ ok: true, port, mode,
 * country }` or `{ ok: false, reason }`; the caller hands a failure to a person at step `set_proxy`.
 *
 * `proxy` is the line service's wiring: `{ settings, readSecret(name), reseller, withinBudget() }`. `reseller` is a
 * DataImpulse reseller client, present only while its switch is on; `withinBudget()` says whether the run still has
 * time for provider calls. `duoplus` needs `info`, `checkProxy` and `initProxy`; for a phone that was already set up
 * (initProxy answers 405) also `addProxies` and `updatePhones`.
 */
export async function setPhoneProxy({ db, order, phone, duoplus, proxy }) {
  if (!proxy || typeof proxy !== 'object') return fail('proxy_not_configured');
  if (!phone?.id || typeof phone.duoplus_id !== 'string' || !phone.duoplus_id) return fail('proxy_phone_unknown');
  if (!db?.transaction || !duoplus?.info || !duoplus?.checkProxy || !duoplus?.initProxy) return fail('proxy_not_configured');
  let fresh;
  try { fresh = await phoneIsFresh(db, order, phone); } catch { fresh = false; }
  if (!fresh) return fail('phone_not_fresh');
  let settings;
  try { settings = proxySettings(proxy.settings ?? {}); } catch { return fail('proxy_settings_invalid'); }
  if (typeof proxy.withinBudget === 'function' && !proxy.withinBudget()) return fail('time_budget');

  // The phone keeps its brand and model: unreadable means no initProxy at all.
  const identity = await phoneIdentity(duoplus, phone.duoplus_id);
  if (!identity) return fail('phone_identity_unknown');

  // A phone that already has a proxy keeps it untouched (Saad, 16 Dec 2026: a DataImpulse sticky session holds one
  // Saudi exit IP; re-setting it changes the IP and can restart the phone). Only its exit is checked: Saudi goes on,
  // anything else stops here without changing the proxy. A phone without a proxy gets one below, as before.
  let current = null;
  try { current = await duoplus.info(phone.duoplus_id); } catch { current = null; }
  const currentId = typeof current?.proxy?.id === 'string' || typeof current?.proxy?.id === 'number' ? String(current.proxy.id) : '';
  if (currentId) {
    const exit = await proxyExit(duoplus, phone.duoplus_id, { ipScanChannel: settings.ipScanChannel });
    // Only a live check counts here: DuoPlus's last saved reading (`source: phone_info`) can say Saudi for a dead proxy.
    if (!exit || exit.source === 'phone_info') return fail('proxy_check_failed');
    if (String(exit.country ?? '').trim().toLowerCase() !== SAUDI) return fail('proxy_not_saudi');
    const kept = { mode: 'kept', country: SAUDI, set_by: 'kept', proxy_id: currentId.slice(0, 64), exit_ip: exit.ip ?? null, checked_at: new Date().toISOString() };
    try { await saveProxyNote(db, order.id, kept); } catch { /* the note is for people only */ }
    return { ok: true, port: null, mode: 'kept', country: SAUDI };
  }

  const login = await proxyLogin({ db, phone, proxy, sessionMinutes: settings.sessionMinutes });
  if (!login.ok) {
    if (login.subuserId) {
      try { await saveProxyNote(db, order.id, { unrecorded_subuser_id: login.subuserId }); } catch { /* best effort */ }
    }
    return fail(login.reason);
  }

  let port;
  try { port = await claimProxyPort(db, order.id, settings); } catch { return fail('proxy_port_failed'); }
  if (port === null) return fail('no_proxy_port');
  const { username } = stickySession({ login: login.login, countryCode: SAUDI, sessionMinutes: settings.sessionMinutes, port, protocol: PROXY_PROTOCOL });
  const endpoint = { host: PROXY_HOST, port, protocol: PROXY_PROTOCOL, user: username, password: login.password };

  // Check first: a proxy that does not answer from Saudi Arabia is never put on the phone. DuoPlus's answer echoes
  // the login and password back, so only its success, country and address are read from it.
  let check;
  try {
    check = await duoplus.checkProxy({ ...endpoint, ip_scan_channel: settings.ipScanChannel });
  } catch {
    return fail('proxy_check_failed');
  }
  if (check?.dryRun || check?.success !== true) return fail('proxy_check_failed');
  const country = typeof check.country === 'string' ? check.country.trim().toLowerCase() : '';
  if (country !== SAUDI) return fail('proxy_not_saudi');

  let setBy = 'init';
  let proxyId = null;
  try {
    await duoplus.initProxy({
      images: [{
        image_id: phone.duoplus_id, ip_scan_channel: settings.ipScanChannel, proxy: endpoint, locale: { ...PHONE_LOCALE },
        brand: identity.brand, model: identity.model,
      }],
    }, { apply: true });
  } catch (error) {
    if (!alreadyInitialized(error)) return fail('proxy_setup_failed');
    // A phone that was set up before (reused from stock, or set up by hand) keeps its identity and locale: DuoPlus
    // refuses initProxy for it, so the checked endpoint is added as a proxy and the phone is pointed at its id.
    proxyId = await addAndAssignProxy(duoplus, { phone, order, endpoint, port, ipScanChannel: settings.ipScanChannel });
    if (!proxyId) return fail('proxy_setup_failed');
    setBy = 'update';
  }
  // Proof the identity held: a changed or unreadable brand or model stops here, before WhatsApp is ever opened.
  const after = await phoneIdentity(duoplus, phone.duoplus_id);
  if (!after || after.brand !== identity.brand || after.model !== identity.model) return fail('phone_identity_changed');
  const note = {
    port, mode: login.mode, country: SAUDI, set_by: setBy, ...(proxyId ? { proxy_id: proxyId } : {}),
    exit_ip: typeof check.ip === 'string' && check.ip.length <= 64 ? check.ip : null,
    checked_at: new Date().toISOString(),
  };
  try { await saveProxyNote(db, order.id, note); } catch { /* The phone is set; the note is for people only. */ }
  return { ok: true, port, mode: login.mode, country: SAUDI };
}

/**
 * Where the phone's internet comes out right now: DuoPlus's proxy check on the proxy the phone itself uses
 * (`cloudPhone/info` gives its proxy id; `proxy/check` by that id, so no login or password is handled here). Answers
 * `{ ip, city, region, country }` and nothing else (the check's answer can echo the login, which is never read), or
 * null when the phone has no proxy id or the check fails. Logged at each robot step and each keep-alive window.
 */
export async function proxyExit(duoplus, imageId, { ipScanChannel = 'ip2location' } = {}) {
  if (typeof duoplus?.info !== 'function' || typeof duoplus?.checkProxy !== 'function' || !imageId) return null;
  const field = (value, max) => (typeof value === 'string' && value.length <= max ? value : null);
  let info;
  try { info = await duoplus.info(imageId); } catch { return null; }
  const proxyId = typeof info?.proxy?.id === 'string' || typeof info?.proxy?.id === 'number' ? String(info.proxy.id) : null;
  if (proxyId) {
    let check = null;
    try { check = await duoplus.checkProxy({ proxy_id: proxyId, ip_scan_channel: ipScanChannel }); } catch { check = null; }
    if (check && !check.dryRun && check.success === true) {
      return { ip: field(check.ip, 64), city: field(check.city, 80), region: field(check.region, 80), country: field(check.country, 8) };
    }
  }
  // ASSUMED (DuoPlus docs, cloudPhone/info): without a proxy id, or when the check fails, DuoPlus's own last reading of
  // the phone's proxy (`proxy.ip`, `city`, `region`, `country`) is logged instead, marked as such.
  const ip = field(info?.proxy?.ip, 64);
  if (!ip) return null;
  return { ip, city: field(info.proxy.city, 80), region: field(info.proxy.region, 80), country: field(info.proxy.country, 8), source: 'phone_info' };
}
