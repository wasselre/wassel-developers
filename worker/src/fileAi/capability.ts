import { readFileSync } from 'node:fs';

export function validateFileAiEnvironment(env: NodeJS.ProcessEnv, profile: Record<string, any>, isolation: Record<string, any>) {
  if (isolation.application !== 'wassel-developers' || isolation.supabaseProjectRef !== 'bcarvwvdwybriatohjoz'
      || profile.application !== isolation.application || profile.supabaseProjectRef !== isolation.supabaseProjectRef
      || profile.activation.enabled !== true || profile.activation.scope !== 'file-enrichment-only') {
    throw new Error('File AI capability is not approved for this application');
  }
  const origin = `https://${isolation.supabaseProjectRef}.supabase.co`;
  if (env.SUPABASE_URL !== origin) throw new Error('File AI database URL must match the independent project exactly');
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'ANTHROPIC_API_KEY', 'FAL_KEY']) {
    if (!env[key]?.trim()) throw new Error(`File AI requires ${key}`);
  }
  const claims = JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY!.split('.')[1] ?? '', 'base64url').toString());
  if (claims.ref !== isolation.supabaseProjectRef || claims.role !== 'service_role') throw new Error('Wrong file AI database credential');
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

export function fileAiFetch(base: typeof fetch): typeof fetch {
  const allowed = new Set(['https://bcarvwvdwybriatohjoz.supabase.co', 'https://api.anthropic.com', 'https://queue.fal.run']);
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!allowed.has(url.origin) || url.username || url.password) throw new Error('File AI network destination is not approved');
    return base(input, { ...init, redirect: 'error' });
  };
}
