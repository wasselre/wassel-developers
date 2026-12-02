import { readFileSync } from 'node:fs';
import { projectOriginFor } from '../lib/isolationPolicy.js';

export function validateFileAiEnvironment(env: NodeJS.ProcessEnv, profile: Record<string, any>, isolation: Record<string, any>) {
  const ref = env.APP_PROJECT_REF?.trim();
  if (isolation.application !== 'wassel-developers' || !ref || !/^[a-z0-9]{20}$/.test(ref)
      || profile.application !== isolation.application
      || profile.activation.enabled !== true || profile.activation.scope !== 'file-enrichment-only') {
    throw new Error('File AI capability is not approved for this application');
  }
  const origin = projectOriginFor(env, ref);
  if (env.SUPABASE_URL !== origin) throw new Error('File AI database URL must match the independent project exactly');
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'FAL_KEY']) {
    if (!env[key]?.trim()) throw new Error(`File AI requires ${key}`);
  }
  if (!(env.APP_ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_API_KEY?.trim())) throw new Error('File AI requires APP_ANTHROPIC_API_KEY or legacy ANTHROPIC_API_KEY');
  const claims = JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY!.split('.')[1] ?? '', 'base64url').toString());
  if (claims.ref !== ref || claims.role !== 'service_role') throw new Error('Wrong file AI database credential');
  if (env.FAL_BASE_URL && env.FAL_BASE_URL !== 'https://queue.fal.run') throw new Error('File AI fal endpoint is not approved');
  if (env.FAL_TRANSCRIBE_MODEL_ID && env.FAL_TRANSCRIBE_MODEL_ID !== 'fal-ai/wizper') throw new Error('File AI transcription model is not approved');
  return { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY!,
    WORKER_ID: env.FLY_MACHINE_ID ?? `file-ai-${process.pid}` };
}

export function loadFileAiEnvironment() {
  const root = new URL('../../../', import.meta.url);
  return validateFileAiEnvironment(process.env,
    JSON.parse(readFileSync(new URL('config/file-ai.json', root), 'utf8')),
    JSON.parse(readFileSync(new URL('config/isolation.json', root), 'utf8')));
}

/** File AI's destinations: this project, the AI provider and fal's queue. The combined AI worker reuses it. */
export function fileAiAllows(url: URL, projectOrigin: string): boolean {
  return [projectOrigin, 'https://api.anthropic.com', 'https://queue.fal.run'].includes(url.origin) && !url.username && !url.password;
}

export function fileAiFetch(base: typeof fetch, projectOrigin = projectOriginFor(process.env, process.env.APP_PROJECT_REF?.trim())): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!fileAiAllows(url, projectOrigin)) throw new Error('File AI network destination is not approved');
    return base(input, { ...init, redirect: 'error' });
  };
}
