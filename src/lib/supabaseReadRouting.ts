/**
 * Plain reads go to the nearest database (2026-10-16; read-only RPCs 2026-10-18).
 *
 * The primary database is in Sydney, about 400 ms per request from Saudi
 * Arabia. A read replica in Frankfurt answers in about 120 ms, and Supabase's
 * API load balancer sends each GET to whichever database is closest to the
 * caller (a Frankfurt read replica for Saudi users). Only PostgREST reads
 * (GET/HEAD under /rest/v1/) are routed there. Writes, Auth, Storage, Realtime
 * and Edge Functions keep the primary URL, so public and signed file URLs
 * never carry the load-balancer host, which stops existing when the replica
 * is removed.
 *
 * supabase-js sends every .rpc() as POST. Calls to the database functions in
 * READ_ONLY_RPCS are re-sent as GET, so the replica answers them too.
 *
 * Reads made while this tab is writing, or within READ_YOUR_WRITES_MS after,
 * stay on the primary: replication to Frankfurt takes about half a second, and
 * a refresh after saving must not see the replica before the change reaches
 * it. Writes to append-only logs (UNTRACKED_WRITE_TABLES) are the exception.
 * When the load balancer cannot be reached or the replica refuses a call,
 * the original request is repeated on the primary.
 *
 * VITE_SUPABASE_READ_URL switches this on; unset, every request goes to the
 * primary as before. A company on its own stack (VITE_APP_DATA_ORIGIN) has no
 * hosted replica, so the setting is ignored there.
 */
import { deploymentDataOrigin } from './isolation/deployment';

/**
 * Database functions the browser calls that only read. Each one's whole call
 * tree was checked in pg_proc on 2026-10-18: no INSERT/UPDATE/DELETE, sequence,
 * NOTIFY, lock, HTTP or cron calls, and no server-local state (pg_stat_*). A
 * replica cannot write, so a function here must never start writing; remove it
 * from this list first. The parameters listed with a function default to NULL,
 * so a null argument for them is simply left out of the GET.
 *
 * An RPC missing from this list counts as a write and keeps the next 2 s of
 * reads on the primary. The home page's two functions (call trees checked the
 * same way, 2026-10-18: 28 STABLE/IMMUTABLE functions) were missing, so a
 * third of the login's records ranges went to Sydney. Again on 2026-10-20: the
 * dashboards moved to the home page and their pins list was missing, so on a
 * first open 53 of 65 records ranges went to Sydney (usable after 8.6 s).
 * app_dashboard_pins_list and app_marketing_ads checked the same way that day
 * (STABLE, 9 and 10 functions, none writing), and the «الأهم» tab's
 * app_key_numbers and app_interested_clients, which the home page opens on
 * (STABLE, 18 and 13 functions, none writing; no setseed / set_config); and
 * app_key_drill, the records behind each «الأهم» number (STABLE; its helpers
 * agent_label, chat_target, ws_windows and dashboard_ignored only read); and
 * app_dashboard_ignored, the «تجاهل» clients, test numbers and their phones the
 * calls and sales results reports leave out (STABLE; dashboard_user,
 * dashboard_ignored_clients and dashboard_ignored_phones only read). Since
 * 20261025100000 the home and WhatsApp functions above also call
 * dashboard_ignored_clients/_contacts/_phones and ksa_phone_canon, and since
 * 20261025120000 these call dashboard_test_clients/_contacts and phone_key; all
 * only read. Brokers, commissions and collections (20261102200000-200100, STABLE,
 * checked in pg_proc on 2026-11-01): their helpers (commerce_require, can,
 * sales_client_scope, sales_scope_client_ids, broker_rules, collection_rules,
 * instalment_lines, collection_totals, ws_tz) only read; the write RPCs and
 * app_collection_reminders_run are not listed.
 *
 * The AI use page's reads (20261103800000, STABLE, 2026-11-03): app_ai_usage, app_ai_usage_actions,
 * app_ai_invoice, app_ai_estimate, app_ai_notices and app_ai_payment_status; their helpers (ai_month_view,
 * ai_ceiling, ai_prepaid_available, ai_waiting, ai_client_statement, has) only read. The month's row is
 * made by the server's budget hold, never by these. app_ai_features_in_plan (20261112500002) reads only
 * the feature registry and the optional, STABLE edition entitlement through ai_feature_in_plan.
 * app_ai_billing_mode reads only the optional wallet's mode through its STABLE helper, never money.
 *
 * app_company_profile_public and app_company_profile_get (2026-11-01) are STABLE,
 * read one row and call only app_user_id and has, which read.
 *
 * A call to one of these that cannot travel as a GET (an argument that is not
 * a plain value, or too long for a URL) stays a POST to the primary; it writes
 * nothing, so it does not keep the next reads there either.
 */
const READ_ONLY_RPCS: Readonly<Record<string, readonly string[]>> = {
  app_access_me: [],
  app_access_workspace: [],
  app_modules_me: [],
  app_ai_billing_mode: [],
  app_ai_estimate: [],
  app_ai_features_in_plan: [],
  app_ai_invoice: [],
  app_ai_notices: [],
  app_ai_payment_status: [],
  app_ai_usage: ['p_month'],
  app_ai_usage_actions: ['p_month', 'p_feature', 'p_user_id', 'p_before', 'p_before_id'],
  app_broker_client_search: [],
  app_broker_directory: [],
  app_broker_registration_list: ['p_broker', 'p_project', 'p_state'],
  app_broker_rules: [],
  app_callback_lookup: [],
  app_company_profile_get: [],
  app_company_profile_public: [],
  // Retirements of one client (20261216180000_client_retire_reason.sql): STABLE, reads the change history.
  app_client_retirements: [],
  app_client_leasing_handoffs: [],
  app_client_timeline: ['p_from', 'p_to'],
  app_collection_list: ['p_project', 'p_owner'],
  app_collection_rules: [],
  app_commission_list: ['p_status', 'p_project', 'p_broker'],
  app_coverage_windows: [],
  app_dashboard_ignored: [],
  app_dashboard_options: [],
  app_dashboard_pins_list: [],
  app_dashboards_list: [],
  app_deal_schedule: [],
  app_deals: [],
  app_home_now: [],
  app_home_period: [],
  app_interested_clients: ['p_project'],
  app_key_drill: [],
  app_key_numbers: [],
  app_marketing_ads: ['p_campaign'],
  app_marketing_compliance_context: ['p_kind', 'p_ref', 'p_platform'],
  app_ad_spend_statement: ['p_from', 'p_to'],
  app_social_connections_list: [],
  app_my_duty: ['p_at'],
  // Property management's Dashboard (20261208400000_property_management_dashboard.sql): STABLE, no temporary table, every helper it calls only reads.
  app_pm_dashboard: ['p_building', 'p_owner'],
  app_project_send_context: [],
  app_project_send_context_task: [],
  app_quality_my_reviews: [],
  app_response_board: [],
  app_sales_alarm_board: ['p_person'],
  app_sales_board_attention: [],
  app_sales_board_drill: ['p_person'],
  app_sales_board_people: [],
  app_sales_board_performance: ['p_person'],
  app_sales_board_settings: [],
  app_sales_catalog: [],
  app_sales_policy_read: [],
  app_sales_settings: [],
  app_setup_status: [],
  app_task_calls: [],
  app_inventory_snapshot_lean: [],
  app_whatsapp_insights: [],
  app_whatsapp_line_notices: [],
  app_whatsapp_lines_down: [],
  file_enrichment_peek: [],
  tracked_interest_timeline: [],
  wassell_effective_file_roles: [],
};

/**
 * Database functions that only read but must be answered by the PRIMARY:
 *  • the device record cache's catch-up and check (src/lib/recordCache/session.ts).
 *    It compares the rows this device holds with the server's own count; a
 *    replica running about half a second behind would report rows this tab
 *    already received through realtime as missing or stale and "repair" them
 *    backwards.
 *  • app_dashboard_card: it counts in session-local temporary tables, which a
 *    replica cannot create. Its call tree writes nothing else (checked in
 *    pg_proc on 2026-10-20: 30 functions, the only INSERT / UPDATE / DELETE are
 *    on its own temporary tables). The home page runs it for every card, so as
 *    a "write" it kept every read of the first open on Sydney.
 * These calls stay POSTs to the primary, and since they write nothing they do
 * not keep this tab's other reads on the primary.
 */
const PRIMARY_READ_RPCS: ReadonlySet<string> = new Set([
  'record_cache_clock',
  'record_cache_delta',
  'record_cache_digest',
  'record_cache_ids',
  'record_cache_rows',
  'app_dashboard_card',
]);

/** How long after this tab's last write its reads stay on the primary. */
export const READ_YOUR_WRITES_MS = 2000;

/** Tables whose writes do not keep this tab's reads on the primary: append-only
 * logs that nothing reads back at once (the tab already holds its own entry).
 * The app logs a sign-in on every page load, so before 2026-10-18 the first
 * 2 s of every login's reads went to Sydney. */
const UNTRACKED_WRITE_TABLES: ReadonlySet<string> = new Set(['activity_log']);
const MAX_GET_URL = 4000;

/** The load-balancer origin when `value` is exactly the bound project's; otherwise null. */
export function loadBalancerOrigin(value: string | undefined, projectRef: string | null): string | null {
  // On its own stack the company's data lives only there: never read from a hosted replica.
  if (!value || !projectRef || deploymentDataOrigin() !== undefined) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const exact = url.protocol === 'https:' && url.hostname === `${projectRef}-all.supabase.co`
    && !url.port && !url.username && !url.password
    && ['', '/'].includes(url.pathname) && !url.search && !url.hash;
  return exact ? url.origin : null;
}

/**
 * The browser's network guard (isolation/network.ts) only lets requests reach
 * the primary project URL. This admits the load balancer too, for exactly
 * the requests makeReadRoutingFetch sends there: GET/HEAD under /rest/v1/.
 */
export function permitsLoadBalancerReads(readOrigin: string | null): ((url: URL, method: string) => boolean) | undefined {
  if (!readOrigin) return undefined;
  return (url, method) => url.origin === readOrigin && (method === 'GET' || method === 'HEAD')
    && url.pathname.startsWith('/rest/v1/') && !url.username && !url.password;
}

/** Whether `name` is a database function checked to only read (READ_ONLY_RPCS). */
export function isReadOnlyRpc(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(READ_ONLY_RPCS, name);
}

/** GET query parameters for a read-only RPC's JSON body, or null when the call must stay a POST. */
export function readRpcQuery(name: string, body: BodyInit | null | undefined): URLSearchParams | null {
  const nullDefaults = isReadOnlyRpc(name) ? READ_ONLY_RPCS[name] : undefined;
  if (!nullDefaults) return null;
  if (body != null && typeof body !== 'string') return null;
  let args: unknown;
  try {
    args = body ? JSON.parse(body) : {};
  } catch {
    return null;
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return null;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    if (!/^p_[a-z0-9_]+$/.test(key)) return null;
    if (value === null && nullDefaults.includes(key)) continue;
    const text = queryValue(value);
    if (text === null) return null;
    query.append(key, text);
  }
  return query;
}

/** A GET argument as PostgREST reads it: scalars as text, arrays as {a,b}. Anything else stays a POST. */
function queryValue(value: unknown): string | null {
  if (typeof value === 'string' || typeof value === 'boolean') return String(value);
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  const plainItem = (item: unknown) => (typeof item === 'string' && /^[A-Za-z0-9_.:-]+$/.test(item))
    || (typeof item === 'number' && Number.isFinite(item));
  if (Array.isArray(value) && value.every(plainItem)) return `{${value.join(',')}}`;
  return null;
}

/** The load balancer has no replica to use, or the replica refused the call.
 * PGRST205/PGRST202 (no such table or function): the replica's API can reload
 * its schema before a new table, view or function has replicated (seen
 * 2026-10-18 for records_boot), so the primary is asked as well. */
async function refusedByReplica(response: Response): Promise<boolean> {
  if ([502, 503, 504].includes(response.status)) return true;
  if (response.status < 400) return false;
  const text = await response.clone().text().catch(() => '');
  return /Load balancer does not seem to be configured|read-only transaction|"25006"|"PGRST20[25]"/.test(text);
}

export function makeReadRoutingFetch(
  primaryOrigin: string,
  readOrigin: string | null,
  baseFetch: typeof fetch = (...args) => fetch(...args),
  now: () => number = () => Date.now(),
): typeof fetch {
  if (!readOrigin) return baseFetch;
  const reads = `${primaryOrigin}/rest/v1/`;
  const rpcs = `${reads}rpc/`;
  let writesInFlight = 0;
  let lastWriteAt = -Infinity;

  /** A read-only RPC POST re-sent as GET to the load balancer, or null to keep it a POST. */
  const rpcAsGet = (url: string, init: RequestInit | undefined): { url: string; init: RequestInit } | null => {
    const target = new URL(url);
    const query = readRpcQuery(target.pathname.slice('/rest/v1/rpc/'.length), init?.body);
    if (!query) return null;
    for (const [key, value] of query) target.searchParams.append(key, value);
    const routed = readOrigin + target.pathname + target.search;
    if (routed.length > MAX_GET_URL) return null;
    const headers = new Headers(init?.headers);
    headers.delete('Content-Type');
    const profile = headers.get('Content-Profile');
    if (profile) {
      headers.delete('Content-Profile');
      headers.set('Accept-Profile', profile);
    }
    return { url: routed, init: { ...init, method: 'GET', body: undefined, headers } };
  };

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(reads)) return baseFetch(input, init);
    const isRead = method === 'GET' || method === 'HEAD';
    const rpcName = !isRead && method === 'POST' && url.startsWith(rpcs) ? url.slice(rpcs.length).split(/[/?]/)[0]! : null;
    if (rpcName !== null && PRIMARY_READ_RPCS.has(rpcName)) return baseFetch(input, init);
    const asGet = rpcName !== null && !(input instanceof Request) ? rpcAsGet(url, init) : null;
    // A read-only function that cannot travel as a GET: a POST to the primary,
    // which writes nothing, so the next reads may still use the replica.
    if (rpcName !== null && !asGet && isReadOnlyRpc(rpcName)) return baseFetch(input, init);
    if (!isRead && !asGet) {
      if (UNTRACKED_WRITE_TABLES.has(url.slice(reads.length).split(/[/?]/)[0]!)) return baseFetch(input, init);
      writesInFlight++;
      try {
        return await baseFetch(input, init);
      } finally {
        writesInFlight--;
        lastWriteAt = now();
      }
    }
    if (writesInFlight > 0 || now() - lastWriteAt < READ_YOUR_WRITES_MS) return baseFetch(input, init);
    let response: Response;
    try {
      if (asGet) {
        response = await baseFetch(asGet.url, asGet.init);
      } else {
        const routed = readOrigin + url.slice(primaryOrigin.length);
        response = await baseFetch(input instanceof Request ? new Request(routed, input) : routed, init);
      }
    } catch (error) {
      if (init?.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
      return baseFetch(input, init);
    }
    return await refusedByReplica(response) ? baseFetch(input, init) : response;
  };
}
