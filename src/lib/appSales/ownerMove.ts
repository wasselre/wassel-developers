import { salesRpc } from './client';

/** Moving clients to another employee (20261216120000). The server decides who may, what moves and who a sale counts for. */
export interface MovePerson { user_id: string; name_ar: string; name_en: string; open_tasks: number; away_until: string | null }
export interface MoveDeal {
  id: string;
  /** 'open': the manager chooses who the sale counts for. 'rest': a closed deal with something left to do. */
  kind: 'open' | 'rest';
  status: string;
  unit_id: string | null;
  unit_number: string | null;
  project_name: string | null;
  employee: string | null;
  sale_for: string | null;
}
export interface MoveClient {
  client_id: string;
  client_name: string | null;
  from: string | null;
  to: string | null;
  retired: boolean;
  tasks: { id: string; due: string | null; late: boolean; first_call: boolean }[];
  appointments: { id: string; at: string }[];
  series: string[];
  messages: string[];
  replies: { id: string; due: string | null; moves: boolean }[];
  deals: MoveDeal[];
  old_line: { label_ar: string | null; label_en: string | null } | null;
  stamp: string;
}
export interface MoveSummary {
  at: string;
  clients: MoveClient[];
  people: Record<string, { name_ar: string; name_en: string }>;
  load: Record<string, { day: string; has: number; gets: number }[]>;
}
export interface MoveRequest { client_id: string; to: string; stamp: string; deals: { id: string; sale_for: string }[] }

export const loadMovePeople = () => salesRpc<MovePerson[]>('app_sales_owner_move_people');
/** Writes nothing. `to` null shares the clients out across the team. */
export const loadMoveSummary = (clients: string[], to: string | null) => salesRpc<MoveSummary>('app_sales_owner_move_summary', { p_clients: clients, p_to: to });
/** `reference`: one press is one move, so a press repeated after a lost answer moves nothing twice. */
export const saveMove = (moves: MoveRequest[], reference: string) => salesRpc<{ clients: number; again: boolean }>('app_sales_owner_move', { p_moves: moves, p_reference: reference });

/** Who each open deal's sale counts for: the manager's own choice, else the new employee. */
export function moveRequest(client: MoveClient, chosen: Record<string, string>): MoveRequest | null {
  if (!client.to) return null;
  return {
    client_id: client.client_id,
    to: client.to,
    stamp: client.stamp,
    deals: client.deals.filter((deal) => deal.kind === 'open').map((deal) => ({ id: deal.id, sale_for: chosen[deal.id] ?? client.to! })),
  };
}

/** The people one deal's sale may count for: the new employee first, then the deal's own, then whoever has it now. */
export function salePeople(client: MoveClient, deal: MoveDeal): string[] {
  return [...new Set([client.to, deal.employee, deal.sale_for].filter((id): id is string => !!id))];
}

export type MoveFailure = 'changed' | 'unavailable' | 'denied' | 'failed';
export function moveFailure(error: unknown): MoveFailure {
  const message = error instanceof Error ? error.message : '';
  if (/client_changed|same_owner/.test(message)) return 'changed';
  if (/owner_unavailable/.test(message)) return 'unavailable';
  if (/permission_required|cannot see|permission denied/i.test(message)) return 'denied';
  return 'failed';
}
