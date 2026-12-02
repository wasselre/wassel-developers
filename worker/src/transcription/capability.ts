/**
 * The transcription lane's capability (plan AI-22, config/transcription.json): it runs only when its
 * own switch is on, against this deployment's own project, with fal's queue as its one provider.
 */
import { readFileSync } from 'node:fs';
import { projectOriginFor } from '../lib/isolationPolicy.js';

export interface TranscriptionProfile {
  application: string;
  activation: { enabled: boolean; scope: string };
  credentials: { providerKey: string };
  model: string;
  arabicRetryMinMs: number;
  limits: { audioBytes: number };
}

export function validateTranscriptionEnvironment(env: NodeJS.ProcessEnv, profile: TranscriptionProfile, isolation: { application: string }) {
  const ref = env.APP_PROJECT_REF?.trim();
  if (isolation.application !== 'wassel-developers' || !ref || !/^[a-z0-9]{20}$/.test(ref)
      || profile.application !== isolation.application
      || profile.activation.enabled !== true || profile.activation.scope !== 'transcription-only') {
    throw new Error('The transcription capability is not approved for this application');
  }
  const origin = projectOriginFor(env, ref);
  if (env.SUPABASE_URL !== origin) throw new Error('The transcription database URL must match this deployment\'s project exactly');
  if (!env.SUPABASE_SERVICE_ROLE_KEY?.trim()) throw new Error('Transcription requires SUPABASE_SERVICE_ROLE_KEY');
  if (!env[profile.credentials.providerKey]?.trim()) throw new Error(`Transcription requires ${profile.credentials.providerKey}`);
  let claims: { ref?: string; role?: string } = {};
  try { claims = JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY!.split('.')[1] ?? '', 'base64url').toString()); } catch { /* refused below */ }
  if (claims.ref !== ref || claims.role !== 'service_role') throw new Error('Wrong transcription database credential');
  if (env.FAL_BASE_URL && env.FAL_BASE_URL !== 'https://queue.fal.run') throw new Error('The transcription fal endpoint is not approved');
  if (profile.model !== 'fal-ai/wizper' || (env.FAL_TRANSCRIBE_MODEL_ID && env.FAL_TRANSCRIBE_MODEL_ID !== profile.model)) {
    throw new Error('The transcription model is not approved');
  }
  return { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY! };
}

export function loadTranscriptionProfile(): TranscriptionProfile {
  return JSON.parse(readFileSync(new URL('../../../config/transcription.json', import.meta.url), 'utf8')) as TranscriptionProfile;
}

/** This project (storage and the queue) and fal's queue, and nothing else. wizper answers with text only. */
export function transcriptionAllows(url: URL, projectOrigin: string): boolean {
  return [projectOrigin, 'https://queue.fal.run'].includes(url.origin) && !url.username && !url.password;
}
