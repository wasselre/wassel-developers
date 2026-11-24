/**
 * The server's Ejar connection, from its environment (src/lib/isolation/ejar.ts names the variables
 * and the allowed hosts). Server only: the browser never loads this file or the transport.
 */
import { EJAR_ENV, allowedBase, ejarCapability, ejarServerOn, type EjarCapability } from '../isolation/ejar.js';
import type { EjarAuth, EjarConnection } from './transport.js';

type Env = Record<string, string | undefined>;

export class EjarNotConfigured extends Error {
  constructor(readonly missing: string) {
    super(`Ejar is not configured on this deployment (${missing}).`);
  }
}

/** The connection from the environment, or an error naming the first missing piece (never its value). */
export function ejarConnectionFromEnv(env: Env = process.env, config: EjarCapability = ejarCapability): EjarConnection {
  if (!ejarServerOn(env, config)) throw new EjarNotConfigured(EJAR_ENV.enabled);
  const gateway = allowedBase(env[EJAR_ENV.gatewayUrl], config);
  if (!gateway) throw new EjarNotConfigured(EJAR_ENV.gatewayUrl);
  const direct = allowedBase(env[EJAR_ENV.directUrl], config);
  if (!direct) throw new EjarNotConfigured(EJAR_ENV.directUrl);
  const epId = env[EJAR_ENV.epId]?.trim();
  if (!epId) throw new EjarNotConfigured(EJAR_ENV.epId);
  let auth: EjarAuth;
  if ((env[EJAR_ENV.authMode] ?? 'api_user') === 'gateway') {
    const clientId = env[EJAR_ENV.clientId]?.trim();
    const clientSecret = env[EJAR_ENV.clientSecret]?.trim();
    if (!clientId) throw new EjarNotConfigured(EJAR_ENV.clientId);
    if (!clientSecret) throw new EjarNotConfigured(EJAR_ENV.clientSecret);
    auth = { mode: 'gateway', clientId, clientSecret };
  } else {
    const username = env[EJAR_ENV.apiUser]?.trim();
    const password = env[EJAR_ENV.apiPassword];
    if (!username) throw new EjarNotConfigured(EJAR_ENV.apiUser);
    if (!password) throw new EjarNotConfigured(EJAR_ENV.apiPassword);
    auth = { mode: 'api_user', username, password };
  }
  const approval = env[EJAR_ENV.approvalPath]?.trim();
  return {
    gatewayBaseUrl: gateway.href.replace(/\/+$/, ''),
    directBaseUrl: direct.href.replace(/\/+$/, ''),
    epId,
    auth,
    ...(approval ? { pathOverrides: { UpdateContractStatus: approval } } : {}),
  };
}
