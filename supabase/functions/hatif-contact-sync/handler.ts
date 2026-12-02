import { projectOriginFor } from '../_shared/projectOrigin.ts';
import { hatifSecretsEqual } from '../_shared/hatif.ts';

export type CallingSyncDependencies = {
  enabled: boolean;
  secret: string;
  projectUrl: string;
  projectRef: string;
  dataOrigin?: string;
  contacts(): Promise<unknown>;
  recordings(): Promise<unknown>;
};

export function createCallingSyncHandler(deps: CallingSyncDependencies) {
  return async (req: Request): Promise<Response> => {
    const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
    if (req.method !== 'POST') return reply(405, { error: 'POST required' });
    if (!deps.enabled) return reply(503, { error: 'Hatif calling is disabled' });
    if (!deps.projectRef || deps.projectUrl !== projectOriginFor(deps.projectRef, deps.dataOrigin)) return reply(503, { error: 'Project binding mismatch' });
    const authorization = req.headers.get('authorization') ?? '';
    const token = authorization.toLowerCase().startsWith('bearer ') ? authorization.slice(7) : '';
    if (deps.secret.length < 32 || !hatifSecretsEqual(token, deps.secret)) return reply(401, { error: 'Scheduler authentication required' });
    let job: unknown;
    try {
      const text = await req.text();
      if (text.length > 2048) return reply(413, { error: 'Request is too large' });
      job = (JSON.parse(text) as Record<string, unknown>).job;
    } catch { return reply(400, { error: 'Invalid scheduler request' }); }
    if (job !== 'contacts' && job !== 'recordings') return reply(400, { error: 'Unknown calling job' });
    try {
      const result = job === 'contacts' ? await deps.contacts() : await deps.recordings();
      return reply(200, { job, result });
    } catch {
      console.error(JSON.stringify({ event: 'hatif_scheduler_job_failed', job }));
      return reply(500, { error: 'Calling job failed' });
    }
  };
}
