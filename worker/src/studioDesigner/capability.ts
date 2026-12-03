import { readFileSync } from 'node:fs';
import { projectOriginFor } from '../lib/isolationPolicy.js';

interface DesignerProfile {
  application: string;
  activation: { enabled: boolean; scope: string };
  credentials: { providerKey: string; pictureEditKey: string };
  egress: string[];
}

/** The designer runs only when its own capability is switched on, against this deployment's own project. */
export function validateDesignerEnvironment(env: NodeJS.ProcessEnv, profile: DesignerProfile, isolation: { application: string }) {
  const ref = env.APP_PROJECT_REF?.trim();
  if (isolation.application !== 'wassel-developers' || !ref || !/^[a-z0-9]{20}$/.test(ref)
      || profile.application !== isolation.application
      || profile.activation.enabled !== true || profile.activation.scope !== 'designer-only') {
    throw new Error('The designer capability is not approved for this application');
  }
  const origin = projectOriginFor(env, ref);
  if (env.SUPABASE_URL !== origin) throw new Error('The designer database URL must match this deployment\'s project exactly');
  if (!env.SUPABASE_SERVICE_ROLE_KEY?.trim()) throw new Error('The designer requires SUPABASE_SERVICE_ROLE_KEY');
  if (!(env.APP_ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_API_KEY?.trim())) throw new Error(`The designer requires APP_ANTHROPIC_API_KEY or legacy ${profile.credentials.providerKey}`);
  const claims = JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY!.split('.')[1] ?? '', 'base64url').toString()) as { ref?: string; role?: string };
  if (claims.ref !== ref || claims.role !== 'service_role') throw new Error('Wrong designer database credential');
  return { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY!,
    WORKER_ID: env.FLY_MACHINE_ID ?? `studio-designer-${process.pid}` };
}

export function loadDesignerEnvironment() {
  const root = new URL('../../../', import.meta.url);
  return validateDesignerEnvironment(process.env,
    JSON.parse(readFileSync(new URL('config/studio-designer.json', root), 'utf8')) as DesignerProfile,
    JSON.parse(readFileSync(new URL('config/isolation.json', root), 'utf8')) as { application: string });
}

/** fal's picture host: results come back on its own subdomains. */
const FAL_MEDIA = /^https:\/\/(?:[a-z0-9-]+\.)?fal\.media$/;

/**
 * This project, the AI provider and fal's picture edit, and nothing else. Data URIs the
 * renderer loads never reach this: the browser draws without the network.
 */
export function designerAllows(url: URL, projectOrigin: string): boolean {
  return ([projectOrigin, 'https://api.anthropic.com', 'https://queue.fal.run'].includes(url.origin) || FAL_MEDIA.test(url.origin)) && !url.username && !url.password;
}

export function designerFetch(base: typeof fetch, projectOrigin = projectOriginFor(process.env, process.env.APP_PROJECT_REF?.trim())): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!designerAllows(url, projectOrigin)) throw new Error('The designer\'s network destination is not approved');
    return base(input, { ...init, redirect: 'error' });
  };
}
