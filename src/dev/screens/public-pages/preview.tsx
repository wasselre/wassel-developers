import fixtureCompany from './fixtureCompany.json';
import { useState } from 'react';
import PdfViewer from '@/components/ui/PdfViewer';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Button } from '@/components/ui/standard/Button';
import ReservationLinkPage from '@/pages/ReservationLink/ReservationLinkPage';
import type { ReservationLinkApi } from '@/pages/ReservationLink/apiContext';
import type { CustomerView, CustomerError } from '@/lib/reservations/signing';
import TrackedLinkPage from '@/pages/TrackedLink/TrackedLinkPage';
import type { TrackedLinkApi, PageTracker } from '@/pages/TrackedLink/lib/apiContext';
import type { LinkPage, UnitDetail } from '@/pages/TrackedLink/lib/api';
import BrokerPortalPage from '@/pages/BrokerPortal/BrokerPortalPage';
import { BrokerPortalApiContext, type BrokerPortalApi } from '@/pages/BrokerPortal/lib/apiContext';
import type { PortalProjectCard, PortalProjectDetail, PortalUnit, PortalFile } from '@/pages/BrokerPortal/lib/api';
/** DEV-only actual public components. All guest/provider/business outcomes are SIMULATED. */
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom';
import PublicShareFilePage, { type PublicShareApi } from '@/pages/PublicShare/PublicShareFilePage';
import RateVisitPage, { type RateVisitApi } from '@/pages/PublicRate/RateVisitPage';
import PrivacyPolicyPage from '@/pages/Privacy/PrivacyPolicyPage';
import { EMPTY_COMPANY_PROFILE } from '@/lib/companyProfile/format';
import { useCompanyStore } from '@/lib/companyProfile/client';
import { useAppStore } from '@/stores/appStore';
import { setPreviewService } from '@/lib/services';
import i18n from '@/lib/i18n';
import '@/index.css';
import '@/brand.css';
import '@/components/ui/standard/tokens.css';
if (!import.meta.env.DEV) throw new Error('Customer fixtures are development-only.');
const params = new URLSearchParams(location.search), language = params.get('lang') === 'ar' ? 'ar' : 'en';
document.documentElement.lang = language; document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
const storedLanguage = params.get('stored-lang') === 'ar' ? 'ar' : params.get('stored-lang') === 'en' ? 'en' : language;
useAppStore.setState({ initialized: true, language: storedLanguage, authUid: null, currentUserId: '' });
useCompanyStore.getState().apply({ ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة تجريبية', display_name_en: 'TEST company', primary_color: fixtureCompany.primary_color });
void i18n.changeLanguage(storedLanguage);
setPreviewService('/api/share/view', params.get('service') !== 'off'); setPreviewService('/api/share/download', params.get('service') !== 'off');
const calls: Array<{ action: string; values: unknown[] }> = [], failed = new Set<string>(), released = new Set<string>(), held = new Map<string, Array<() => void>>();
async function operation(action: string, ...values: unknown[]) {
  calls.push({ action, values }); await new Promise((resolve) => setTimeout(resolve, 180));
  if (params.get('hold')?.split(',').includes(action) && !released.has(action)) await new Promise<void>((resolve) => held.set(action, [...(held.get(action) ?? []), resolve]));
  if (params.get('deny')?.split(',').includes(action)) throw Object.assign(new Error('SIMULATED private permission refusal'), { status: 403 });
  if (params.get('fail')?.split(',').includes(action) && (!params.get('after') || calls.some((entry) => entry.action === params.get('after'))) && !failed.has(action)) { failed.add(action); throw new Error('SIMULATED private refusal 42501'); }
}
const artwork = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="' + fixtureCompany.primary_color + '"/><text x="320" y="210" fill="white" font-size="32" text-anchor="middle">TEST customer artwork</text></svg>');
const share: PublicShareApi = {
  view: async (token, password) => { await operation(password ? 'share.unlock' : 'share.read', token, password); if (token === 'missing') throw new Error('HTTP 404'); if (token === 'protected' && password !== 'demo') return { allow_download: false, requires_password: true }; if (token === 'pdf') return { allow_download: true, requires_password: false, kind: 'pdf', mime_type: 'application/pdf', original_name: 'TEST readable customer PDF', size_bytes: 2800, url: '/fixture/readable-customer.pdf' }; return { allow_download: true, requires_password: false, kind: 'image', mime_type: 'image/svg+xml', original_name: 'TEST shared artwork', size_bytes: 4000, url: artwork }; },
  download: async (token, password) => { await operation('share.download', token, password); if (token === 'protected' && password !== 'demo') throw new Error('password_refused'); return { url: '#simulated-download-receipt' }; },
};
const rating: RateVisitApi = {
  context: async (token) => { await operation('rating.read', token); return token === 'missing' ? null : { project_name: 'TEST project', visit_date: '2026-11-19T10:00:00Z' }; },
  submit: async (token, score) => { await operation('rating.submit', token, score); return true; },
};
const projectId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const projects: PortalProjectCard[] = Array.from({ length: 12 }, (_, i) => ({
  id: projectId(i + 1), name: `TEST project ${i + 1}`, status: { ar: 'متاح', en: 'Available' }, construction_status: null, unit_types: [{ ar: 'شقة', en: 'Apartment' }],
  location: { district: null, city: { ar: 'مدينة تجريبية', en: 'TEST city' }, lat: null, lng: null, map_url: null }, unit_count: 8, available_units: 6, reserved_units: 1, sold_units: 1,
  available_price_range: { min: 1234567.25, max: 2345678.5 }, available_area_range: { min: 120.5, max: 250.75 }, bedroom_range: { min: 1, max: 4 }, avg_price_per_m2: 10000.25,
  handover_date: '2027-06-01', down_payment_percent: 20, cover: artwork,
}));
const units: PortalUnit[] = Array.from({ length: 8 }, (_, i) => ({
  id: projectId(100 + i), code: `TEST U${i + 1}`, number: String(i + 1), building: `TEST B${i + 1}`, model: `TEST M${i + 1}`, type: { ar: `نوع ${i + 1}`, en: `Type ${i + 1}` }, floor: null,
  bedrooms: i % 4 + 1, bathrooms: 2, area: 120.5 + i, price: 1234567.25 + i, status: i < 6 ? 'available' : i === 6 ? 'reserved' : 'sold', status_label: null, components: [], payment_plans: [], plan_file_id: projectId(200),
}));
const files: PortalFile[] = ['plans', 'photos', 'library', 'documents'].map((section, i) => ({
  id: projectId(200 + i), section: section as PortalFile['section'], kind: section === 'documents' ? 'pdf' : 'image', mime_type: section === 'documents' ? 'application/pdf' : 'image/svg+xml', name: `TEST ${section} customer artwork`,
  size_bytes: 4000, width: 640, height: 400, duration_seconds: null, url: section === 'documents' ? '/fixture/readable-customer.pdf' : artwork, thumb: artwork, download: '#simulated-download-receipt', unit_ids: [units[0]!.id], created_at: '2026-11-19T10:00:00Z', transcript: null,
}));
const detail = (id: string): PortalProjectDetail => ({ project: { ...projects.find((p) => p.id === id)!, description: 'TEST project description', features: ['TEST feature'], services: [], guarantees: [], landmarks: [], payment_plans: [], payment_plan_summary: null, links: { developer_brochure: null, brochure: null, page: null } }, units: structuredClone(units), files: structuredClone(files), hosted_videos: [], expires_at: '2026-12-01T00:00:00Z' });
const broker: BrokerPortalApi = {
  fetchPortalOverview: async (token) => { await operation('broker.overview', token); return { portal: { title_ar: 'مكتبة تجريبية', title_en: 'TEST broker portal' }, developer: { name: 'TEST company', phone: null, website: null }, projects, can_send: params.get('sending') !== 'off', expires_at: '2026-12-01T00:00:00Z' }; },
  fetchPortalProject: async (token, id) => { await operation('broker.project', token, id); return detail(id); },
  fetchPortalLibrary: async (token) => { await operation('broker.library', token); return { projects, files: files.map((f) => ({ ...f, project_ids: projects.map((p) => p.id), unit_count: 1, caption: null, audio: null })), hosted_videos: [] }; },
  signPortalFiles: async (token, ids) => { await operation('broker.sign', token, ids); return { urls: Object.fromEntries(ids.filter((id) => params.get('missing-file') !== id).map((id) => [id, { url: id === projectId(203) ? '/fixture/readable-customer.pdf' : artwork, thumb: artwork, download: '#simulated-download-receipt' }])) }; },
  fetchProjectMessage: async (token, id) => { await operation('broker.message', token, id); return { message: { ar: 'رسالة تجريبية', en: 'TEST project message' }, can_send: true }; },
  fetchUnitLink: async (token, id, unit) => { await operation('broker.unit-link', token, id, unit); return { ok: true, url: '#simulated-unit-link' }; },
  sendProjectToClient: async (token, payload) => { await operation('broker.send', token, payload); return { ok: true, media_queued: 1 }; },
  registerClient: async (token, payload) => { await operation('broker.register', token, payload); return { ok: true, status: 'pending' }; },
};
const signature = { signer_name: 'TEST signer', image: artwork, signed_at: '2026-11-19T10:00:00Z' };
let verified = params.get('step') !== 'verify';
let reservationView: CustomerView = {
  template_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'TEST frozen customer document' }] }] },
  snapshot: { client_name: 'TEST signer', project_name: 'TEST project', unit_number: 'TEST U1', reservation_number: 'TEST R1', reservation_amount: 1000.25, agreed_price: 1234567.25, bank_name: 'TEST bank', bank_account_name: 'TEST account', bank_iban: 'TEST-IBAN', form: { terms: ['شرط تجريبي للقراءة فقط.'] } },
  document_hash: 'simulated-frozen-document-hash', status: params.get('step') === 'confirmed' ? 'confirmed' : 'draft', expires_at: '2026-12-01T00:00:00Z', held: false, paper_signed: false,
  client_signature: ['receipt', 'thankyou', 'confirmed'].includes(params.get('step') ?? '') ? signature : null, company_signature: params.get('step') === 'confirmed' ? signature : null,
  receipt_at: ['thankyou', 'confirmed'].includes(params.get('step') ?? '') ? '2026-11-19T11:00:00Z' : null, confirmed_at: params.get('step') === 'confirmed' ? '2026-11-19T12:00:00Z' : null, signed_copy: params.get('step') === 'confirmed',
};
const reservation: ReservationLinkApi = {
  call: async <T,>(token: string, action: string, extra: Record<string, unknown> = {}) => {
    await operation(`reservation.${action}`, token, extra);
    let result: unknown;
    if (action === 'open') result = { state: ['gone', 'expired', 'cancelled', 'unit_taken'].includes(token) ? token : 'active', signed_in: verified, code_channel: 'sms', phone_masked: 'TEST ••••', title: 'نموذج حجز تجريبي' };
    else if (action === 'view') result = verified ? structuredClone(reservationView) : { error: 'session' };
    else if (action === 'send_code') result = { ok: true };
    else if (action === 'verify') { verified = extra.code === '123456'; result = verified ? { ok: true } : { error: 'wrong', remaining: 4 }; }
    else if (action === 'sign') { if (extra.document_hash !== reservationView.document_hash) result = { error: 'document_changed' }; else { reservationView = { ...reservationView, client_signature: { ...signature, signer_name: String(extra.name), image: String(extra.image) } }; result = { ok: true }; } }
    else if (action === 'copy') result = { url: '#simulated-signed-copy' };
    else throw new Error('Unsupported simulated reservation action.');
    return result as T & Partial<CustomerError>;
  },
  upload: async (token, file) => { await operation('reservation.upload', token, { name: file.name, size: file.size, type: file.type }); reservationView = { ...reservationView, receipt_at: '2026-11-19T11:00:00Z' }; return { ok: true }; },
};
const trackedUnit = (id: string): UnitDetail => {
  const item = units.find((unit) => unit.id === id) ?? units[0]!;
  return { id: item.id, code: item.code, type: item.type?.en ?? null, bedrooms: item.bedrooms, bathrooms: item.bathrooms, area: item.area, price: item.price, floor: item.building,
    total_area: item.area, private_area: null, facade: null, parking: null, model: item.model, components: [], plan_url: artwork };
};
const tracked: TrackedLinkApi = {
  page: async (token, section) => {
    await operation('tracked.page', token, section);
    if (token === 'missing') throw Object.assign(new Error('not available'), { status: 404 });
    const project = { name: 'TEST tracked project', district: null, city: 'TEST city', readiness: 'ready' as const, handover_date: '2027-06-01', price_from: 1234567.25, price_to: 2345678.5, cover_url: artwork };
    const page: LinkPage = !section ? { kind: 'unit', project, unit: trackedUnit(units[0]!.id) } : { kind: 'project', project, sections: ['photos', 'videos', 'brochure', 'units', 'location'], section: section as 'photos' | 'units' | 'videos' | 'brochure' | 'location',
      photos: [{ id: 'photo-one', url: artwork, thumb: artwork }, { id: 'photo-two', url: artwork, thumb: artwork }], videos: [], brochure: { id: 'brochure-one', url: '#simulated-brochure', external: true }, units: units.map((unit) => trackedUnit(unit.id)), location: { maps_url: '#simulated-map', district: null, city: 'TEST city' } };
    return page;
  },
  unit: async (token, id) => { await operation('tracked.unit', token, id); return { unit: trackedUnit(id) }; },
  tracker: (token, section): PageTracker => { const seen = new Set<string>(); return {
    start: () => { calls.push({ action: 'tracked.start', values: [token, section] }); }, stop: () => { calls.push({ action: 'tracked.stop', values: [token, section] }); },
    track: (kind, options = {}) => { const key = JSON.stringify([kind, options.item, options.value]); if (options.once && seen.has(key)) return; seen.add(key); calls.push({ action: `tracked.event:${kind}`, values: [token, section, options] }); },
    flushNow: () => { calls.push({ action: 'tracked.flush', values: [token, section] }); },
  }; },
};
Object.assign(window, { publicControlCalls: calls, publicControlStoredLanguage: () => useAppStore.getState().language, publicControlRelease: (action: string) => { released.add(action); for (const resolve of held.get(action) ?? []) resolve(); held.delete(action); } });
const nativeFetch = window.fetch.bind(window); window.fetch = async (input, init) => { const url = new URL(input instanceof Request ? input.url : String(input), location.origin); if (url.origin !== location.origin || url.pathname.startsWith('/api/')) throw new Error('Customer fixtures block all API and external traffic.'); return nativeFetch(input, init); };
function PdfProbe() {
  const [url, setUrl] = useState('/fixture/readable-customer.pdf?held=1');
  Object.assign(window, { publicControlPdfUrl: setUrl });
  return <main><h1>TEST PDF lifecycle</h1><div style={{ height: '75vh' }}><PdfViewer url={url} isAr={language === 'ar'} onPageChange={(page) => calls.push({ action: 'pdf.page', values: [url, page] })} /></div></main>;
}
function ScopeProbe() { const language = useStandardLanguage(); return <main><h1>TEST scope cleanup</h1><span data-scope-language>{language}</span><Button tone="secondary">TEST shared control</Button></main>; }
function Preview() {
  const nav = useNavigate(); Object.assign(window, { publicControlNavigate: (path: string) => nav(path + location.search) });
  return <BrokerPortalApiContext.Provider value={broker}><Routes><Route path="/fixture/pdf-probe" element={<PdfProbe />} /><Route path="/fixture/share/:token" element={<PublicShareFilePage api={share} />} /><Route path="/fixture/rate/:token" element={<RateVisitPage api={rating} />} /><Route path="/fixture/brokers/:token" element={<BrokerPortalPage />} /><Route path="/fixture/reservation/:token" element={<ReservationLinkPage api={reservation} />} /><Route path="/fixture/tracked/:token/:section?" element={<TrackedLinkPage api={tracked} />} /><Route path="/v/:token/:section?" element={<TrackedLinkPage api={tracked} />} /><Route path="/fixture/scope-probe" element={<ScopeProbe />} /><Route path="/fixture/privacy" element={<PrivacyPolicyPage />} /></Routes></BrokerPortalApiContext.Provider>;
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><Preview /></BrowserRouter>);
