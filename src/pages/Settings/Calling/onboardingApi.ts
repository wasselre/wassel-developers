import { supabase } from '@/lib/supabase';
import { serviceOn } from '@/lib/services';
import { telephonyOnboardingEnabled } from '@/lib/isolation/telephony';
import type { HatifNumberOption, HatifPlanOption, OnboardingState } from './onboarding';

/** The onboarding shares the calling entry point (api/telephony/connection.ts) and has its own switch. */
export const CALLING_PATH = '/api/telephony/connection';
const ONBOARDING_URL = `${CALLING_PATH}?flow=onboarding`;

export class OnboardingApiError extends Error {
  constructor(public code: string, public status: number, public state: OnboardingState | null, public field: string | null = null) { super(code); }
}

export interface OnboardingResponse { state?: OnboardingState; plans?: HatifPlanOption[]; numbers?: HatifNumberOption[]; expired?: boolean }

/** The local preview answers through the fake Hatif partner; production always calls the endpoint. */
export interface OnboardingPreviewBackend { request(action: string, payload: Record<string, unknown>): Promise<OnboardingResponse> }
let previewBackend: OnboardingPreviewBackend | null = null;

/** Whether this deployment offers automatic Hatif onboarding (config/telephony.json partnerOnboarding). */
export function onboardingOn(): boolean {
  if (import.meta.env.DEV && previewBackend) return serviceOn(CALLING_PATH);
  return serviceOn(CALLING_PATH) && telephonyOnboardingEnabled();
}
export function setOnboardingPreviewBackend(next: OnboardingPreviewBackend | null): void {
  if (!import.meta.env.DEV) throw new Error('A stand-in backend is for local previews only.');
  previewBackend = next;
}

export async function onboardingRequest(action: string, payload: Record<string, unknown> = {}): Promise<OnboardingResponse> {
  if (import.meta.env.DEV && previewBackend) return previewBackend.request(action, payload);
  const { data } = await supabase?.auth.getSession() ?? { data: { session: null } };
  const token = data.session?.access_token;
  let response: Response;
  try {
    response = await fetch(ONBOARDING_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action, ...payload }),
    });
  } catch { throw new OnboardingApiError('request_failed', 0, null); }
  const body = await response.json().catch(() => null) as (OnboardingResponse & { code?: string; field?: string }) | null;
  if (!response.ok || !body) throw new OnboardingApiError(body?.code ?? 'request_failed', response.status, body?.state ?? null, body?.field ?? null);
  return body;
}
