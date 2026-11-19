/**
 * The duty roster (docs/level-zero.md, "Duty roster"): every schedule block
 * carries duties — who answers the official WhatsApp, takes inbound calls
 * (9200, in the Maqsam app), calls new leads, calls back missed calls, and
 * works their own clients' planned follow-ups. The database decides who holds
 * which duty when (ws_roster / duty_holders) and routes work inside a duty;
 * this module labels duties, lays the week out per person and day, words the
 * My Work line and loads it (app_my_duty).
 */
import { supabase } from '@/lib/supabase';
import type { CoverageConfig, DutyKey, MyDuty, RosterWindow } from '@/lib/access/types';
import { tzOffsetMs } from '@/lib/access/zonedTime';

export const DUTY_KEYS: DutyKey[] = ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups'];
export const INBOUND_DUTIES: DutyKey[] = ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks'];

/** [English, Arabic, short English, short Arabic]. */
export const DUTY_LABEL: Record<DutyKey, [string, string, string, string]> = {
  whatsapp_replies: ['Official WhatsApp replies', 'ردود واتساب الرسمي', 'WhatsApp', 'واتساب'],
  inbound_calls: ['Inbound calls (9200)', 'المكالمات الواردة (9200)', 'Inbound calls', 'المكالمات الواردة'],
  new_lead_calls: ['New-lead calls', 'الاتصال بالعملاء الجدد', 'New leads', 'عملاء جدد'],
  missed_call_callbacks: ['Missed-call callbacks', 'معاودة الاتصال بالمكالمات الفائتة', 'Missed calls', 'المكالمات الفائتة'],
  own_followups: ['Own clients’ planned follow-ups', 'متابعات عملائه المخططة', 'Own follow-ups', 'متابعاته'],
};
export const dutyLabel = (d: DutyKey, isAr: boolean, short = false) => DUTY_LABEL[d]?.[(short ? 2 : 0) + (isAr ? 1 : 0)] ?? d;
/** Sorted in the fixed order. */
export const sortDuties = (duties: readonly string[]) => DUTY_KEYS.filter((d) => duties.includes(d));
export const dutiesLabel = (duties: readonly string[], isAr: boolean, short = true) =>
  sortDuties(duties).map((d) => dutyLabel(d, isAr, short)).join(isAr ? ' · ' : ' · ');

/** Chip colours per duty (light background, readable text). */
export const DUTY_TONE: Record<DutyKey, string> = {
  whatsapp_replies: 'bg-(--standard-sand) text-(--standard-earth) border-(--standard-border-14)',
  inbound_calls: 'bg-(--standard-sand) text-(--standard-earth) border-(--standard-border-14)',
  new_lead_calls: 'bg-(--standard-sand) text-(--standard-earth) border-(--standard-border-14)',
  missed_call_callbacks: 'bg-(--standard-sand) text-(--standard-earth) border-(--standard-border-14)',
  own_followups: 'bg-(--standard-sand) text-(--standard-earth) border-(--standard-border-14)',
};
/** A block's colour: customer-facing duties (copper), own follow-ups only (sand). */
export const blockTone = (duties: readonly string[]) =>
  duties.some((d) => INBOUND_DUTIES.includes(d as DutyKey)) ? 'border-copper/40 bg-copper/5' : 'border-sand bg-sand/20';

// ---------------------------------------------------------------- the week per person
const local = (iso: string, tz: string) => {
  const ms = Date.parse(iso);
  const s = new Date(ms + tzOffsetMs(ms, tz)).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
};
const minutesOf = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const hm = (m: number) => (m >= 1440 ? '24:00' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);

export interface RosterBlock { from: string; to: string; duties: DutyKey[] }
export interface RosterDay { date: string; dow: number }
export interface RosterRow { user_id: string; days: RosterBlock[][] }

/** The seven days from week_from in the workspace timezone. */
export function rosterDays(weekFrom: string, tz: string): RosterDay[] {
  const start = local(weekFrom, tz).date;
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(Date.parse(start + 'T00:00:00Z') + i * 86400_000).toISOString().slice(0, 10);
    return { date, dow: new Date(date + 'T00:00:00Z').getUTCDay() };
  });
}

/**
 * Per person and day: the blocks of time with the duties held in each
 * (consecutive minutes with the same duties are one block).
 */
export function rosterBlocks(windows: readonly RosterWindow[], userId: string, date: string, tz: string): RosterBlock[] {
  const pieces: Array<{ from: number; to: number; duty: DutyKey }> = [];
  for (const w of windows) {
    if (w.user_id !== userId) continue;
    const s = local(w.starts_at, tz); const e = local(w.ends_at, tz);
    if (e.date < date || s.date > date) continue;
    const from = s.date < date ? 0 : minutesOf(s.time);
    const to = e.date > date ? 1440 : minutesOf(e.time);
    if (to > from) pieces.push({ from, to, duty: w.duty });
  }
  if (!pieces.length) return [];
  const cuts = [...new Set(pieces.flatMap((p) => [p.from, p.to]))].sort((a, b) => a - b);
  const out: Array<{ from: number; to: number; duties: DutyKey[] }> = [];
  for (let i = 0; i < cuts.length - 1; i += 1) {
    const a = cuts[i]!, b = cuts[i + 1]!;
    const duties = sortDuties(pieces.filter((p) => p.from <= a && b <= p.to).map((p) => p.duty));
    if (!duties.length) continue;
    const last = out[out.length - 1];
    if (last && last.to === a && last.duties.join() === duties.join()) last.to = b;
    else out.push({ from: a, to: b, duties });
  }
  return out.map((x) => ({ from: hm(x.from), to: hm(x.to), duties: x.duties }));
}

/** The roster grid: people with any duty this week (others hidden), seven days each. */
export function rosterGrid(cov: Pick<CoverageConfig, 'roster' | 'week_from'>, tz: string, people: ReadonlyArray<{ user_id: string }>): { days: RosterDay[]; rows: RosterRow[] } {
  const days = rosterDays(cov.week_from, tz);
  const windows = cov.roster ?? [];
  const ids = people.map((p) => p.user_id).filter((id) => windows.some((w) => w.user_id === id));
  return { days, rows: ids.map((user_id) => ({ user_id, days: days.map((d) => rosterBlocks(windows, user_id, d.date, tz)) })) };
}

// ---------------------------------------------------------------- My Work
type Rpc = (name: string, args: Record<string, unknown>) => unknown;
let previewRpc: Rpc | null = null;
/** Dev-only previews and tests replace the backend. */
export function installDutyPreviewRpc(fn: Rpc | null) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewRpc = fn;
}

export async function loadMyDuty(): Promise<MyDuty> {
  if (previewRpc) return await previewRpc('app_my_duty', {}) as MyDuty;
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc('app_my_duty', {});
  if (error) throw new Error(error.message);
  return data as MyDuty;
}

// A 12-hour clock with Latin digits, «4:00 م» / "4:00 PM", as everywhere in the app (SPEC B6.3; S1 audit B7).
const clock = (iso: string, tz: string, isAr: boolean, withDay: boolean, now?: string) => {
  const sameDay = now ? local(iso, tz).date === local(now, tz).date : true;
  const parts = new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn' : 'en-US', {
    timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true, ...(withDay && !sameDay ? { weekday: 'short' } : {}),
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const time = `${Number(part('hour'))}:${part('minute')} ${part('dayPeriod')}`;
  return withDay && !sameDay ? `${part('weekday')} ${time}` : time;
};

/**
 * "On duty now: WhatsApp · Inbound calls · … until 22:00", or "Not on duty —
 * own follow-ups only" (with when the next duty starts).
 */
export function myDutyLine(d: MyDuty, isAr: boolean): { onDuty: boolean; text: string; next: string | null } {
  const inbound = sortDuties(d.duties).filter((x) => INBOUND_DUTIES.includes(x));
  const next = d.next_at ? (isAr ? `المناوبة التالية: ${clock(d.next_at, d.timezone, isAr, true, d.now)}` : `Next duty: ${clock(d.next_at, d.timezone, isAr, true, d.now)}`) : null;
  if (!inbound.length) {
    return { onDuty: false, text: isAr ? 'لست في المناوبة الآن — متابعات عملائك فقط' : 'Not on duty — own follow-ups only', next };
  }
  const until = d.until ? (isAr ? ` حتى ${clock(d.until, d.timezone, isAr, true, d.now)}` : ` until ${clock(d.until, d.timezone, isAr, true, d.now)}`) : '';
  const own = d.duties.includes('own_followups') ? (isAr ? ' · ومتابعاتك' : ' · and your follow-ups') : '';
  return { onDuty: true, text: `${isAr ? 'في المناوبة الآن: ' : 'On duty now: '}${inbound.map((x) => dutyLabel(x, isAr, true)).join(' · ')}${own}${until}`, next: null };
}
