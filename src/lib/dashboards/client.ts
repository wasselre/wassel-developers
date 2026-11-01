/**
 * Dashboards each manager builds (docs/sales/dashboard-builder.md). A dashboard
 * is a list of cards; each card picks a group of clients, a period, what to
 * measure and how to break it down. Numbers open the clients behind them, and
 * each client opens their timeline.
 */
import { supabase } from '@/lib/supabase';
import type { DashItem, DashSettings } from './blocks';

export type GroupKind = 'all' | 'new_arrivals' | 'broadcasts' | 'campaigns' | 'ads';
export type Measure = 'clients' | 'events' | 'tasks' | 'task_results' | 'funnel' | 'journey' | 'report';
export type Breakdown = 'none' | 'stage' | 'status' | 'owner' | 'person' | 'type' | 'result' | 'kind' | 'day' | 'week';
export type View = 'number' | 'bars' | 'trend' | 'funnel' | 'journey' | 'table' | 'report';
export type PeriodPreset = '7d' | '30d' | '90d' | 'custom';

export interface CardSpec {
  id: string;
  title: string;
  /** in_period: every broadcast or campaign in the card's period (instead of picked ones); active: only clients someone did something with. */
  /** ads: clients who arrived from these linked ad tags (app_ad_tags ids) or these campaigns' ads (docs/ad-attribution.md). */
  group: { kind: GroupKind; channel?: 'any' | 'whatsapp' | 'call' | 'created'; broadcast_ids?: string[]; campaigns?: string[]; ad_tag_ids?: string[];
    campaign_ids?: string[]; in_period?: boolean; active?: boolean };
  filters?: { stages?: string[]; owners?: string[] };
  period: { preset: PeriodPreset; from?: string; to?: string };
  measure: Measure;
  breakdown: Breakdown;
  view: View;
  kinds?: string[];
}
/** `cards` holds builder cards and, since 25 October 2026, blocks of the dashboard's type (./blocks.ts); `settings` its filters. */
export interface Dashboard { id: string; name: string; shared: boolean; cards: DashItem[]; settings?: DashSettings; mine: boolean; owner?: string | null; updated_at?: string; standard?: boolean; about?: string }
export interface CardRow { key: string; value: number; clients: number; label: string | null }
export interface CardResult { clients: number; events: number; from: string; to: string; measure: Measure; breakdown: Breakdown; rows: CardRow[] }
/** On a report: a bot button the client tapped, and a task created for them with how it ended. */
export interface ReportTap { tap: string; label: string | null; at: string }
export interface ReportTask { id: string; type: string; outcome: string; at: string; rep: string | null }
export interface DrillClient { client_id: string; name: string | null; phone: string | null; stage: string | null; status: string | null; owner: string | null; since: string; n: number;
  taps?: ReportTap[]; tasks?: ReportTask[] }
/** One page of the clients behind a row, and how many there are in all. */
export interface DrillPage { total: number; offset: number; clients: DrillClient[] }
export const DRILL_PAGE_SIZE = 10;
/** The main dashboard's headline numbers for a period and the same days before it. */
export interface KeyWindow {
  calls_in_hours: number; calls_answered: number; calls_outside: number; calls_outside_answered: number;
  wa_conversations: number; wa_replied: number; wa_within_hour: number; wa_avg_minutes: number | null;
  tasks_due: number; tasks_done: number; tasks_same_day: number; became_interested: number; closed: number; booked: number; visited: number; reserved: number;
}
export interface KeySampleChat { id: string; client_id: string | null; name: string | null; line: 'main' | 'rep'; at: string; replied_at: string | null; minutes: number | null; status: string; contact_id?: string | null; chat_record_id?: string | null }
export interface KeySampleCall { id: string; client_id: string | null; name: string | null; direction: string | null; at: string; seconds: number | null; agent: string | null; recorded: boolean }
export interface KeyNumbers { from: string; to: string; before_from: string; now: KeyWindow; before: KeyWindow; interested_now: number; chats: KeySampleChat[]; calls_sample: KeySampleCall[] }
export type InterestedActivity = 'any' | '24h' | '7d' | '30d' | 'older' | 'none';
export interface InterestedPage { total: number; all: number; offset: number; clients: InterestedClient[]; project_options: { id: string; name: string; clients: number }[] }
export type DrillKey = 'calls_in_hours' | 'calls_unanswered' | 'calls_outside' | 'wa' | 'wa_late' | 'wa_unreplied' | 'tasks_due' | 'tasks_not_done'
  | 'became_interested' | 'closed' | 'booked' | 'visited' | 'reserved' | 'leads';
/** One record behind a number; fields depend on `kind`. */
export interface DrillRow {
  kind: 'call' | 'chat' | 'task' | 'client' | 'appointment' | 'visit' | 'reservation' | 'lead'; id: string; client_id: string | null; name: string | null; at: string | null;
  answered?: boolean; in_hours?: boolean; seconds?: number | null; agent?: string | null;
  line?: 'main' | 'rep'; replied_at?: string | null; minutes?: number | null; status?: string | null; contact_id?: string | null; chat_record_id?: string | null;
  type?: string | null; result?: string | null; done_at?: string | null; rep?: string | null; stage?: string | null; by?: string | null; when?: string | null; ad?: string | null; new_client?: boolean;
}
export interface InterestedClient {
  client_id: string; name: string | null; phone: string | null; owner: string | null; last_action: { type: string | null; result: string | null; at: string | null } | null;
  last_activity_at: string | null; next_action: string | null; next_action_due_at: string | null; updated_at: string;
}
/** Paid ads: Meta's numbers with the people each ad brought (docs/sales/dashboard-builder.md). */
export interface AdNumbers { spend: number; impressions: number; link_clicks: number; conversations: number; first_replies: number; leads: number; new_clients: number; booked: number; visited: number }
export interface AdRow extends AdNumbers { meta_id: string; name: string | null; status: string | null; adset?: string | null; campaign?: string | null }
export interface MarketingAds {
  campaign?: string | null; campaign_options?: { meta_id: string; name: string | null; status: string | null }[];
  currency: string | null; updated_at: string | null; from: string; to: string; before_from: string; before_to: string;
  totals: { now: AdNumbers & { reach: number; reserved: number }; before: AdNumbers & { reach: number; reserved: number } };
  campaigns: AdRow[]; ads: AdRow[]; daily: { day: string; spend: number; conversations: number; leads: number }[];
}
export interface TimelineEvent { at: string; kind: string; source: string; source_id: string; detail: Record<string, unknown>; by: string | null }
/** A Meta campaign a marketing dashboard can follow, with the linked ads (app_ad_tags ids) of its Meta ads. */
export interface AdCampaign { meta_id: string; name: string | null; status: string | null; ad_tag_ids: string[] }
export interface DashboardOptions {
  broadcasts: { id: string; label: string; tag: string; at: string }[];
  campaigns: { name: string; clients: number; last: string }[];
  owners: { id: string; name: string }[];
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/**
 * Up to three cards are counted at once, the rest wait their turn. A card over
 * every client took about 3.5 s of database work and three at once passed the
 * 8-second limit; since migration 20261018180000 one takes about 1.3 s, and
 * three at once 2.2-2.4 s each (measured 18 October 2026). A waiting card
 * that is no longer on screen (`ticket.cancelled`) is skipped.
 */
export interface Ticket { cancelled: boolean }
export const STALE = 'stale_card_request';
export const CARDS_AT_ONCE = 3;
let running = 0;
const waiting: (() => void)[] = [];
const startWaiting = () => { while (running < CARDS_AT_ONCE && waiting.length) waiting.shift()!(); };
export function fewAtATime<T>(run: () => Promise<T>, ticket?: Ticket): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      if (ticket?.cancelled) { reject(new Error(STALE)); return; }
      running++;
      Promise.resolve().then(run).then(resolve, reject).finally(() => { running--; startWaiting(); });
    };
    waiting.push(start);
    startWaiting();
  });
}

/** The period a card covers, as dates the database reads. */
export function periodRange(p: CardSpec['period'], now = new Date()): { from: string; to: string } {
  if (p.preset === 'custom' && p.from) return { from: p.from, to: p.to || now.toISOString() };
  const days = p.preset === '30d' ? 30 : p.preset === '90d' ? 90 : 7;
  return { from: new Date(now.getTime() - days * 86_400_000).toISOString(), to: now.toISOString() };
}

/** The request the database receives for a card. */
export function cardRequest(card: CardSpec, now = new Date()) {
  return { group: card.group, filters: card.filters ?? {}, period: periodRange(card.period, now), measure: card.measure, breakdown: card.breakdown,
    ...(card.kinds?.length ? { kinds: card.kinds } : {}) };
}

export const dashboardsApi = {
  list: () => rpc<Dashboard[]>('app_dashboards_list', {}),
  save: (d: Pick<Dashboard, 'id' | 'name' | 'shared' | 'cards' | 'settings'>) =>
    rpc<Dashboard>('app_dashboard_save', { p_id: d.id, p_name: d.name, p_shared: d.shared, p_cards: d.cards, p_settings: d.settings ?? null }),
  remove: (id: string) => rpc<void>('app_dashboard_delete', { p_id: id }),
  card: (card: CardSpec, ticket?: Ticket) => fewAtATime(() => rpc<CardResult>('app_dashboard_card', { p_spec: cardRequest(card), p_key: null }), ticket),
  /** A page of the clients behind a row; `range` keeps every page on the period the card was counted for. */
  drill: (card: CardSpec, key: string, page: number, range?: { from: string; to: string }) => rpc<DrillPage>('app_dashboard_card', {
    p_spec: { ...cardRequest(card), ...(range ? { period: range } : {}) }, p_key: key, p_offset: (page - 1) * DRILL_PAGE_SIZE, p_limit: DRILL_PAGE_SIZE }),
  options: () => rpc<DashboardOptions>('app_dashboard_options', {}),
  adCampaigns: () => rpc<AdCampaign[]>('app_dashboard_ad_campaigns', {}),
  /** My «لوحاتي» list, in order: 'std:<catalog id>' or 'dash:<dashboard id>'. */
  /** Paid ads for the ad account's days from `from` to `to` (both included). */
  ads: (from: string, to: string, campaign: string | null = null) => rpc<MarketingAds>('app_marketing_ads', { p_from: from, p_to: to, p_campaign: campaign }),
  /** Headline numbers; `seed` picks another five random chats and calls. */
  keyNumbers: (from: string, to: string, seed = 0) => rpc<KeyNumbers>('app_key_numbers', { p_from: from, p_to: to, p_seed: seed }),
  /** Clients at «مهتم», 10 per page, most recently updated first. */
  interested: (offset: number, project: string | null = null, activity: InterestedActivity = 'any') =>
    rpc<InterestedPage>('app_interested_clients', { p_offset: offset, p_limit: 10, p_project: project, p_activity: activity }),
  /** The records behind one of «الأهم»'s numbers, 10 per page. */
  keyDrill: (key: DrillKey, from: string, to: string, offset: number) => rpc<{ key: DrillKey; total: number; offset: number; rows: DrillRow[] }>('app_key_drill', { p_key: key, p_from: from, p_to: to, p_offset: offset }),
  pins: () => rpc<string[]>('app_dashboard_pins_list', {}),
  pin: (item: string, on: boolean) => rpc<string[]>('app_dashboard_pin', { p_item: item, p_on: on }),
  pinOrder: (items: string[]) => rpc<string[]>('app_dashboard_pins_order', { p_items: items }),
  timeline: (clientId: string) => rpc<TimelineEvent[]>('app_client_timeline', { p_client: clientId, p_limit: 500 }),
};
export type DashboardsApi = typeof dashboardsApi;
