/**
 * The home page's data (docs/sales/home-page.md): what needs attention now,
 * and how today or the last 7 days went. Two read-only database functions,
 * for everyone in the Sales team and administrators.
 */
import { supabase } from '@/lib/supabase';

export type HomeRange = 'today' | 'week';
export interface HomeRow { client_id: string | null; name: string | null; at: string | null; task_id?: string; type?: string; rep?: string | null; text?: string | null; what?: string | null; why?: string }
export interface HomeList { count: number; rows: HomeRow[] }
export interface HomeVisit { id: string; client_id: string | null; name: string | null; at: string | null; status: string; project: string | null; rep: string | null }
export interface HomeNow { at: string; overdue: HomeList; waiting: HomeList; missed_calls: HomeList; no_task: HomeList; hot: HomeRow[]; hot_count: number; visits: HomeVisit[] }
export interface HomeMetrics { new_clients: number; reached: number; booked: number; visits: number; reserved: number }
export interface HomeTeamRow { user_id: string | null; name: string | null; done: number; due: number; overdue: number; calls: number; connected: number; booked: number }
export interface HomeProject { id: string; name: string | null; interest: number; booked: number; visits: number; reserved: number; units: number }
export interface HomePeriod {
  range: HomeRange; from: string; to: string; now: HomeMetrics; before: HomeMetrics;
  sources: { source: 'broadcast' | 'campaign' | 'call' | 'manual' | 'whatsapp'; clients: number; contacted: number }[];
  team: HomeTeamRow[]; projects: HomeProject[];
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const homeApi = {
  now: () => rpc<HomeNow>('app_home_now', {}),
  period: (range: HomeRange) => rpc<HomePeriod>('app_home_period', { p_range: range }),
};
export type HomeApi = typeof homeApi;

/** Change from before to now: "+18%", "−2" for small numbers, "=" when equal. */
export function change(now: number, before: number): { text: string; tone: 'up' | 'down' | 'same' } {
  if (now === before) return { text: '=', tone: 'same' };
  const tone = now > before ? 'up' : 'down';
  if (before < 10) return { text: `${now > before ? '+' : '−'}${Math.abs(now - before)}`, tone };
  return { text: `${now > before ? '+' : '−'}${Math.round((Math.abs(now - before) / before) * 100)}%`, tone };
}

/** True when the error means this account is not in the Sales team. */
export const notSales = (e: unknown) => /Permission required/i.test(e instanceof Error ? e.message : String(e));
