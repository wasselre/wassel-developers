/**
 * The name of a client's option. A saved unit option keeps the name it had on the day it was saved ("Project — U-0200");
 * the screen works today's one name out from the unit itself, and no record is changed (Sales review, point 20).
 * The saved name is used only when the unit is not loaded for this person or no longer exists.
 */
import type { AppRecord } from '@/types';
import { rowById } from '@/lib/records/largeCollections';
import { asString, modelByName, type ProjectStoreSlices } from '@/lib/projects/projectView';
import { UNIT_NAME_LATER, unitNames, unitRecordTitle, unitsAreLanding, unitSearchText } from '@/lib/projects/unitTitle';

const unitsOf = (store: ProjectStoreSlices) => { const model = modelByName(store.models, 'units'); return model ? store.records[model.id] : undefined; };

/** "Project — Unit 105 · Building A". */
export function unitWithProject(store: ProjectStoreSlices, unit: AppRecord, isAr: boolean): string {
  const projects = modelByName(store.models, 'all_projects'), link = unit.data.project_id;
  const project = projects && rowById(store.records[projects.id], Array.isArray(link) ? link[0] : link);
  return [project && asString(project.data.project_name), unitRecordTitle(unitsOf(store), unit, isAr)].filter(Boolean).join(' — ');
}

const unitOf = (store: ProjectStoreSlices, option: AppRecord) =>
  option.data.source_type === 'unit' ? rowById(unitsOf(store), option.data.source_id) : undefined;

export function optionName(store: ProjectStoreSlices, option: AppRecord, isAr: boolean): string | null {
  // Not the old saved name first and today's a moment later.
  if (option.data.source_type === 'unit' && unitsAreLanding()) return UNIT_NAME_LATER;
  const unit = unitOf(store, option);
  return unit ? unitWithProject(store, unit, isAr) : asString(option.data.source_name);
}

/** What a search may match: the name shown, the saved one, and the unit's three numbers. */
export function optionSearchText(store: ProjectStoreSlices, option: AppRecord, isAr: boolean): string {
  const unit = unitOf(store, option);
  return [optionName(store, option, isAr), asString(option.data.source_name), unit && unitSearchText(unitNames(unit.data))].filter(Boolean).join(' ');
}
