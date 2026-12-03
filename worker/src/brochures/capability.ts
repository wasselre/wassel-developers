import { projectOriginFor } from '../lib/isolationPolicy.js';
/**
 * The brochure designer's capability (plan AI-24, config/studio-brochures.json): it runs only when its own
 * switch is on, against this deployment's own project, with the AI provider as its one destination. The
 * renderer loads only data: URIs, so Chromium needs no network.
 */
interface BrochuresProfile { application: string; activation: { enabled: boolean; scope: string }; credentials: { providerKey: string } }

export function validateBrochuresEnvironment(env: NodeJS.ProcessEnv, profile: BrochuresProfile, isolation: { application: string }) {
  const ref = env.APP_PROJECT_REF?.trim();
  if (isolation.application !== 'wassel-developers' || !ref || !/^[a-z0-9]{20}$/.test(ref)
      || profile.application !== isolation.application
      || profile.activation.enabled !== true || profile.activation.scope !== 'brochures-only') {
    throw new Error('The brochure designer capability is not approved for this application');
  }
  const origin = projectOriginFor(env, ref);
  if (env.SUPABASE_URL !== origin) throw new Error('The brochure designer database URL must match this deployment\'s project exactly');
  if (!env.SUPABASE_SERVICE_ROLE_KEY?.trim()) throw new Error('The brochure designer requires SUPABASE_SERVICE_ROLE_KEY');
  if (!(env.APP_ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_API_KEY?.trim())) throw new Error(`The brochure designer requires APP_ANTHROPIC_API_KEY or legacy ${profile.credentials.providerKey}`);
  let claims: { ref?: string; role?: string } = {};
  try { claims = JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY!.split('.')[1] ?? '', 'base64url').toString()); } catch { /* refused below */ }
  if (claims.ref !== ref || claims.role !== 'service_role') throw new Error('Wrong brochure designer database credential');
  return { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY! };
}

/** This project and the AI provider, and nothing else. */
export function brochuresAllows(url: URL, projectOrigin: string): boolean {
  return [projectOrigin, 'https://api.anthropic.com'].includes(url.origin) && !url.username && !url.password;
}
