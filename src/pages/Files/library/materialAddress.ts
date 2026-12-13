/**
 * The address of Marketing material (/m/library): the library's own address, read for a page that only ever shows
 * marketing files and follows the workspace's project picker.
 *
 * Two things hold whatever the address says, so they are added to the search here and never read as a choice:
 *   - `marketing`: the page is about marketing files, with and without any other filter;
 *   - the project: the picker in MarketingShell writes `?project=<id of an all_projects record>`. The search already
 *     narrows to one record (`record_id`, with `model_id` when the model is known), so nothing changes on the server.
 *
 * Pure functions: the page keeps the state, and the tests read these without drawing anything.
 */
import { ASPECT_FAMILIES } from '@/lib/files/library';
import { decodeLibraryUrl, encodeLibraryUrl, type LibraryUrlState } from '@/lib/files/libraryUrl';
import type { LibraryFilters, LibraryGrouping } from '@/types';

/** The library view this page is; its name also picks the words of the empty state. */
export const MATERIAL_VIEW = 'marketing';

/** How the page opens. It goes unsaid in the address, so «No grouping» is written there as a choice. */
export const MATERIAL_GROUPING: LibraryGrouping = 'document_type';

/** The library's address has no word for the orientation, so on its other pages that filter is lost on the way. */
const ORIENTATION = 'aspect';

export interface MaterialAddress extends LibraryUrlState {
  /** The picked project's record id, or '' for every project. */
  project: string;
}

/** What the person chose on the page. `filters` holds neither of the two fixed parts above. */
export function readMaterialAddress(search: string, currentUserId: string | null): MaterialAddress {
  const params = new URLSearchParams(search);
  const { filters: read, ...state } = decodeLibraryUrl(search, currentUserId);
  const filters: LibraryFilters = { ...read };
  const project = params.get('project')?.trim() ?? '';
  delete filters.marketing;
  const aspects = ASPECT_FAMILIES.filter((family) => params.get(ORIENTATION)?.split(',').includes(family));
  if (aspects.length) filters.aspect_family = aspects;
  if (project) {
    // The search narrows to one record, and the picker on the screen names the project.
    delete filters.record_id;
    delete filters.model_id;
  }
  // The library's own reading answers 'none' when nothing, or nothing it knows, is written.
  const grouping = state.grouping === 'none' && params.get('group') !== 'none' ? MATERIAL_GROUPING : state.grouping;
  return { ...state, filters, grouping, view: MATERIAL_VIEW, project };
}

/** The address of a state. The page's own view goes unsaid: the page is the view. */
export function writeMaterialAddress({ project, ...state }: MaterialAddress): string {
  const params = new URLSearchParams(encodeLibraryUrl({ ...state, view: null }));
  if (state.filters.aspect_family?.length) params.set(ORIENTATION, state.filters.aspect_family.join(','));
  // Picking another record in the filters replaces the project, so the picker never names a project the list ignores.
  if (project && !state.filters.record_id) params.set('project', project);
  if (state.grouping === MATERIAL_GROUPING) params.delete('group'); else params.set('group', state.grouping);
  const search = params.toString();
  return search ? `?${search}` : '';
}

/** What is asked of the server: the person's filters, with the two fixed parts put back. */
export function materialSearchFilters(
  { filters, project }: Pick<MaterialAddress, 'filters' | 'project'>, projectModelId: string | null,
): LibraryFilters {
  return {
    ...filters,
    marketing: true,
    ...(project ? { record_id: project, ...(projectModelId ? { model_id: projectModelId } : {}) } : {}),
  };
}
