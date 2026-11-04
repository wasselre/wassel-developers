import type { CampaignLine, CostReport, SpendStatus, UnlinkedMetaLine } from '@/lib/campaignResults/client';

/** A selected project sees only its app campaigns; unlinked Meta rows have no known project. */
export function costReportLines(report: CostReport, campaignIds?: readonly string[]): { campaigns: CampaignLine[]; unlinkedMeta: UnlinkedMetaLine[] } {
  if (!campaignIds) return { campaigns: report.campaigns, unlinkedMeta: report.unlinked_meta };
  const ids = new Set(campaignIds);
  return { campaigns: report.campaigns.filter((c) => ids.has(c.campaign_id)), unlinkedMeta: [] };
}


export interface ProjectResult {
  project_id: string | null;
  /** project: an app campaign's project; no_project: app campaigns without one; unlinked: Meta campaigns no app campaign holds. */
  kind: 'project' | 'no_project' | 'unlinked';
  campaigns: number;
  /** null: not reported for these lines (a Meta campaign with no app campaign reports signed reservations only). */
  arrivals: number | null; visits: number | null; signed: number; cancelled: number | null; sold: number | null;
  /** Known: the total. Partial: what is known (at least this much). Unknown: null. */
  spend: number | null;
  spend_status: SpendStatus;
  /** Only with every campaign's spend known and at least one signed reservation; one campaign's is the report's own. */
  cost_per_signed: number | null;
}

/**
 * The cost report's campaign lines added up per project (an app campaign's project).
 * Counts are summed, and a total spend is claimed only when every line's spend is known. A project
 * with a single campaign keeps the report's own cost per signed reservation. Meta campaigns no app
 * campaign holds get their own row, whose unreported counts stay unknown, never zero.
 */
export function resultsByProject(report: CostReport, projectOf: (campaignId: string) => string | null | undefined): ProjectResult[] {
  const groups = new Map<string, { lines: { spend: number | null; status: SpendStatus; cost: number | null }[]; row: ProjectResult }>();
  const group = (key: string, project: string | null, kind: ProjectResult['kind']) => {
    let g = groups.get(key);
    if (!g) {
      const counts = kind === 'unlinked' ? null : 0;
      g = { lines: [], row: { project_id: project, kind, campaigns: 0, arrivals: counts, visits: counts, signed: 0, cancelled: counts, sold: counts, spend: null, spend_status: 'unknown', cost_per_signed: null } };
      groups.set(key, g);
    }
    return g;
  };
  const amount = (v: number | string | null) => (v === null || v === '' ? null : Number(v));
  const add = (a: number | null, b: number) => (a === null ? null : a + b);
  for (const line of report.campaigns) {
    const project = projectOf(line.campaign_id) ?? null;
    const g = group(project ?? 'no_project', project, project ? 'project' : 'no_project');
    g.row.campaigns += 1;
    g.row.arrivals = add(g.row.arrivals, line.arrivals); g.row.visits = add(g.row.visits, line.visits); g.row.signed += line.signed;
    g.row.cancelled = add(g.row.cancelled, line.cancelled_after_signing); g.row.sold = add(g.row.sold, line.sold);
    g.lines.push({ spend: amount(line.spend), status: line.spend_status, cost: amount(line.cost_per_signed) });
  }
  for (const line of report.unlinked_meta) {
    const g = group('unlinked', null, 'unlinked');
    g.row.campaigns += 1; g.row.signed += line.signed;
    g.lines.push({ spend: line.spend_status === 'partial' ? amount(line.spend_known_part) : amount(line.spend), status: line.spend_status, cost: null });
  }
  const order = { project: 0, no_project: 1, unlinked: 2 };
  return [...groups.values()].map(({ lines, row }) => {
    const known = lines.filter((l) => l.status !== 'unknown' && l.spend !== null);
    const sum = known.reduce((t, l) => t + (l.spend ?? 0), 0);
    const status: SpendStatus = lines.length > 0 && lines.every((l) => l.status === 'known' && l.spend !== null) ? 'known' : known.length > 0 ? 'partial' : 'unknown';
    const single = lines.length === 1 && row.kind !== 'unlinked' ? lines[0]! : null;
    return {
      ...row,
      spend: status === 'unknown' ? null : Math.round(sum * 100) / 100,
      spend_status: status,
      // The report gives no cost for Meta campaigns outside the app; none is made up here.
      cost_per_signed: row.kind === 'unlinked' ? null : single ? (status === 'known' && row.signed > 0 ? single.cost : null)
        : status === 'known' && row.signed > 0 ? Math.round((sum / row.signed) * 100) / 100 : null,
    };
  }).sort((a, b) => order[a.kind] - order[b.kind] || b.signed - a.signed);
}
