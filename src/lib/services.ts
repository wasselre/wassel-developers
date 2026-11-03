import { apiPathEnabled } from '@/lib/isolation/policy';

/**
 * Whether this deployment answers an /api path. Every other path gets 503
 * CAPABILITY_DISABLED from middleware.ts, so a screen hides what depends on a
 * path that is off instead of showing that refusal. The control comes back by
 * itself once the path is allowed in src/lib/isolation/policy.ts.
 * scripts/product/check-services.mjs fails on a call to a path nobody decided on.
 */
export function serviceOn(path: string): boolean {
  return apiPathEnabled(path);
}

/** The service behind a custom button's action. An action not listed needs none. */
const BUTTON_SERVICES: Record<string, string> = {
  trigger_workflow: '/api/run-button-workflow',
  analyze_reel: '/api/analyze-reel',
  generate_design: '/api/marketing/generate',
  ai_call: '/api/retell/create-call',
};

export function customButtonOn(actionType: string): boolean {
  const path = BUTTON_SERVICES[actionType];
  return !path || serviceOn(path);
}
