import type { ConnectPlatform } from '../../../src/lib/isolation/socialConnect.js';
import { requireModule, type ModuleGateResult } from '../modules.js';
import { connectModulesFor } from './platforms.js';

/**
 * The whole /api/connect/ path belongs to the Marketing workspace module, because one connections page
 * serves both services. Each login then needs the service modules its scopes serve: organic scopes need
 * `social_publishing`, ad scopes `paid_ads` (connectModulesFor). The first refusal is returned.
 */
export async function requireConnectModules(
  platform: ConnectPlatform,
  gate: (key: string) => Promise<ModuleGateResult> = requireModule,
): Promise<ModuleGateResult> {
  for (const key of connectModulesFor(platform)) {
    const result = await gate(key);
    if (!result.ok) return result;
  }
  return { ok: true };
}

export function moduleRefusalMessage(result: Exclude<ModuleGateResult, { ok: true }>): string {
  return result.status === 403
    ? "This connection needs a module that is not in this company's plan."
    : 'Module state is temporarily unavailable.';
}
