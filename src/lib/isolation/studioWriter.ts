import { studioWriter } from '../../../config/runtimeBindings.js';

/** The database timer's route for the writer on Vercel (AI-12). */
export const STUDIO_WRITER_TICK_PATH = '/api/studio-writer-tick';

/**
 * The Studio's endpoint is reviewed and always routed: reading state and saving
 * profiles work with the writer off. What it refuses while the capability or the
 * company's own switch is off is queuing AI work (api/_lib/studio/actions.ts).
 * The writer's tick is served only while the writer capability is switched on.
 */
export function studioWriterPathEnabled(path: string): boolean {
  return studioWriter.apiPaths.includes(path) || (path === STUDIO_WRITER_TICK_PATH && studioWriter.activation.enabled === true);
}

/** The writer's model calls from Vercel: one POST to the Messages API, and only while the writer is on. */
export function permitsStudioWriterModel(url: URL, method: string, profile: { activation: { enabled: boolean }; egress: string[] } = studioWriter): boolean {
  return profile.activation.enabled === true && method === 'POST' && profile.egress.includes(url.origin)
    && url.origin === 'https://api.anthropic.com' && url.pathname === '/v1/messages' && !url.username && !url.password;
}
