import type { AppRecord } from '@/types';
import { FINDER_GROUP_KEYS, type FinderMatch, type FinderResponse } from './projectFinder';

/** Restore client choices as the deferred unit inventory arrives. A manual
 * choice in this task wins over subsequent store refreshes or option saves. */
export function savedBookingSelection(options: AppRecord[], units: AppRecord[], projects: AppRecord[], manuallySelected = false): { projectId: string; unitIds: string[] } | null {
  if (manuallySelected) return null;
  const visible = new Set(projects.map(p => p.id));
  const parent = (option: AppRecord) => link(units.find(u => u.id === option.data.source_id)?.data.project_id);
  const latest = [...options].filter(o => !['eliminated', 'not_interested', 'closed'].includes(String(o.data.status)))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const unit = latest.find(o => o.data.source_type === 'unit' && visible.has(parent(o) ?? ''));
  const projectId = unit ? parent(unit) : link(latest.find(o => o.data.source_type === 'project' && visible.has(String(o.data.source_id)))?.data.source_id);
  if (!projectId) return null;
  return { projectId, unitIds: [...new Set(latest.filter(o => o.data.source_type === 'unit' && parent(o) === projectId).map(o => String(o.data.source_id)))].sort() };
}

const link = (value: unknown): string | null => {
  const id = Array.isArray(value) ? value[0] : value;
  return typeof id === 'string' && id ? id : null;
};

/** The task speaks master project IDs; the appointment schema chooses the
 * stored lookup identity. Never store a master ID in a portfolio lookup. */
export function bookingProjectLookupValue(masterId: string | null | undefined, storesPortfolio: boolean, portfolio: AppRecord[]): string | null {
  if (!masterId) return null;
  if (!storesPortfolio) return masterId;
  return portfolio.find(row => link(row.data.project) === masterId)?.id ?? null;
}

/** Resolve portfolio cards to the master project used by units, deduplicate,
 * and intersect with the caller's permission-scoped project list. */
export function bookingProjectMatches(response: FinderResponse | null, projects: AppRecord[], portfolio: AppRecord[]): Array<{ project: AppRecord; match: FinderMatch }> {
  if (!response) return [];
  const visible = new Map(projects.map(project => [project.id, project]));
  const masters = new Map(portfolio.map(project => [project.id, link(project.data.project)]));
  const found = new Map<string, { project: AppRecord; match: FinderMatch }>();
  for (const group of FINDER_GROUP_KEYS) {
    for (const match of response.groups[group] ?? []) {
      if (match.source === 'market_listings') continue;
      const master = match.source === 'our_projects' ? masters.get(match.project_id) : match.project_id;
      const project = master ? visible.get(master) : undefined;
      if (!project) continue;
      if (!found.has(project.id) || found.get(project.id)!.match.score < match.score) found.set(project.id, { project, match });
    }
  }
  return [...found.values()].sort((a, b) => b.match.score - a.match.score || a.project.id.localeCompare(b.project.id));
}
