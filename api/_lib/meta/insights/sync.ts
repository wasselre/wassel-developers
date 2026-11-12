/**
 * One import of Meta's numbers (docs/ad-attribution.md). The database starts
 * it (app_meta_insights_claim: switched on, one at a time, due), every window
 * is stored whole as soon as it is read, and the run is closed with what
 * happened. Reads only: the bound account, its object lists and its Insights.
 *
 * Each run reads, for the whole account:
 *   - the account's time zone and currency;
 *   - campaigns, ad sets and ads (status, budgets, budget remaining, issues);
 *   - per day, at ad, ad set and campaign level: today and the days before it
 *     Meta still revises (lookback, default 3), plus — until done — the
 *     backfill (default 90 days) in 30-day windows, newest first;
 *   - per day, ad, platform and position for the same windows;
 *   - since-start totals per level (reach and frequency do not add up).
 * About 11 GET requests a run; a rate limit stops the run and the database
 * waits as long as Meta asks before the next one.
 */
import { MetaApiError, type MetaInsightLevel } from '../../marketing/metaMarketingApi.js';
import {
  CORE_FIELDS, EXTRA_FIELDS, OBJECT_FIELDS, OBJECT_FIELDS_CORE, PLACEMENT_BREAKDOWNS, PLACEMENT_FIELDS, RANKING_FIELDS,
  addDays, dailyRow, dayIn, objectRow, objectsFromInsights, placementRow, totalRow, windows, type Raw,
} from './normalize.js';

export type Trigger = 'schedule' | 'manual';
export interface Claim {
  outcome: 'started' | 'disabled' | 'running' | 'not_due' | 'spacing' | 'backoff';
  run_id?: string; lease?: string; lookback_days?: number; backfill_days?: number; backfilled_from?: string | null; next_at?: string;
}
export interface InsightsDb {
  claim(trigger: Trigger, user: string | null): Promise<Claim>;
  store(lease: string, payload: Raw): Promise<void>;
  finish(lease: string, result: { status: 'ok' | 'partial' | 'rate_limited' | 'error'; since: string | null; until: string | null; counts: Raw;
    warnings: string[]; error: string | null; retrySeconds: number | null; backfilledFrom: string | null }): Promise<void>;
  afterImport?(): Promise<void>;
  afterCampaignDaily?(payload: { since: string; until: string; rows: Raw[] }): Promise<void>;
}
export interface InsightsSource {
  accountId: string;
  account(): Promise<{ id: string; timezone_name?: string; currency?: string }>;
  objects(edge: 'campaigns' | 'adsets' | 'ads', fields: string): Promise<Raw[]>;
  insights(params: { level: MetaInsightLevel; fields: string; time_range?: { since: string; until: string }; time_increment?: 1;
    date_preset?: 'maximum'; breakdowns?: string }): Promise<Raw[]>;
}
export interface SyncResult { outcome: Claim['outcome'] | 'ok' | 'partial' | 'rate_limited' | 'error'; run_id?: string; next_at?: string; counts?: Raw; error?: string }

const LEVELS: MetaInsightLevel[] = ['ad', 'adset', 'campaign'];
const EDGES = ['campaigns', 'adsets', 'ads'] as const;
const LEVEL_OF = { campaigns: 'campaign', adsets: 'adset', ads: 'ad' } as const;
const WINDOW_DAYS = 30;
// Currencies Meta counts without minor units (budgets are sent as is).
const NO_MINOR_UNITS = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND']);

/** A field Meta does not accept for this request (#100): read again with the core fields. */
const fieldRefused = (e: unknown) => e instanceof MetaApiError && e.code === 100;

/** What the run log keeps of an error: Meta's code and a short message, never a URL or token. */
export function safeError(e: unknown): string {
  if (e instanceof MetaApiError) return `Meta ${e.code ?? e.httpStatus}${e.subcode ? '/' + e.subcode : ''}: ${e.message.replace(/https?:\/\/\S+/g, '[url]').slice(0, 300)}`;
  return (e instanceof Error ? e.message : 'Import failed').replace(/https?:\/\/\S+/g, '[url]').slice(0, 300);
}

export async function runInsightsSync(deps: { db: InsightsDb; meta: InsightsSource; trigger: Trigger; user?: string | null;
  now?: () => number; budgetMs?: number }): Promise<SyncResult> {
  const now = deps.now ?? Date.now;
  const deadline = now() + (deps.budgetMs ?? 42_000);
  const claim = await deps.db.claim(deps.trigger, deps.user ?? null);
  if (claim.outcome !== 'started' || !claim.lease) return { outcome: claim.outcome, next_at: claim.next_at };
  const lease = claim.lease;
  const counts = { requests: 0, objects: 0, daily: 0, placements: 0, totals: 0 };
  const warnings: string[] = [];
  let since: string | null = null, until: string | null = null, backfilledFrom: string | null = null, partial = false;
  const read = async <T>(fn: () => Promise<T>) => { counts.requests += 1; return fn(); };
  const insights = async (label: string, params: Parameters<InsightsSource['insights']>[0], core: string) => {
    try { return await read(() => deps.meta.insights(params)); }
    catch (e) {
      if (!fieldRefused(e)) throw e;
      if (!warnings.includes(label)) warnings.push(label);
      return read(() => deps.meta.insights({ ...params, fields: core }));
    }
  };
  try {
    const account = await read(() => deps.meta.account());
    if (account.id !== `act_${deps.meta.accountId}`) throw new Error('The ad account does not match the approved binding.');
    const timezone = account.timezone_name || 'Asia/Riyadh';
    const currency = (account.currency || 'SAR').toUpperCase();
    await deps.db.store(lease, { account: { timezone, currency } });

    // Campaigns, ad sets and ads as Meta lists them now.
    const objects: Raw[] = [];
    for (const edge of EDGES) {
      let list: Raw[];
      try { list = await read(() => deps.meta.objects(edge, OBJECT_FIELDS[edge])); }
      catch (e) {
        if (!fieldRefused(e)) throw e;
        warnings.push(`objects:${edge}`);
        list = await read(() => deps.meta.objects(edge, OBJECT_FIELDS_CORE[edge]));
      }
      for (const o of list) { const r = objectRow(o, LEVEL_OF[edge], NO_MINOR_UNITS.has(currency) ? 1 : 100); if (r) objects.push(r); }
    }
    await deps.db.store(lease, { objects });
    counts.objects = objects.length;

    // Today and the days Meta still revises; then the backfill still missing.
    const today = dayIn(timezone, new Date(now()));
    const lookback = Math.max(1, Math.min(28, claim.lookback_days ?? 3));
    since = addDays(today, -(lookback - 1));
    until = today;
    const target = addDays(today, -(Math.max(lookback, claim.backfill_days ?? 90) - 1));
    const backfillEnd = addDays(claim.backfilled_from && claim.backfilled_from < since ? claim.backfilled_from : since, -1);
    const plan = [{ since, until: today }, ...(backfillEnd >= target ? windows(target, backfillEnd, WINDOW_DAYS) : [])];
    const fields = [...CORE_FIELDS, ...EXTRA_FIELDS].join(',');
    const readWindow = async (w: { since: string; until: string }) => {
      for (const level of LEVELS) {
        const rows = await insights(`insights:${level}`, { level, fields, time_range: w, time_increment: 1 }, CORE_FIELDS.join(','));
        if (level === 'ad') await deps.db.store(lease, { objects: objectsFromInsights(rows) });
        const daily = rows.map((r) => dailyRow(r, level)).filter((r): r is Raw => r !== null);
        await deps.db.store(lease, { daily: { level, since: w.since, until: w.until, rows: daily } });
        if (level === 'campaign' && deps.db.afterCampaignDaily) {
          await deps.db.afterCampaignDaily({ since: w.since, until: w.until, rows: daily });
        }
        counts.daily += daily.length;
      }
      const byPlacement = await insights('placements', { level: 'ad', fields: PLACEMENT_FIELDS.join(','), time_range: w, time_increment: 1,
        breakdowns: PLACEMENT_BREAKDOWNS }, PLACEMENT_FIELDS.join(','));
      const placements = byPlacement.map(placementRow).filter((r): r is Raw => r !== null);
      await deps.db.store(lease, { placements: { since: w.since, until: w.until, rows: placements } });
      counts.placements += placements.length;
    };
    for (const [i, w] of plan.entries()) {
      if (i > 0 && now() > deadline - 12_000) { partial = true; break; }
      if (i === 0) {
        await readWindow(w);
        if (plan.length === 1) backfilledFrom = claim.backfilled_from ?? target;
        continue;
      }
      // A backfill window that fails (other than a rate limit) is tried again next run; today's numbers are already saved.
      try { await readWindow(w); }
      catch (e) {
        if (e instanceof MetaApiError && e.isTransient && e.httpStatus < 500) throw e;
        warnings.push(`backfill ${w.since}..${w.until}: ${safeError(e)}`);
        partial = true;
        break;
      }
      // The run log's window is what this run read.
      backfilledFrom = w.since;
      since = w.since;
    }

    // Since-start totals (reach, frequency, rankings).
    if (now() < deadline - 6_000) {
      for (const level of LEVELS) {
        const extra = level === 'ad' ? [...EXTRA_FIELDS, ...RANKING_FIELDS] : EXTRA_FIELDS;
        const rows = await insights(`totals:${level}`, { level, fields: [...CORE_FIELDS, ...extra].join(','), date_preset: 'maximum' }, CORE_FIELDS.join(','));
        const totals = rows.map((r) => totalRow(r, level)).filter((r): r is Raw => r !== null);
        await deps.db.store(lease, { totals: { level, rows: totals } });
        counts.totals += totals.length;
      }
    } else partial = true;

    const status = partial ? 'partial' : 'ok';
    await deps.db.finish(lease, { status, since, until, counts, warnings, error: null, retrySeconds: null, backfilledFrom });
    if (deps.db.afterImport) {
      try { await deps.db.afterImport(); }
      catch (e) { console.error('[meta-insights] rule checks after the import failed', e); }
    }
    return { outcome: status, run_id: claim.run_id, counts };
  } catch (e) {
    const limited = e instanceof MetaApiError && e.isTransient && e.httpStatus < 500;
    const status = limited ? 'rate_limited' : 'error';
    const error = safeError(e);
    await deps.db.finish(lease, { status, since, until, counts, warnings, error, retrySeconds: limited ? (e as MetaApiError).retryAfterSeconds ?? 300 : null,
      backfilledFrom }).catch(() => undefined);
    return { outcome: status, run_id: claim.run_id, counts, error };
  }
}
