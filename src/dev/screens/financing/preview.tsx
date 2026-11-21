import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import FinancingPage from '@/pages/Financing/FinancingPage';
import { useAppStore } from '@/stores/appStore';
import { useCompanyStore } from '@/lib/companyProfile/client';
import { EMPTY_COMPANY_PROFILE } from '@/lib/companyProfile/format';
import { DEFAULT_BANKS, type FinancingBank } from '@/lib/financing/banks';
import { FinancingBanksContext } from '@/pages/Financing/financingDesign';
import '@/index.css';

if (!import.meta.env.DEV) throw new Error('Local design preview only.');
const language = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'ar';
document.documentElement.lang = language;
document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
useAppStore.setState({ initialized: true, language });
useCompanyStore.getState().apply({ ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة المعاينة', display_name_en: 'Preview Company' });
const copied: string[] = [];
const params = new URLSearchParams(location.search);
let clipboardFailure = params.get('clipboard') === 'fail';
const bankWaiters: Array<() => void> = [];
const copyWaiters: Array<() => void> = [];
let bankCalls = 0;
const extra: FinancingBank = { slug: 'sample-bank', name_ar: 'البنك التجريبي', name_en: 'Sample Bank', sort_order: 11,
  rates: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i + 5, .047])) };
const loaded = params.get('banks') === 'removed' ? [extra] : params.get('banks') === 'live' ? [...DEFAULT_BANKS, extra] : DEFAULT_BANKS;
const readBanks = async () => {
  bankCalls++;
  if (params.get('banks') === 'held') await new Promise<void>((resolve) => bankWaiters.push(resolve));
  return params.get('banks') === 'empty' ? [] : loaded;
};
Object.assign(window, { financingCopied: copied, financingBankRows: loaded,
  financingBankCalls: () => bankCalls,
  financingReleaseBanks: () => bankWaiters.splice(0).forEach((resolve) => resolve()),
  financingReleaseCopy: () => copyWaiters.splice(0).forEach((resolve) => resolve()),
  financingAllowClipboard: () => { clipboardFailure = false; } });
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => {
  if (clipboardFailure) throw new Error('SYNTHETIC clipboard unavailable');
  if (params.get('clipboard') === 'held') await new Promise<void>((resolve) => copyWaiters.push(resolve));
  copied.push(text);
} } });
createRoot(document.getElementById('root')!).render(<React.StrictMode><FinancingBanksContext.Provider value={readBanks}><BrowserRouter><FinancingPage /></BrowserRouter></FinancingBanksContext.Provider></React.StrictMode>);
