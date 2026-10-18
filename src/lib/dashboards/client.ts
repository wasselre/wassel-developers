/**
 * Dashboards each manager builds (docs/sales/dashboard-builder.md). A dashboard
 * is a list of cards; each card picks a group of clients, a period, what to
 * measure and how to break it down. Numbers open the clients behind them, and
 * each client opens their timeline.
 */
import { supabase } from '@/lib/supabase';

export type GroupKind = 'all' | 'new_arrivals' | 'broadcasts' | 'campaigns';
export type Measure = 'clients' | 'events' | 'tasks' | 'task_results' | 'funnel' | 'journey' | 'report';
export type Breakdown = 'none' | 'stage' | 'status' | 'owner' | 'person' | 'type' | 'result' | 'kind' | 'day' | 'week';
export type View = 'number' | 'bars' | 'trend' | 'funnel' | 'journey' | 'table' | 'report';
export type PeriodPreset = '7d' | '30d' | '90d' | 'custom';

export interface CardSpec {
  id: string;
  title: string;
  /** in_period: every broadcast or campaign in the card's period (instead of picked ones); active: only clients someone did something with. */
  group: { kind: GroupKind; channel?: 'any' | 'whatsapp' | 'call' | 'created'; broadcast_ids?: string[]; campaigns?: string[]; in_period?: boolean; active?: boolean };
  filters?: { stages?: string[]; owners?: string[] };
  period: { preset: PeriodPreset; from?: string; to?: string };
  measure: Measure;
  breakdown: Breakdown;
  view: View;
  kinds?: string[];
}
export interface Dashboard { id: string; name: string; shared: boolean; cards: CardSpec[]; mine: boolean; owner?: string | null; updated_at?: string; standard?: boolean; about?: string }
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
export interface TimelineEvent { at: string; kind: string; source: string; source_id: string; detail: Record<string, unknown>; by: string | null }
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
 * Cards are counted one at a time. A card over every client takes about 3.5 s
 * of database work; three at once on the current database pass the 8-second
 * limit (measured 18 October 2026), so a dashboard fills card by card instead.
 * A card that is no longer on screen (`ticket.cancelled`) is skipped.
 */
export interface Ticket { cancelled: boolean }
export const STALE = 'stale_card_request';
let queue: Promise<unknown> = Promise.resolve();
export function oneAtATime<T>(run: () => Promise<T>, ticket?: Ticket): Promise<T> {
  const next = queue.then(() => (ticket?.cancelled ? Promise.reject(new Error(STALE)) : run()));
  queue = next.catch(() => undefined);
  return next;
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
  list: () => rpc<Dashboard[]>('alk_dashboards_list', {}),
  save: (d: Pick<Dashboard, 'id' | 'name' | 'shared' | 'cards'>) => rpc<Dashboard>('alk_dashboard_save', { p_id: d.id, p_name: d.name, p_shared: d.shared, p_cards: d.cards }),
  remove: (id: string) => rpc<void>('alk_dashboard_delete', { p_id: id }),
  card: (card: CardSpec, ticket?: Ticket) => oneAtATime(() => rpc<CardResult>('alk_dashboard_card', { p_spec: cardRequest(card), p_key: null }), ticket),
  /** A page of the clients behind a row; `range` keeps every page on the period the card was counted for. */
  drill: (card: CardSpec, key: string, page: number, range?: { from: string; to: string }) => rpc<DrillPage>('alk_dashboard_card', {
    p_spec: { ...cardRequest(card), ...(range ? { period: range } : {}) }, p_key: key, p_offset: (page - 1) * DRILL_PAGE_SIZE, p_limit: DRILL_PAGE_SIZE }),
  options: () => rpc<DashboardOptions>('alk_dashboard_options', {}),
  timeline: (clientId: string) => rpc<TimelineEvent[]>('alk_client_timeline', { p_client: clientId, p_limit: 500 }),
};
export type DashboardsApi = typeof dashboardsApi;
