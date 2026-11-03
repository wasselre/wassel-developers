import type { MyAccess } from '@/lib/access/types';

/**
 * Whether the signed-in person holds an owner, tenant or contractor portal through their own
 * roles. A system owner passes every page check but is not a portal account, so the "My
 * portal" menu row stays with the outside people a portal was opened to.
 */
export function isPortalAccount(me: MyAccess | null): boolean {
  const property = me?.workspaces.find((w) => w.kind === 'property');
  // The map lists only permissions the person holds.
  return Object.keys(property?.permissions ?? {}).some((key) => key.startsWith('pm.portal.'));
}
