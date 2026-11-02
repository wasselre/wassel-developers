/**
 * The company health report (public.app_health, supabase/migrations/20261103200000_company_health.sql)
 * and what this build expects of it (__RELEASE_FACTS__, vite.config.ts). The database answers what
 * it has; the comparison with the build happens here, so a page can say what is missing.
 */
import { supabase } from '@/lib/supabase';

export interface HealthSwitch { key: string; on: boolean | null; value?: string | null; label_en: string; label_ar: string }
export interface HealthLine {
  session_name: string; purpose: string | null; provider: string; label_ar: string | null; label_en: string | null; phone_end: string;
  pairing_enabled: boolean; inbound_enabled: boolean; status: string | null; down_since: string | null; last_good_at: string | null;
}
export interface HealthChannel { channel_key: string; label_en: string; label_ar: string; enabled: boolean; status: string | null; last_ok_at: string | null; error: string | null }
export interface HealthJob {
  name: string; schedule: string; active: boolean; last_started_at: string | null; last_finished_at: string | null;
  last_status: string | null; last_message: string | null; runs_24h: number; failures_24h: number;
}
export interface HealthBlocked { key: string; subject: string | null; since: string | null; label_en: string; label_ar: string }
export interface AppliedMigration { file: string; sha256: string; applied_at: string }
export interface HealthRelease { id: string; sha: string | null; result: string; started_at: string; finished_at: string | null; files: string[]; schema_digest: string | null }
export interface HealthReport {
  generated_at: string;
  migrations: { recorded: number | null; last_applied_at: string | null; files: AppliedMigration[] };
  last_release: HealthRelease | null;
  switches: HealthSwitch[];
  lines: HealthLine[];
  channels: HealthChannel[];
  /** Null when the company has no scheduler. */
  jobs: HealthJob[] | null;
  blocked: HealthBlocked[];
}

export type ReleaseFacts = typeof __RELEASE_FACTS__;
export const buildFacts = (): ReleaseFacts => (typeof __RELEASE_FACTS__ === 'undefined' ? { migrations: [], accepted: [], switches: {} } : __RELEASE_FACTS__);

export interface MigrationComparison {
  expected: number;
  /** Null when the database keeps no record: unknown, not zero. */
  recorded: number | null;
  matching: number;
  /** Files this build has that the database has not applied. */
  missing: string[];
  /** Files the database applied that this build does not have. */
  unknown: string[];
  /** Files applied in another form than this build's; reviewed ones carry that. */
  changed: Array<{ file: string; reviewed: boolean }>;
}

/** The database's record against the build's files, by name and hash (lib/chain.mjs on the release side). */
export function compareMigrations(report: HealthReport, facts: ReleaseFacts, projectRef: string): MigrationComparison {
  const expected = new Map(facts.migrations);
  const reviewed = new Set(facts.accepted.filter(([ref]) => ref === projectRef).map(([, file, applied]) => `${file} ${applied}`));
  const applied = report.migrations.files;
  const recorded = new Set(applied.map((m) => m.file));
  const changed: MigrationComparison['changed'] = [];
  let matching = 0;
  for (const m of applied) {
    const prefix = expected.get(m.file);
    if (prefix === undefined) continue;
    if (m.sha256.startsWith(prefix)) matching += 1;
    else changed.push({ file: m.file, reviewed: reviewed.has(`${m.file} ${m.sha256.slice(0, 16)}`) });
  }
  return {
    expected: expected.size,
    recorded: report.migrations.recorded,
    matching,
    missing: [...expected.keys()].filter((file) => !recorded.has(file)),
    unknown: applied.map((m) => m.file).filter((file) => !expected.has(file)),
    changed,
  };
}

/** The code's switches grouped by their config file: "whatsapp.sendingEnabled" goes under "whatsapp". */
export function switchesByFile(switches: Record<string, boolean>): Array<[file: string, entries: Array<[key: string, on: boolean]>]> {
  const groups = new Map<string, Array<[string, boolean]>>();
  for (const [path, on] of Object.entries(switches).sort(([a], [b]) => a.localeCompare(b))) {
    const dot = path.indexOf('.');
    const file = dot === -1 ? path : path.slice(0, dot);
    groups.set(file, [...(groups.get(file) ?? []), [dot === -1 ? '' : path.slice(dot + 1), on]]);
  }
  return [...groups];
}

let preview: (() => Promise<HealthReport>) | null = null;
/** The dev preview's seam (src/dev/healthPreview.tsx). */
export function installHealthPreview(load: () => Promise<HealthReport>): void {
  if (import.meta.env.DEV) preview = load;
}

export async function loadHealth(): Promise<HealthReport> {
  if (preview) return preview();
  if (!supabase) throw new Error('This screen needs the company database, and the app is offline.');
  const { data, error } = await supabase.rpc('app_health');
  if (error) throw new Error(error.message);
  return data as HealthReport;
}

export interface ServedVersion { sha: string; deployedAt: string | null }
let previewVersion: (() => Promise<ServedVersion>) | null = null;
export function installVersionPreview(load: () => Promise<ServedVersion>): void {
  if (import.meta.env.DEV) previewVersion = load;
}

/** The version the server serves now (api/version.ts). */
export async function loadServedVersion(): Promise<ServedVersion> {
  if (previewVersion) return previewVersion();
  const response = await fetch('/api/version', { cache: 'no-store' });
  if (!response.ok) throw new Error(`/api/version answered ${response.status}`);
  return (await response.json()) as ServedVersion;
}
