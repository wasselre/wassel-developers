// The Ejar (ECRS) capability: the switch for /api/ejar and the only hosts its server code may call.
//
// Off by default. /api/ejar is served only while `config/ejar.json` `enabled` is true, and the
// server reaches Ejar only while the deployment also sets APP_EJAR_ENABLED=true and names its
// hosts. Egress is limited to the origins in `config/ejar.json` `providerOrigins` (Ejar's MoHo
// gateway and its direct host, UAT-02 and UAT-04), and further to the two base URLs the
// deployment configured. Credentials come from the environment only. docs/ejar-connector.md.

import { ejar as ejarConfig } from '../../../config/runtimeBindings.js';

export interface EjarCapability {
  enabled: boolean;
  apiPaths: readonly string[];
  allowedOrigins: readonly string[];
}

export const ejarCapability: EjarCapability = {
  enabled: ejarConfig.enabled === true,
  apiPaths: ejarConfig.apiPaths,
  allowedOrigins: ejarConfig.providerOrigins,
};

/** Environment variables the server reads. Values never go in config, git, logs or the browser. */
export const EJAR_ENV = {
  enabled: 'APP_EJAR_ENABLED',
  gatewayUrl: 'APP_EJAR_GATEWAY_URL',
  directUrl: 'APP_EJAR_DIRECT_URL',
  epId: 'APP_EJAR_EP_ID',
  authMode: 'APP_EJAR_AUTH_MODE',
  apiUser: 'APP_EJAR_API_USER',
  apiPassword: 'APP_EJAR_API_PASSWORD',
  clientId: 'APP_EJAR_CLIENT_ID',
  clientSecret: 'APP_EJAR_CLIENT_SECRET',
  approvalPath: 'APP_EJAR_APPROVAL_PATH',
} as const;

type Env = Record<string, string | undefined>;

export function ejarPathEnabled(path: string, config: EjarCapability = ejarCapability): boolean {
  return config.enabled && config.apiPaths.includes(path);
}

/** A base URL the deployment set, if it is https on an allowed origin with no credentials or query. */
export function allowedBase(value: string | undefined, config: EjarCapability): URL | null {
  if (!value?.trim()) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
  return config.allowedOrigins.includes(url.origin) ? url : null;
}

/** Both switches on: the product's and the deployment's. */
export function ejarServerOn(env: Env = process.env, config: EjarCapability = ejarCapability): boolean {
  return config.enabled && env[EJAR_ENV.enabled] === 'true';
}

/**
 * Server egress: a call to Ejar only under one of the two configured base URLs, on an allowed
 * origin, with Ejar's methods, no credentials in the address and no fragment.
 */
export function permitsEjar(url: URL, method: string, env: Env = process.env, config: EjarCapability = ejarCapability): boolean {
  if (!ejarServerOn(env, config)) return false;
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method.toUpperCase())) return false;
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return false;
  for (const base of [allowedBase(env[EJAR_ENV.gatewayUrl], config), allowedBase(env[EJAR_ENV.directUrl], config)]) {
    if (!base || url.origin !== base.origin) continue;
    const prefix = base.pathname.replace(/\/+$/, '');
    if (prefix === '' || url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) return true;
  }
  return false;
}
