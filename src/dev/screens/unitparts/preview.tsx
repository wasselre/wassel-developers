import React from 'react';
import { createRoot } from 'react-dom/client';
import { StandardLanguageProvider, standardDirection } from '@/components/ui/standard/language';
import { UnitPartsStrip } from '@/components/units/UnitPartsStrip';
import { RouteToLeasingOverlay } from '@/components/units/RouteToLeasing';
import { Button } from '@/components/ui/standard/Button';
import { RouteToLeasingApiContext, type RouteFrom, type RouteToLeasingApi } from '@/lib/units/routeToLeasing';
import { UnitPartsApiContext, type UnitParts, type UnitPartsApi } from '@/lib/units/unitParts';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import '@/components/ui/standard/Frame.css';

if (!import.meta.env.DEV) throw new Error('The unit strip preview is development-only.');

/*
 * The unit strip (docs/shared-unit.md) in each state it can show, for scripts/product/rendered/unit-parts.mjs. No store
 * data and no network: a stand-in answers app_unit_parts and records what the actions send.
 *   tenanted     for sale with its tenant, leased until March 2027, the developer owns it, two live campaigns
 *   reserved     reserved in Sales, so renting is closed by it
 *   transferred  transferred to the buyer, who has not answered «هل يرغب المشتري أن ندير وحدته؟»
 *   paused       on hold with a reason and under repair: both offers paused
 *   pmonly       a unit only in Property Management, three owners, managed by us
 *   failed       the read fails (S3); the retry then succeeds
 *   noaccess     the person may not see the parts: the strip is left out
 *   salesonly    the unit window opened by someone with Sales but not Inventory: the Sales view answers
 *   leasing      «تحويل لفريق التأجير»: from a chat with no client (asks for the name) and from a client, whose
 *                first send is refused (a company without Property Management) and whose second goes
 *   ?lang=en     English
 */
const params = new URLSearchParams(window.location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
useAppStore.setState({ language } as never);

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};

const base: UnitParts = {
  unit_id: 'u-1', pm_unit_id: 'p-1', project_id: 'proj-1',
  offers: { for_sale: true, for_rent: true, sale_with_tenant: false, chosen: false, version: 0 },
  sale: { state: 'available', closed_by: null, paused: false, with_tenant: false, price: 950000, legacy_status: 'available' },
  rent: { state: 'available', closed_by: null, paused: false, until: null, from: null, lease_id: null, asking_rent: 60000 },
  owner: { kind: 'developer', developer: { id: 'd-1', name: language === 'ar' ? 'شركة الأفق للتطوير العقاري' : 'Horizon Real Estate Development' }, history: [] },
  management: { managed: false, pending: false, agreement: null },
  condition: { state: 'ready', legacy_readiness: 'ready' },
  marketing: { campaigns: [] },
  hold: { blocked: false },
  can: { offers: true, block: true, management_offer: true },
};

const SCENARIOS: Record<string, UnitParts | 'failed' | 'noaccess'> = {
  tenanted: {
    ...base,
    offers: { ...base.offers, sale_with_tenant: true, chosen: true, version: 2 },
    sale: { ...base.sale, with_tenant: true },
    rent: { ...base.rent, state: 'leased', until: '2027-03-31', from: '2026-04-01', lease_id: 'l-1' },
    marketing: { campaigns: [{ id: 'c-1', name: 'A', status: 'live' }, { id: 'c-2', name: 'B', status: 'live' }] },
  },
  reserved: {
    ...base,
    sale: { ...base.sale, state: 'reserved', legacy_status: 'reserved' },
    rent: { ...base.rent, state: 'not_for_rent', closed_by: 'paid_reservation' },
  },
  transferred: {
    ...base,
    offers: { ...base.offers, for_sale: false, for_rent: false, chosen: true, version: 3 },
    sale: { ...base.sale, state: 'transferred', legacy_status: 'sold' },
    rent: { ...base.rent, state: 'not_for_rent', closed_by: null },
    owner: { kind: 'buyer', client_id: 'c-9', name: language === 'ar' ? 'عبدالله بن سعد القحطاني' : 'Abdullah Al-Qahtani', since: '2026-12-10', history: [] },
    management: { managed: false, pending: false, agreement: null, buyer_question: { transfer_id: 't-1', answer: null, answered_at: null, agreement_id: null } },
  },
  paused: {
    ...base,
    sale: { ...base.sale, paused: true, legacy_status: 'blocked' },
    rent: { ...base.rent, paused: true },
    condition: { state: 'under_maintenance', legacy_readiness: 'repair' },
    hold: { blocked: true, reason: language === 'ar' ? 'تسرّب مياه في الحمام الرئيسي' : 'Water leak in the main bathroom' },
  },
  pmonly: {
    ...base,
    unit_id: null,
    offers: { for_sale: false, for_rent: true, sale_with_tenant: false, chosen: false, version: 0 },
    sale: { ...base.sale, state: 'not_for_sale', legacy_status: null },
    rent: { ...base.rent, state: 'lease_ending', until: '2027-01-31', from: '2026-02-01', lease_id: 'l-2' },
    owner: { kind: 'managed_landlord', history: [], owners: [
      { party_id: 'a', name: language === 'ar' ? 'نورة العتيبي' : 'Noura Al-Otaibi', share: 50, since: '2024-01-01' },
      { party_id: 'b', name: language === 'ar' ? 'فهد العتيبي' : 'Fahad Al-Otaibi', share: 25, since: '2024-01-01' },
      { party_id: 'c', name: language === 'ar' ? 'سارة العتيبي' : 'Sara Al-Otaibi', share: 25, since: '2024-01-01' },
    ] },
    management: { managed: true, pending: false, agreement: { id: 'm-1', number: 'MA-1', status: 'active', starts_on: '2024-01-01', ends_on: null } },
    can: { offers: false, block: false, management_offer: false },
  },
  failed: 'failed',
  noaccess: 'noaccess',
  salesonly: { ...base, sale: { ...base.sale, state: 'reservation_requested' } },
};

/** What the actions sent, for the check to read. */
const sent: unknown[] = [];
(window as unknown as { unitPartsSent: unknown[] }).unitPartsSent = sent;

function apiFor(name: string): UnitPartsApi {
  let failures = 0;
  let current = SCENARIOS[name];
  return {
    parts: async (_ref, view) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (name === 'salesonly' && view !== 'sales') throw new Error('permission_required: unit parts');
      if (current === 'noaccess') throw new Error('permission_required: unit parts');
      if (current === 'failed') {
        failures += 1;
        if (failures === 1) throw new Error('fetch failed');
        current = base;
      }
      return current as UnitParts;
    },
    setOffers: async (unit, choice) => {
      sent.push({ scenario: name, kind: 'offers', unit, choice });
      if (typeof current === 'object') current = { ...current, offers: { ...current.offers, for_sale: choice.for_sale, for_rent: choice.for_rent, sale_with_tenant: choice.sale_with_tenant, version: current.offers.version + 1 } };
    },
    answerManagement: async (transfer, answer) => {
      sent.push({ scenario: name, kind: 'management', transfer, answer });
      if (typeof current === 'object' && current.management.buyer_question) {
        current = { ...current, management: { ...current.management, pending: answer === 'yes', buyer_question: { ...current.management.buyer_question, answer } } };
      }
    },
  };
}

let leasingTries = 0;
const leasingApi: RouteToLeasingApi = {
  route: async (from, ref, name, note) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (from === 'client' && ++leasingTries === 1) throw new Error('no_property_workspace: Renting needs the Property Management workspace');
    sent.push({ scenario: 'leasing', kind: 'leasing', from, ref, name, note });
    return { enquiry_id: 'e-1' };
  },
};

function LeasingPreview() {
  const [open, setOpen] = React.useState<RouteFrom | null>(null);
  const t = (ar: string, en: string) => (language === 'ar' ? ar : en);
  return (
    <RouteToLeasingApiContext.Provider value={leasingApi}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button tone="secondary" data-open="chat" onClick={() => setOpen('chat')}>{t('من محادثة بلا عميل', 'From a chat with no client')}</Button>
        <Button tone="secondary" data-open="client" onClick={() => setOpen('client')}>{t('من ملف عميل', 'From a client')}</Button>
      </div>
      <RouteToLeasingOverlay open={open === 'chat'} from="chat" refId="chat-1" name={t('عبدالله القحطاني', 'Abdullah Alqahtani')} askName onClose={() => setOpen(null)} />
      <RouteToLeasingOverlay open={open === 'client'} from="client" refId="client-1" name={t('سارة العتيبي', 'Sara Alotaibi')} onClose={() => setOpen(null)} />
    </RouteToLeasingApiContext.Provider>
  );
}

function Preview() {
  const t = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const apis = React.useMemo(() => Object.fromEntries(Object.keys(SCENARIOS).map((name) => [name, apiFor(name)])) as Record<string, UnitPartsApi>, []);
  return (
    <StandardLanguageProvider language={language}>
      <main className="standard-frame" dir={standardDirection(language)} data-ready="true" style={{ padding: 16, display: 'grid', gap: 24, maxWidth: 1200, margin: '0 auto' }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>{t('حال الوحدة', 'The unit at a glance')}</h1>
        {Object.keys(SCENARIOS).map((name) => (
          <section key={name} data-scenario={name} style={{ display: 'grid', gap: 8, paddingBottom: 16, borderBottom: '1px solid rgba(107,66,38,0.14)' }}>
            <h2 style={{ margin: 0, fontSize: 14, color: '#6B4226' }}>{name}</h2>
            <UnitPartsApiContext.Provider value={apis[name] as UnitPartsApi}>
              <UnitPartsStrip unitId={name === 'pmonly' ? null : 'u-1'} pmUnitId="p-1" view={name === 'pmonly' ? 'property' : ['inventory', 'sales']} />
            </UnitPartsApiContext.Provider>
          </section>
        ))}
        <section data-scenario="leasing" style={{ display: 'grid', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 14, color: '#6B4226' }}>leasing</h2>
          <LeasingPreview />
        </section>
      </main>
    </StandardLanguageProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
