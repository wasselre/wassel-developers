import type { UnitParts, UnitPartsApi } from '@/lib/units/unitParts';

/**
 * A no-network stand-in for the unit strip (docs/shared-unit.md) in previews whose page is not about the strip: the
 * Inventory unit window and the Sales deal record. Every unit answers the same parts, with the sale state the page
 * shows, so the strip and the page agree. It records which view each read asked for.
 */
export function unitPartsStandIn(language: 'ar' | 'en', sale: UnitParts['sale']['state'] = 'available'): UnitPartsApi & { views: string[] } {
  const views: string[] = [];
  return {
    views,
    parts: async (ref, view) => {
      views.push(view);
      return {
        unit_id: ref.unit ?? 'u-preview', pm_unit_id: null, project_id: null,
        offers: { for_sale: true, for_rent: false, sale_with_tenant: false, chosen: false, version: 0 },
        sale: { state: sale, closed_by: null, paused: false, with_tenant: false, price: null, legacy_status: sale },
        rent: { state: 'not_for_rent', closed_by: null, paused: false, until: null, from: null, lease_id: null, asking_rent: null },
        owner: { kind: 'developer', developer: { id: 'd-preview', name: language === 'ar' ? 'شركة الأفق للتطوير العقاري' : 'Horizon Real Estate Development' }, history: [] },
        management: { managed: false, pending: false, agreement: null },
        condition: { state: 'ready', legacy_readiness: 'ready' },
        marketing: { campaigns: [] },
        hold: { blocked: false },
        can: { offers: false, block: false, management_offer: false },
      } as UnitParts;
    },
    setOffers: async () => ({}),
    answerManagement: async () => ({}),
  };
}
