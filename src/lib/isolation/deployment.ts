// Who this deployment is. Every company has its own Supabase project and its own
// Vercel project built from this one repository, so nothing here is committed:
// each value comes from that deployment's environment (.env.example lists them).
// A missing or malformed value reads as "not bound", and the guards then refuse.
//
// Shared by the browser, the routing middleware and the API. The browser has no
// process and sees only the VITE_ values built into its bundle; the server has no
// import.meta.env and sees only process.env, so server code never trusts a VITE_
// project ref. Keep reads of import.meta.env optional, or the API cannot load this.
import { metaAds as metaDefaults, whatsapp as whatsappDefaults } from '../../../config/runtimeBindings.js';

type Environment = Record<string, string | undefined>;

const serverEnvironment = (): Environment => (typeof process !== 'undefined' && process.env ? process.env : {});
const serverValue = (name: string): string => serverEnvironment()[name]?.trim() ?? '';

const PROJECT_REF = /^[a-z0-9]{20}$/;
/** Real refs are twenty letters, so the trailing digit means a fake ref is never a real project. */
const FAKE_PROJECT_REF = /^fake[a-z]*[0-9]+$/;

export function isProjectRef(value: unknown): value is string {
  return typeof value === 'string' && PROJECT_REF.test(value);
}

export function isFakeProjectRef(value: unknown): boolean {
  return isProjectRef(value) && FAKE_PROJECT_REF.test(value);
}

/** APP_PROJECT_REF on the server, VITE_APP_PROJECT_REF in the browser; null when unset or malformed. */
export function deploymentProjectRef(): string | null {
  const value = (typeof process !== 'undefined' ? process.env?.APP_PROJECT_REF : undefined)
    ?? (import.meta.env?.VITE_APP_PROJECT_REF as string | undefined);
  const ref = value?.trim();
  return isProjectRef(ref) ? ref : null;
}

/**
 * The company's own Supabase stack, when it runs one instead of a hosted project (the move to
 * Google, docs/cloud-run.md): APP_DATA_ORIGIN on the server, VITE_APP_DATA_ORIGIN in the browser,
 * such as https://test-data.app.wassel.re. `undefined` when unset: the project is hosted, at
 * https://<ref>.supabase.co, as before. `null` when set but malformed, or when it names a hosted
 * project: the guards then refuse everything instead of falling back to the hosted address.
 */
export function deploymentDataOrigin(): string | null | undefined {
  const value = (typeof process !== 'undefined' ? process.env?.APP_DATA_ORIGIN : undefined)
    ?? (import.meta.env?.VITE_APP_DATA_ORIGIN as string | undefined);
  if (!value?.trim()) return undefined;
  const origin = plainOrigin(value, true);
  return origin && !new URL(origin).hostname.endsWith('.supabase.co') ? origin : null;
}

/** The `ref` claim of a Supabase key (a JWT); null when it carries none or is not a JWT. */
export function keyProjectRef(key: string | undefined): string | null {
  const payload = key?.trim().split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=')));
    return typeof json?.ref === 'string' ? json.ref : null;
  } catch { return null; /* Not a JWT: names no project. */ }
}

/**
 * On a company's own stack the address no longer carries the ref, so its keys do: they are minted
 * with a `ref` claim equal to APP_PROJECT_REF (docs/cloud-run.md), and a key naming another company,
 * or none, is refused. Hosted projects (APP_DATA_ORIGIN unset) are bound by their address instead.
 */
export function keyBelongsToDeployment(key: string | undefined): boolean {
  if (deploymentDataOrigin() === undefined) return true;
  const ref = deploymentProjectRef();
  return ref !== null && keyProjectRef(key) === ref;
}

/** The Supabase URL this server was configured with, not yet compared with its ref. */
export function deploymentSupabaseUrl(): string | undefined {
  return typeof process !== 'undefined' ? process.env?.SUPABASE_URL ?? process.env?.VITE_SUPABASE_URL : undefined;
}

function plainOrigin(value: string | undefined, allowLocalHttp = false): string | null {
  const text = value?.trim();
  if (!text) return null;
  let url: URL;
  try { url = new URL(text); } catch { return null; /* A malformed value is the same as an unset one: not bound. */ }
  const local = allowLocalHttp && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if ((url.protocol !== 'https:' || url.port) && !local) return null;
  if (url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash) return null;
  return url.origin;
}

/** This deployment's public address (server only); the browser uses window.location.origin. */
export function deploymentOrigin(): string | null {
  return plainOrigin(typeof process !== 'undefined' ? process.env?.APP_ORIGIN : undefined, true);
}

/** Capability switches stay committed; the line's gateway is this deployment's own. */
export const whatsapp = {
  ...whatsappDefaults,
  get gatewayOrigin(): string | null { return plainOrigin(serverEnvironment().WAHA_URL); },
  get proxyOrigin(): string | null { return plainOrigin(serverEnvironment().WAHA_PROXY_URL); },
};

export interface MetaRegistryBinding {
  appId: string;
  adAccountId: string;
  pageId: string;
  instagramId: string;
  instagramHandle: string;
}

let registryBinding: MetaRegistryBinding | null = null;

/** Only non-secret registry assets; the resolved token never enters this shared binding. */
export function setMetaRegistryBinding(binding: MetaRegistryBinding): void {
  registryBinding = { ...binding };
}

export function clearMetaRegistryBinding(): void {
  registryBinding = null;
}

export function metaEnvironmentAdAccountId(): string {
  return serverValue('META_AD_ACCOUNT_ID').replace(/^act_/, '');
}

/** Capability switches stay committed; the assets are this company's. Empty means not configured. */
export const metaAds = {
  ...metaDefaults,
  get appId(): string { return registryBinding?.appId ?? serverValue('META_APP_ID'); },
  get adAccountId(): string { return registryBinding?.adAccountId ?? metaEnvironmentAdAccountId(); },
  get pageId(): string { return registryBinding?.pageId ?? serverValue('META_PAGE_ID'); },
  get instagramId(): string { return registryBinding?.instagramId ?? serverValue('META_INSTAGRAM_ID'); },
  get instagramHandle(): string { return registryBinding?.instagramHandle ?? serverValue('META_INSTAGRAM_HANDLE'); },
};

/** This company's bundle.social team and the one Instagram account it publishes to. Empty means not configured. */
export const instagramAccount = {
  get organizationId(): string { return serverValue('BUNDLE_SOCIAL_ORGANIZATION_ID'); },
  get teamId(): string { return serverValue('BUNDLE_SOCIAL_TEAM_ID'); },
  get bundleAccountId(): string { return serverValue('BUNDLE_SOCIAL_INSTAGRAM_ACCOUNT_ID'); },
  get externalId(): string { return serverValue('BUNDLE_SOCIAL_INSTAGRAM_EXTERNAL_ID'); },
  get handle(): string { return serverValue('BUNDLE_SOCIAL_INSTAGRAM_HANDLE'); },
};
