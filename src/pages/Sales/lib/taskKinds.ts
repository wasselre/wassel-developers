/**
 * Kind tabs inside My Work's «مهام الاتصال» and «رسائل واتساب» lanes (owner,
 * 2026-10-18: "tabs classifying task types").
 *
 * Call tasks differ by follow-up TYPE (booking call, no-show recovery, after
 * visit, maintenance …), so their tabs are the types, in the sales-process
 * order. WhatsApp tasks are almost all one type («متابعة واتساب»); what tells
 * them apart is WHY the engine booked them (`next_action_rule`), so their tabs
 * are reasons — with a client who has already replied always first.
 *
 * Pure — no React, no store — so it is testable.
 */
import { getFollowUpTypeConfig, getSalesProcessConfig } from '@/lib/salesProcess';
import type { FollowupTask } from './myWork';

export const ALL_KINDS = 'all';

export interface TaskKind {
  key: string;
  ar: string;
  en: string;
}

export interface KindTab extends TaskKind {
  count: number;
}

const OTHER: TaskKind = { key: 'other', ar: 'أخرى', en: 'Other' };

/** A call task's kind: its follow-up type, labelled from the sales process. */
export function callKind(t: FollowupTask): TaskKind {
  if (!t.typeKey) return OTHER;
  const cfg = getFollowUpTypeConfig(t.typeKey);
  return { key: t.typeKey, ar: cfg?.label_ar ?? t.typeKey, en: cfg?.label_en ?? t.typeKey };
}

const WHATSAPP_KINDS = {
  replied: { key: 'replied', ar: 'ردّ العميل', en: 'Client replied' },
  interested: { key: 'interested', ar: 'متابعة مهتم', en: 'Interested check-in' },
  never_reached: { key: 'never_reached', ar: 'لم نصل إليه', en: 'Never reached' },
  went_quiet: { key: 'went_quiet', ar: 'مهتم توقف عن الرد', en: 'Interested, went quiet' },
  no_response: { key: 'no_response', ar: 'لم يرد على رسالتنا', en: 'No reply to our message' },
  callback: { key: 'callback', ar: 'اتصل ولم نصل إليه', en: 'Called us, callback missed' },
  recontact: { key: 'recontact', ar: 'طلب التواصل لاحقاً', en: 'Asked to be contacted later' },
} satisfies Record<string, TaskKind>;

/** A WhatsApp task's kind: why it exists — first match wins. */
export function whatsappKind(t: FollowupTask): TaskKind {
  if (t.whatsappState === 'replied' || t.clientMessagedAt) return WHATSAPP_KINDS.replied;
  const rule = t.nextActionRule ?? '';
  const seq = /^sequence:([a-z_]+):/.exec(rule);
  if (seq?.[1] === 'unknown_interest') return WHATSAPP_KINDS.never_reached;
  if (seq?.[1] === 'interested_silent') return WHATSAPP_KINDS.went_quiet;
  const cat = /^catalog:([a-z_]+)\.([a-z_]+)$/.exec(rule);
  if (cat) {
    const [, from, outcome] = cat;
    if (outcome === 'no_response') return WHATSAPP_KINDS.no_response;
    if (outcome === 'interested') return WHATSAPP_KINDS.interested;
    if (outcome === 'recontact_later') return WHATSAPP_KINDS.recontact;
    if (from === 'missed_call_callback' && outcome === 'no_answer') return WHATSAPP_KINDS.callback;
  }
  if (t.recontactLater) return WHATSAPP_KINDS.recontact;
  // Not a plain WhatsApp follow-up (e.g. a rating request): name its type.
  if (t.typeKey && t.typeKey !== 'whatsapp_follow_up') return callKind(t);
  return OTHER;
}

const WHATSAPP_ORDER: string[] = Object.keys(WHATSAPP_KINDS);

/**
 * «All» first, then one tab per kind present (empty kinds are not shown), in
 * a fixed order: the sales-process type order for calls, the reason order
 * above for WhatsApp; unknown kinds after those, «Other» last.
 */
export function kindTabs(tasks: FollowupTask[], kindOf: (t: FollowupTask) => TaskKind): KindTab[] {
  const byKey = new Map<string, KindTab>();
  for (const t of tasks) {
    const k = kindOf(t);
    const tab = byKey.get(k.key);
    if (tab) tab.count += 1;
    else byKey.set(k.key, { ...k, count: 1 });
  }
  const order = [...getSalesProcessConfig().followup_types.map((f) => f.type as string), ...WHATSAPP_ORDER];
  const rank = (key: string) => (key === OTHER.key ? Infinity : order.indexOf(key) < 0 ? order.length : order.indexOf(key));
  const kinds = [...byKey.values()].sort((a, b) => rank(a.key) - rank(b.key) || b.count - a.count);
  return [{ key: ALL_KINDS, ar: 'الكل', en: 'All', count: tasks.length }, ...kinds];
}
