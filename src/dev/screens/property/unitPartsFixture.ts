import type { PmApi, UnitDetail } from '@/lib/propertyManagement/api';
import type { UnitParts, UnitPartsApi } from '@/lib/units/unitParts';

/**
 * The unit strip's stand-in for the Property Management preview (docs/shared-unit.md): the parts read from the same
 * fixture unit the page shows, so the strip and the page agree. No network.
 */
export function unitPartsFixture(api: PmApi): UnitPartsApi {
  return {
    parts: async ({ pmUnit }) => {
      const d: UnitDetail = await api.unit(pmUnit as string);
      const leased = d.lease_state === 'active' || d.occupancy === 'occupied';
      return {
        unit_id: d.inventory?.id ?? null, pm_unit_id: d.id, project_id: d.project?.id ?? null,
        offers: { for_sale: !!d.inventory, for_rent: true, sale_with_tenant: false, chosen: false, version: 0 },
        sale: { state: d.inventory ? (d.inventory.sales_status === 'sold' ? 'sold' : leased ? 'not_for_sale' : 'available') : 'not_for_sale',
          closed_by: d.inventory && leased ? 'leased' : null, paused: false, with_tenant: false, price: null, legacy_status: d.inventory?.sales_status ?? null },
        rent: { state: leased ? 'leased' : d.lease_state === 'draft' || d.lease_state === 'pending' ? 'lease_being_prepared' : 'available',
          closed_by: null, paused: d.readiness === 'repair' || d.readiness === 'blocked', until: null, from: null, lease_id: null, asking_rent: null },
        owner: d.owners.length
          ? { kind: 'managed_landlord', history: [], owners: d.owners.map((o) => ({ party_id: o.party_id, name: o.name, share: o.share, since: o.since })) }
          : d.inventory?.sales_status === 'sold' ? { kind: 'buyer', client_id: null, name: null, since: null, history: [] }
            : { kind: 'developer', developer: null, history: [] },
        management: { managed: !!d.agreement, pending: false, agreement: d.agreement ? { id: d.agreement.id, number: d.agreement.number, status: 'active', starts_on: null, ends_on: null } : null },
        condition: { state: d.readiness === 'blocked' ? 'not_usable' : d.readiness === 'repair' ? 'under_maintenance' : 'ready', legacy_readiness: d.readiness },
        marketing: { campaigns: [] },
        hold: { blocked: false },
        can: { offers: false, block: false, management_offer: false },
      } satisfies UnitParts;
    },
    setOffers: async () => undefined,
    answerManagement: async () => undefined,
  };
}
