import { studioWriter } from '../../../config/runtimeBindings.js';

/**
 * The Studio's endpoint is reviewed and always routed: reading state and saving
 * profiles work with the writer off. What it refuses while the capability or the
 * company's own switch is off is queuing AI work (api/_lib/studio/actions.ts).
 */
export function studioWriterPathEnabled(path: string): boolean {
  return studioWriter.apiPaths.includes(path);
}
