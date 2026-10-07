export interface SalesAgent {
  user_id: string;
  role: 'agent' | 'manager';
  available: boolean;
  daily_limit: number;
  project_ids: string[];
}
export interface Allocation { task_id: string; agent_id: string | null; working_day: string; reason: string }
export type RoutingReason = 'owner' | 'project' | 'overflow' | 'everyone_full' | 'no_available_agent';
// Follow-up lists call this for every scheduled date. Constructing thousands
// of identical Intl formatters blocks the browser; reuse the immutable one.
const riyadhDayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' });
export function riyadhDay(date: string | number | Date = Date.now()): string {
  return riyadhDayFormatter.format(new Date(date));
}
export function routeTask(args: { agents: SalesAgent[]; allocations: Allocation[]; day: string; ownerId?: string | null; projectId?: string | null; projectChanged?: boolean }) {
  const load = (id: string) => new Set(args.allocations.filter(a => a.agent_id === id && a.working_day === args.day).map(a => a.task_id)).size;
  const available = args.agents.filter(a => a.role === 'agent' && a.available);
  const ordered = (list: SalesAgent[]) => [...list].sort((a, b) => load(a.user_id) - load(b.user_id) || a.user_id.localeCompare(b.user_id));
  const capacity = available.filter(a => load(a.user_id) < a.daily_limit);
  const owner = !args.projectChanged && capacity.find(a => a.user_id === args.ownerId);
  if (owner) return { agentId: owner.user_id, reason: 'owner' as RoutingReason, load: load(owner.user_id) };
  const team = ordered(capacity.filter(a => !!args.projectId && a.project_ids.includes(args.projectId)));
  const any = ordered(capacity);
  const full = ordered(available);
  const agent = team[0] ?? any[0] ?? full[0];
  return { agentId: agent?.user_id ?? null, reason: (!agent ? 'no_available_agent' : team.length ? 'project' : any.length ? 'overflow' : 'everyone_full') as RoutingReason, load: agent ? load(agent.user_id) : 0 };
}
export interface ProjectMapping { signal: 'form' | 'campaign' | 'ad'; value: string; project_id: string }
export function resolveMainProject(signals: { explicit?: string | null; form?: string | null; campaign?: string | null; ad?: string | null }, mappings: ProjectMapping[]) {
  // Explicitly recorded interest wins by a visible, deliberate choice. All other
  // signals have equal weight: ambiguity is an exception, never a guessed winner.
  if (signals.explicit) return { projectId: signals.explicit, candidates: [signals.explicit], ambiguous: false };
  const candidates = [...new Set(mappings.filter(m => signals[m.signal] && m.value === signals[m.signal]).map(m => m.project_id))].sort();
  return { projectId: candidates.length === 1 ? candidates[0]! : null, candidates, ambiguous: candidates.length > 1 };
}
export const SALES_MODEL_NAMES = new Set(['clients', 'followups', 'appointments', 'visits', 'offer_prices', 'reservations', 'financing', 'ownership_transfer', 'phone_calls', 'chats']);
