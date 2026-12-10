/**
 * The transcription lane's capability (plan AI-22, config/transcription.json): it runs only when its
 * own switch is on, against this deployment's own project, with the one provider the config names:
 * ElevenLabs Scribe by default (Stage 6), fal's wizper queue as the kept alternative.
 */
import { readFileSync } from 'node:fs';
import { projectOriginFor } from '../lib/isolationPolicy.js';
import { ELEVENLABS_MODELS, ELEVENLABS_ORIGIN } from './elevenlabs.js';

export type TranscriptionProviderName = 'elevenlabs' | 'fal';

export interface ElevenLabsProviderProfile { providerKey: string; model: string; language: string | null; zeroRetention: boolean; egress: string[] }
export interface FalProviderProfile { providerKey: string; model: string; egress: string[] }

export interface TranscriptionProfile {
  application: string;
  activation: { enabled: boolean; scope: string };
  provider: TranscriptionProviderName;
  providers: { elevenlabs: ElevenLabsProviderProfile; fal: FalProviderProfile };
  arabicRetryMinMs: number;
  limits: { audioBytes: number };
}

const FAL_QUEUE = 'https://queue.fal.run';
/** Each provider's one approved key name, model(s) and origin: the config may only choose between them. */
const APPROVED = {
  elevenlabs: { providerKey: 'ELEVENLABS_API_KEY', models: ELEVENLABS_MODELS as readonly string[], origin: ELEVENLABS_ORIGIN },
  fal: { providerKey: 'FAL_KEY', models: ['fal-ai/wizper'] as readonly string[], origin: FAL_QUEUE },
} as const;

/** The chosen provider's settings, refused unless they are the approved ones. */
export function chosenProvider(profile: TranscriptionProfile): { name: TranscriptionProviderName; providerKey: string; model: string; origin: string } {
  const name = profile.provider;
  const approved = (APPROVED as Record<string, (typeof APPROVED)[TranscriptionProviderName] | undefined>)[name];
  const p = profile.providers?.[name];
  if (!approved || !p) throw new Error('The transcription provider is not approved');
  if (p.providerKey !== approved.providerKey) throw new Error('The transcription provider key name is not approved');
  if (!approved.models.includes(p.model)) throw new Error('The transcription model is not approved');
  if (p.egress.length !== 1 || p.egress[0] !== approved.origin) throw new Error('The transcription endpoint is not approved');
  return { name, providerKey: p.providerKey, model: p.model, origin: approved.origin };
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
  const provider = chosenProvider(profile);
  if (!env[provider.providerKey]?.trim()) throw new Error(`Transcription requires ${provider.providerKey}`);
  let claims: { ref?: string; role?: string } = {};
  try { claims = JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY!.split('.')[1] ?? '', 'base64url').toString()); } catch { /* refused below */ }
  if (claims.ref !== ref || claims.role !== 'service_role') throw new Error('Wrong transcription database credential');
  if (provider.name === 'fal') {
    if (env.FAL_BASE_URL && env.FAL_BASE_URL !== FAL_QUEUE) throw new Error('The transcription fal endpoint is not approved');
    if (env.FAL_TRANSCRIBE_MODEL_ID && env.FAL_TRANSCRIBE_MODEL_ID !== provider.model) throw new Error('The transcription model is not approved');
  }
  return { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY! };
}

export function loadTranscriptionProfile(): TranscriptionProfile {
  return JSON.parse(readFileSync(new URL('../../../config/transcription.json', import.meta.url), 'utf8')) as TranscriptionProfile;
}

let shipped: TranscriptionProfile | null = null;
const shippedProfile = () => (shipped ??= loadTranscriptionProfile());

/**
 * This project (storage and the queue) and the chosen provider, and nothing else. Scribe and wizper
 * answer with text only, so no provider file host is ever reached.
 */
export function transcriptionAllows(url: URL, projectOrigin: string, profile: TranscriptionProfile = shippedProfile()): boolean {
  return [projectOrigin, chosenProvider(profile).origin].includes(url.origin) && !url.username && !url.password;
}
