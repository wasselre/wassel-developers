/**
 * Development-only preview of National Address verification (docs/national-address.md) on sample data, answered in
 * memory: the buyer's section on a deal and the check in a building's Ejar details.
 *   ?screen=ejar          the building's Ejar details (default: the deal's buyer section)
 *   ?lang=en              English
 *   ?saved=1              an address is already confirmed
 *   ?answer=not_found|busy|limit|offline   what the check answers (default: verified)
 *   ?state=loading|failed|no-access        reading the confirmed address
 *   ?access=none          the person lacks the feature's permission (nothing shows)
 *   ?service=off          the deployment does not serve /api/national-address (nothing shows)
 * Nothing reaches Supabase or any network.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { setPreviewService } from '@/lib/services';
import { useAppStore } from '@/stores/appStore';
import { NATIONAL_ADDRESS_PATH, NationalAddressApiContext, NationalAddressError, type NationalAddressApi } from '@/lib/nationalAddress/api';
import { numbersProblems, type SavedNationalAddress, type VerifiedAddress } from '@/lib/nationalAddress/numbers';
import BuyerNationalAddress from '@/pages/Sales/Deals/BuyerNationalAddress';
import { EjarDetailsForm } from '@/pages/PropertyManagement/EjarDetailsTask';
import { EjarApiContext, type EjarApi, type EjarBuildingRead } from '@/lib/propertyManagement/ejar';
import { standardDirection } from '@/components/ui/standard/language';
import '@/index.css';
import '@/lib/i18n';
import '@/pages/Sales/Brokers/brokersStandard.css';

if (!import.meta.env.DEV) throw new Error('The National Address preview is development-only.');

const params = new URLSearchParams(window.location.search);
const lang = params.get('lang') === 'en' ? 'en' : 'ar';
const screen = params.get('screen') === 'ejar' ? 'ejar' : 'deal';
const state = params.get('state');
const answer = params.get('answer');
useAppStore.setState({ language: lang, initialized: true } as never);
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
setPreviewService(NATIONAL_ADDRESS_PATH, params.get('service') !== 'off');

const ME = '00000000-0000-4000-8000-0000000000aa';
const holds = params.get('access') !== 'none';
const me: MyAccess = {
  user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [
    { id: 's', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false,
      permissions: { 'deals.view': 'own', ...(holds ? { 'national_address.verify': 'own' as const } : {}) } },
    { id: 'p', kind: 'property', name_en: 'Property', name_ar: 'إدارة الأملاك', member: true, can_configure: false,
      permissions: { 'pm.properties.view': 'all', 'pm.properties.manage': 'all', ...(holds ? { 'pm.ejar.address_verify': 'all' as const } : {}) } },
  ],
};
useAccessStore.setState({ me, status: 'ready', error: '' } as never);

const address = (n = { building_number: '8228', postal_code: '12643', additional_number: '2121' }): VerifiedAddress => ({
  ...n, street: 'شارع الأمير محمد بن عبدالعزيز', district: 'حي العليا', city: 'الرياض', region: 'منطقة الرياض', latitude: 24.69, longitude: 46.68,
});
const saved: Record<string, SavedNationalAddress | null> = {
  client: params.get('saved') === '1' ? { address: address(), checked_at: '2026-12-05T09:30:00Z', checked_by_ar: 'سارة (تجربة)', checked_by_en: 'Sarah (QA)' } : null,
  building: params.get('saved') === '1' ? { address: address(), checked_at: '2026-12-05T09:30:00Z', checked_by_ar: 'سارة (تجربة)', checked_by_en: 'Sarah (QA)' } : null,
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isAr = lang === 'ar';

const api: NationalAddressApi = {
  async saved(target) {
    if (state === 'loading') return new Promise(() => undefined);
    await wait(40);
    if (state === 'failed') throw new NationalAddressError(isAr ? 'لم يُقرأ العنوان الوطني الموثّق. لم يتغير شيء. أعد المحاولة.' : 'The verified National Address could not be read. Nothing changed. Try again.');
    if (state === 'no-access') throw new NationalAddressError(isAr ? 'هذا المشتري أو المبنى خارج ما تراه، فلا يظهر عنوانه هنا.' : 'This buyer or building is outside what you see, so its address is not shown here.', {}, true);
    return saved[target] ?? null;
  },
  async verify(target, _id, numbers) {
    await wait(120);
    const problems = numbersProblems(numbers, isAr);
    if (Object.keys(problems).length) throw new NationalAddressError(isAr ? 'صحّح أرقام العنوان الوطني ثم أعد التحقق.' : 'Correct the National Address numbers, then check again.', problems);
    if (answer === 'busy') throw new NationalAddressError(isAr ? 'لم نتحقق: سبل مشغول الآن. لم يتغير شيء. أعد المحاولة بعد دقيقة.' : 'Not checked: Saudi Post is busy right now. Nothing changed. Try again in a minute.');
    if (answer === 'limit') throw new NationalAddressError(isAr ? 'لم نتحقق: انتهى رصيد وصل من طلبات سبل لهذه الفترة. لم يتغير شيء. أبلغ مسؤول النظام.' : 'Not checked: Wassel\'s Saudi Post allowance for this period is used up. Nothing changed. Tell your system administrator.');
    if (answer === 'offline') throw new NationalAddressError(isAr ? 'لم نتحقق: انقطع الاتصال بالخادم. لم يتغير شيء. تحقق من الاتصال ثم أعد المحاولة.' : 'Not checked: the connection to the server failed. Nothing changed. Check the connection and try again.');
    const at = new Date().toISOString();
    if (answer === 'not_found') return { status: 'not_found', checked_at: at, reused: false };
    const found = address(numbers);
    saved[target] = { address: found, checked_at: at, checked_by_ar: 'يوسف (تجربة)', checked_by_en: 'Yousef (QA)' };
    return { status: 'verified', address: found, checked_at: at, reused: false };
  },
};

let building: EjarBuildingRead = {
  id: '00000000-0000-4000-8000-0000000000b1', version: 3, on_ejar: false, can: { manage: true }, ejar_facilities: {},
  ejar_property_number: '0012', na_building_number: '8228', na_postal_code: '12643', na_additional_number: '2121', na_street: '',
  ejar_region_id: 1, ejar_city_id: 3, ejar_district_id: 210, ejar_property_type: null, ejar_property_usage: null,
  deed_type: null, deed_number: null, deed_issue_date_hijri: null, deed_issue_place: null,
};
const ejarApi = {
  async saveDetails(_entity: string, _id: string, changes: Record<string, unknown>) {
    await wait(80);
    building = { ...building, ...changes, version: building.version + 1 } as EjarBuildingRead;
    return { ok: true };
  },
} as unknown as EjarApi;

function DealFrame() {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  return <div className="brokers-screen" dir={standardDirection(lang)}>
    <div className="brokers-sheet">
      <h1 className="brokers-record-title">{t('صفقة تجريبية: محمد العتيبي', 'Sample deal: Mohammed Alotaibi')}</h1>
      <p className="brokers-card__meta">{t('مشروع الواحة · وحدة 14', 'Al Waha project · Unit 14')}</p>
      <BuyerNationalAddress clientId="00000000-0000-4000-8000-0000000000c1" />
    </div>
  </div>;
}

function EjarFrame() {
  const [read, setRead] = React.useState(building);
  return <EjarApiContext.Provider value={ejarApi}>
    <EjarDetailsForm entity="building" read={read} title={isAr ? 'بيانات إيجار: عمارة الياسمين' : 'Ejar details: Al Yasmin building'}
      onClose={() => undefined} onSaved={() => undefined} reread={async () => { setRead(building); return building; }} />
  </EjarApiContext.Provider>;
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <NationalAddressApiContext.Provider value={api}>
      {screen === 'ejar' ? <EjarFrame /> : <DealFrame />}
    </NationalAddressApiContext.Provider>
  </React.StrictMode>,
);
