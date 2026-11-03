import { builders } from '../../../config/runtimeBindings.js';

type Switches = Pick<typeof builders, 'modelBuilderEnabled' | 'workflowBuilderEnabled'>;

const MODEL_PAGES = ['builder', 'settings_menu'];
const WORKFLOW_PAGES = ['workflows', 'workflow_runs'];
const MODEL_KEYS = ['models.manage', 'custom_models.view', 'custom_models.edit', 'custom_models.delete'];
const WORKFLOW_KEYS = ['workflows.view', 'workflows.manage'];

function closed(item: string, config: Switches, models: string[], workflows: string[]): boolean {
  return (!config.modelBuilderEnabled && models.includes(item)) || (!config.workflowBuilderEnabled && workflows.includes(item));
}

/** A page of a closed builder stays shut for everyone, system owners included. */
export function builderPageClosed(pageId: string, config: Switches = builders): boolean {
  return closed(pageId, config, MODEL_PAGES, WORKFLOW_PAGES);
}

/** A permission of a closed builder opens nothing, so Roles does not offer it. A role that holds one keeps it. */
export function builderKeyClosed(key: string, config: Switches = builders): boolean {
  return closed(key, config, MODEL_KEYS, WORKFLOW_KEYS);
}
