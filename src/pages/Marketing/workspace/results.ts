import type { CostReport, SpendStatus } from '@/lib/campaignResults/client';

export interface ProjectResult {
  project_id: string | null;
  campaigns: number;
  arrivals: number; visits: number; signed: number; cancelled: number; sold: number;
  /** Known: the total. Partial: what is known (at least this much). Unknown: null. */
  spend: number | null;
  spend_status: SpendStatus;
  /** Only with every campaign's spend known and at least one signed reservation. */
  cost_per_signed: number | null;
}

/**
 * The cost report's campaign lines added up per project (an app campaign's project).
 * Nothing is recomputed: counts are summed, and a total spend is claimed only when every
 * line's spend is known. Meta campaigns no app campaign holds have no project (null).
 */
export function resultsByProject(report: CostReport, projectOf: (campaignId: string) => string | null | undefined): ProjectResult[] {
  const groups = new Map<string | null, { lines: { spend: number | null; status: SpendStatus }[]; row: ProjectResult }>();
  const group = (project: string | null) => {
    let g = groups.get(project);
    if (!g) {
      g = { lines: [], row: { project_id: project, campaigns: 0, arrivals: 0, visits: 0, signed: 0, cancelled: 0, sold: 0, spend: null, spend_status: 'unknown', cost_per_signed: null } };
      groups.set(project, g);
    }
    return g;
  };
  const amount = (v: number | string | null) => (v === null || v === '' ? null : Number(v));
  for (const line of report.campaigns) {
    const g = group(projectOf(line.campaign_id) ?? null);
    g.row.campaigns += 1;
    g.row.arrivals += line.arrivals; g.row.visits += line.visits; g.row.signed += line.signed;
    g.row.cancelled += line.cancelled_after_signing; g.row.sold += line.sold;
    g.lines.push({ spend: amount(line.spend), status: line.spend_status });
  }
  for (const line of report.unlinked_meta) {
    const g = group(null);
    g.row.campaigns += 1; g.row.signed += line.signed;
    g.lines.push({ spend: line.spend_status === 'partial' ? amount(line.spend_known_part) : amount(line.spend), status: line.spend_status });
  }
  return [...groups.values()].map(({ lines, row }) => {
    const known = lines.filter((l) => l.status !== 'unknown' && l.spend !== null);
    const sum = known.reduce((t, l) => t + (l.spend ?? 0), 0);
    const status: SpendStatus = lines.length > 0 && lines.every((l) => l.status === 'known' && l.spend !== null) ? 'known' : known.length > 0 ? 'partial' : 'unknown';
    return {
      ...row,
      spend: status === 'unknown' ? null : Math.round(sum * 100) / 100,
      spend_status: status,
      cost_per_signed: status === 'known' && row.signed > 0 ? Math.round((sum / row.signed) * 100) / 100 : null,
    };
  }).sort((a, b) => (a.project_id === null ? 1 : b.project_id === null ? -1 : b.signed - a.signed));
}
