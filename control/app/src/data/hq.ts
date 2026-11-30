// Wassel HQ data calls. Every permission decision is the control database's; the app only hides what it would refuse.

export type RpcError = { code?: string; message?: string; details?: string };
export type RpcResult = { data: unknown; error: RpcError | null };
export type HqSource = {
  storage?: { from: (bucket: string) => { download: (path: string) => PromiseLike<{ data: Blob | null; error: unknown }> } };
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<RpcResult>;
  /** Edge Functions of the control project (the development space's transcription). */
  functions?: { invoke: (name: string, options: { body: Record<string, unknown> }) => Promise<{ data: any; error: any }> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

export type CatalogueKind = 'workspace' | 'ai_feature' | 'product';
export type Sale = 'base' | 'addon' | 'pilot' | 'not_built';
export type Period = 'year' | 'month' | 'once';
export type TicketStatus = 'open' | 'waiting_client' | 'waiting_wassel' | 'closed';
export type TicketPriority = 'urgent' | 'high' | 'normal' | 'low';
export type TicketChannel = 'phone' | 'whatsapp' | 'email' | 'in_app' | 'wassel';

export type HqMe = { operator: boolean; email: string | null; name?: string | null; phone?: string | null; aal: string; secondFactorRequired: boolean; keys: string[]; switchedOff?: boolean };

export type HqClientRow = {
  slug: string; nameEn: string | null; nameAr: string | null; status: 'active' | 'suspended' | 'offboarding';
  ring: 'test' | 'early' | 'rest'; edition: string; origin: string;
  healthOk: boolean | null; healthAt: string | null;
  openTickets: number; urgentTickets: number; switchesOn: number; switchesPending: number; switchesDiffer?: number;
  wallet: null | { at: string; mode: string | null; state: string | null; availableSar: number | null; owedSar: number | null };
};

export type HqSwitch = {
  item: string; kind: CatalogueKind; workspace: string | null; nameEn: string; nameAr: string; sale: Sale;
  enabled: boolean | null; reason: string | null; updatedAt: string | null; pushedAt: string | null;
  pending: boolean; companyOn: boolean | null;
};

export type HqWalletSummary = {
  mode?: string; state?: string; available_sar?: number; balance_sar?: number; owed_sar?: number; held_sar?: number;
  floor_sar?: number; included_sar?: number; grace_until?: string | null; read_only_on?: string | null;
  recent_topups?: { method: string; net_sar: number; gross_sar: number; status: string; paid_at: string | null }[];
};

export type HqTicketRow = {
  id: string; number: number; slug?: string; clientNameAr?: string | null; clientNameEn?: string | null; title: string;
  priority: TicketPriority; status: TicketStatus; channel?: TicketChannel; openedAt: string; updatedAt: string;
  firstAnswerAt?: string | null; closedAt?: string | null;
};

export type HqClientDetail = {
  client: { slug: string; nameEn: string | null; nameAr: string | null; status: string; ring: string; edition: string; origin: string; createdAt: string };
  switches: HqSwitch[];
  modulesAt: string | null;
  wallet: null | { at: string; summary: HqWalletSummary };
  walletAllowed: boolean;
  tickets: HqTicketRow[] | null;
};

export type HqCatalogueItem = {
  item: string; kind: CatalogueKind; workspace: string | null; nameEn: string; nameAr: string; sale: Sale;
  /** The company wallet service this item's monthly price feeds; absent or null for a contract-only price. */
  walletService?: string | null;
  /** False for a product a client buys from its wallet, which HQ never switches. */
  switchable?: boolean;
  prices: Record<Period, number | null>;
  upcoming: { period: Period; amountSar: number | null; from: string }[];
};

export type HqTicketDetail = {
  ticket: {
    id: string; number: number; slug: string; title: string; priority: TicketPriority; status: TicketStatus;
    channel: TicketChannel; requester_name: string | null; requester_contact: string | null; opened_at: string;
    first_answer_at: string | null; closed_at: string | null; clientNameAr: string | null; clientNameEn: string | null;
  };
  messages: { id: number; at: string; author: string; authorEmail: string | null; fromClient: boolean; internal: boolean; body: string }[];
};

export type WebsiteRequestStatus = 'new' | 'contacted' | 'meeting_set' | 'closed' | 'spam';
export type WebsiteRequestFilter = WebsiteRequestStatus | 'all';
export type WebsiteRequestDeleteReason = 'data_deletion' | 'spam' | 'test' | 'duplicate';
export type WebsiteRequestProjects = 'planning' | '1-2' | '3-5' | '6-10' | '10+';
export type WebsiteRequestDepartment = 'sales' | 'marketing' | 'projects' | 'property' | 'finance' | 'procurement' | 'legal' | 'hr' | 'brokers' | 'portals';
export type WebsiteRequestContact = 'email' | 'whatsapp' | 'call';

export type HqWebsiteRequest = {
  id: string; number: number; receivedAt: string; lang: 'ar' | 'en';
  name: string; company: string; role: string | null; email: string; phone: string | null;
  projects: WebsiteRequestProjects; contactVia: WebsiteRequestContact[]; departments: WebsiteRequestDepartment[];
  message: string | null; status: WebsiteRequestStatus; note: string | null;
  handledBy: string | null; handledAt: string | null; updatedAt: string; handledByEmail: string | null;
};

export type HqWebsiteRequests = {
  counts: Record<WebsiteRequestStatus, number>;
  items: HqWebsiteRequest[];
};

export type HqAuditRow = {
  id: number; at: string; actor: string; actorEmail: string | null; action: string; slug: string | null;
  clientNameAr?: string | null; clientNameEn?: string | null; detail: Record<string, unknown>;
};

export class HqAccessError extends Error {
  constructor(public readonly reason: 'permission' | 'second_factor', public readonly key?: string) {
    super(reason === 'second_factor' ? 'Second factor required' : 'Permission required');
    this.name = 'HqAccessError';
  }
}

export class HqRefusal extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'HqRefusal';
  }
}

export async function call<T>(source: HqSource, name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await source.rpc(name, args);
  if (error) {
    if (error.code === '42501') {
      throw new HqAccessError(/second_factor/.test(error.message ?? '') ? 'second_factor' : 'permission', error.details);
    }
    const known = /^[a-z_]+$/.test(error.message ?? '') ? error.message! : 'failed';
    throw new HqRefusal(known);
  }
  return data as T;
}

export const loadMe = (source: HqSource) => call<HqMe>(source, 'hq_me');
export const loadClients = (source: HqSource) => call<HqClientRow[]>(source, 'hq_clients');
export const loadClient = (source: HqSource, slug: string) => call<HqClientDetail>(source, 'hq_client', { p_slug: slug });
export const loadCatalogue = (source: HqSource) => call<HqCatalogueItem[]>(source, 'hq_catalogue');
export const loadTickets = (source: HqSource, status: TicketStatus | 'active' | null) =>
  call<HqTicketRow[]>(source, 'hq_tickets', { p_status: status });
export const loadTicket = (source: HqSource, id: string) => call<HqTicketDetail>(source, 'hq_ticket', { p_id: id });
export const loadAudit = (source: HqSource) => call<HqAuditRow[]>(source, 'hq_audit_log', { p_limit: 200 });

export const setSwitch = (source: HqSource, slug: string, item: string, enabled: boolean, reason: string) =>
  call<unknown>(source, 'hq_switch_set', { p_slug: slug, p_item: item, p_enabled: enabled, p_reason: reason });
export const setPrice = (source: HqSource, item: string, period: Period, amountSar: number | null, from: string, note: string | null) =>
  call<unknown>(source, 'hq_price_set', { p_item: item, p_period: period, p_amount_sar: amountSar, p_from: from, p_note: note });
export const openTicket = (source: HqSource, input: {
  slug: string; title: string; priority: TicketPriority; channel: TicketChannel;
  requesterName: string | null; requesterContact: string | null; body: string;
}) => call<string>(source, 'hq_ticket_open', {
  p_slug: input.slug, p_title: input.title, p_priority: input.priority, p_channel: input.channel,
  p_requester_name: input.requesterName, p_requester_contact: input.requesterContact, p_body: input.body,
});
export const replyTicket = (source: HqSource, id: string, body: string, internal: boolean, fromClient: boolean) =>
  call<unknown>(source, 'hq_ticket_reply', { p_id: id, p_body: body, p_internal: internal, p_from_client: fromClient });
export const updateTicket = (source: HqSource, id: string, change: { status?: TicketStatus; priority?: TicketPriority }) =>
  call<unknown>(source, 'hq_ticket_update', { p_id: id, p_status: change.status ?? null, p_priority: change.priority ?? null, p_assigned_to: null });
export const loadWebsiteRequests = (source: HqSource, status: WebsiteRequestFilter | null = 'new') =>
  call<HqWebsiteRequests>(source, 'hq_website_requests', { p_status: status });
export async function loadWebsiteRequest(source: HqSource, id: string): Promise<HqWebsiteRequest> {
  const result = await loadWebsiteRequests(source, 'all');
  const request = result.items.find((item) => item.id === id);
  if (!request) throw new HqRefusal('request_not_found');
  return request;
}
export const updateWebsiteRequest = (source: HqSource, id: string, change: { status?: WebsiteRequestStatus; note?: string }) =>
  call<unknown>(source, 'hq_website_request_update', { p_id: id, p_status: change.status ?? null, p_note: change.note ?? null });
export const deleteWebsiteRequest = (source: HqSource, id: string, reason: WebsiteRequestDeleteReason) =>
  call<unknown>(source, 'hq_website_request_delete', { p_id: id, p_reason: reason });

/** Riyadh calendar day as YYYY-MM-DD. */
export function riyadhToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function firstOfNextMonth(now = new Date()): string {
  const [year, month] = riyadhToday(now).split('-').map(Number) as [number, number];
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
}

/** The 1st of each of the next `count` months, from the 1st of next month (Riyadh calendar). */
export function nextMonthStarts(count: number, now = new Date()): string[] {
  const [year, month] = riyadhToday(now).split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, index) => {
    const total = month + index; // 0-based month of next month onwards
    return `${year + Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
  });
}

export function firstOfNextYear(now = new Date()): string {
  return `${Number(riyadhToday(now).slice(0, 4)) + 1}-01-01`;
}
