const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function date(value) {
  const result = value instanceof Date ? value : new Date(value ?? 0);
  return Number.isNaN(result.getTime()) ? new Date(0) : result;
}

function protectedFromPowerOff(phone, now) {
  if (phone.order_state && phone.order_state !== 'live') return 'setup';
  if (phone.setup_live === false) return 'setup';
  if (phone.relink === true || (phone.relink_until && date(phone.relink_until) > now)) return 'relink';
  if (phone.restricted_at && now - date(phone.restricted_at) < DAY) return 'restriction';
  return null;
}

export function planPower({ phones = [], now = new Date(), settings = {} } = {}) {
  const current = date(now);
  const enabled = settings.sleep_mode_enabled === true;
  const everyDays = settings.sleep_every_days ?? 5;
  const onMinutes = settings.sleep_on_minutes ?? 30;
  if (!Number.isFinite(everyDays) || everyDays <= 0 || !Number.isFinite(onMinutes) || onMinutes <= 0) throw new Error('Invalid sleep schedule settings');
  const actions = [];
  for (const phone of phones) {
    if (phone.state === 'retired' || phone.state === 'wiping') continue;
    const on = phone.power_status === 'on' || phone.powered_on === true;
    if (on) actions.push({ type: 'record_phone_seen', phone: phone.id, duoplus_id: phone.duoplus_id, at: current.toISOString() });
    if (!enabled || phone.power_mode !== 'sleep') continue;
    const protection = protectedFromPowerOff(phone, current);
    if (protection && !on) {
      actions.push({ type: 'power_on', phone: phone.id, duoplus_id: phone.duoplus_id, at: current.toISOString(), reason: protection, apply: false });
      continue;
    }
    if (on) {
      const started = date(phone.last_power_on_at ?? phone.last_cycle_started_at);
      if (!protection && started.getTime() > 0 && current - started >= onMinutes * 60_000) {
        actions.push({ type: 'power_off', phone: phone.id, duoplus_id: phone.duoplus_id, at: current.toISOString(), apply: false });
      }
      continue;
    }
    const scheduled = phone.next_power_on_at
      ? date(phone.next_power_on_at)
      : phone.last_power_on_at
        ? new Date(date(phone.last_power_on_at).getTime() + everyDays * DAY)
        : current;
    if (scheduled > current) continue;
    const missed = current - scheduled >= HOUR;
    const retryAt = phone.power_retry_at ? date(phone.power_retry_at) : null;
    if (missed && !retryAt) {
      const nextHour = new Date(Math.floor(current.getTime() / HOUR) * HOUR + HOUR);
      actions.push({
        type: 'power_on', phone: phone.id, duoplus_id: phone.duoplus_id,
        at: nextHour.toISOString(), scheduled: true, reason: 'missed_cycle_retry', apply: false,
      });
    } else if (!retryAt || retryAt <= current) {
      actions.push({
        type: 'power_on', phone: phone.id, duoplus_id: phone.duoplus_id,
        at: current.toISOString(), reason: missed ? 'missed_cycle_retry' : 'scheduled_cycle', apply: false,
      });
    }
  }
  return actions;
}

export async function recordPhoneSeen(db, phoneId, at = new Date()) {
  if (!db?.query) throw new Error('A database client is required');
  await db.query('UPDATE public.wa_phones SET phone_seen_at = $2, updated_at = now() WHERE id = $1', [phoneId, date(at).toISOString()]);
}
