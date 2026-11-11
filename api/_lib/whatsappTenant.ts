import { WhatsAppSetupError } from './whatsappConnection.js';

const TENANT = /^[a-z][a-z0-9]{1,15}$/;
type Environment = Record<string, string | undefined>;

/** Server-only relay tenant. Empty means the legacy, unprefixed deployment. */
export function whatsappTenant(env: Environment = process.env): string | null {
  const tenant = env.APP_WHATSAPP_TENANT?.trim() ?? '';
  if (!tenant) return null;
  if (!TENANT.test(tenant)) {
    throw new WhatsAppSetupError(503, 'TENANT_INVALID', 'APP_WHATSAPP_TENANT must be 2–16 lowercase letters or digits and start with a letter.');
  }
  return tenant;
}

export function tenantPrefix(env: Environment = process.env): string {
  const tenant = whatsappTenant(env);
  return tenant ? `app_${tenant}_` : 'app_';
}

/** A newly created gateway session must belong to this relay's tenant. */
export function assertNewTenantSession(session: string, env: Environment = process.env): void {
  const tenant = whatsappTenant(env);
  if (!tenant) return;
  const prefix = tenantPrefix(env);
  if (!session.startsWith(prefix) || session.length === prefix.length) {
    throw new WhatsAppSetupError(400, 'TENANT_SESSION_REQUIRED', `New WhatsApp session names must start with ${prefix}.`);
  }
}
