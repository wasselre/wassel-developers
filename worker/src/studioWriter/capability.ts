import { readFileSync } from 'node:fs';
import { projectOriginFor } from '../lib/isolationPolicy.js';

interface WriterProfile {
  application: string;
  activation: { enabled: boolean; scope: string };
  credentials: { providerKey: string };
  egress: string[];
}

/** The writer runs only when its own capability is switched on, against this deployment's own project. */
export function validateWriterEnvironment(env: NodeJS.ProcessEnv, profile: WriterProfile, isolation: { application: string }) {
  const ref = env.APP_PROJECT_REF?.trim();
  if (isolation.application !== 'wassel-developers' || !ref || !/^[a-z0-9]{20}$/.test(ref)
      || profile.application !== isolation.application
      || profile.activation.enabled !== true || profile.activation.scope !== 'writer-only') {
    throw new Error('The writer capability is not approved for this application');
  }
  const origin = projectOriginFor(env, ref);
  if (env.SUPABASE_URL !== origin) throw new Error('The writer database URL must match this deployment\'s project exactly');
  if (!env.SUPABASE_SERVICE_ROLE_KEY?.trim()) throw new Error('The writer requires SUPABASE_SERVICE_ROLE_KEY');
  if (!(env.APP_ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_API_KEY?.trim())) throw new Error(`The writer requires APP_ANTHROPIC_API_KEY or legacy ${profile.credentials.providerKey}`);
  const claims = JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY!.split('.')[1] ?? '', 'base64url').toString()) as { ref?: string; role?: string };
  if (claims.ref !== ref || claims.role !== 'service_role') throw new Error('Wrong writer database credential');
  return { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY!,
    WORKER_ID: env.FLY_MACHINE_ID ?? `studio-writer-${process.pid}` };
}

export function loadWriterEnvironment() {
  const root = new URL('../../../', import.meta.url);
  return validateWriterEnvironment(process.env,
    JSON.parse(readFileSync(new URL('config/studio-writer.json', root), 'utf8')) as WriterProfile,
    JSON.parse(readFileSync(new URL('config/isolation.json', root), 'utf8')) as { application: string });
}

/** This project and the AI provider, and nothing else. */
export function writerAllows(url: URL, projectOrigin: string): boolean {
  return [projectOrigin, 'https://api.anthropic.com'].includes(url.origin) && !url.username && !url.password;
}

export function writerFetch(base: typeof fetch, projectOrigin = projectOriginFor(process.env, process.env.APP_PROJECT_REF?.trim())): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!writerAllows(url, projectOrigin)) throw new Error('The writer\'s network destination is not approved');
    return base(input, { ...init, redirect: 'error' });
  };
}
