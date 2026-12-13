import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Tabs } from '@/components/ui/standard/Tabs';
import { StandardLanguageProvider } from '@/components/ui/standard/language';
import { customerStandardStyle, useCustomerTheme, useCustomerFence, customerReadFailure } from '../public/CustomerStandard';
import { TrackedLinkApiContext, trackedLinkApi, useTrackedLinkApi, type TrackedLinkApi } from './lib/apiContext';
import { useCompanyProfile } from '@/lib/companyProfile/client';
import { companyDisplayName } from '@/lib/companyProfile/format';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation, useParams } from 'react-router-dom';
import { type LinkPage, type LinkSection } from './lib/api';
import { type TrackSection } from './lib/tracker';
import { money, tr, type Key } from './lib/i18n';
import { BrochureSection, LocationSection, PhotosSection, UnitDetailView, UnitsSection, VideosSection } from './components/Sections';

/**
 * Public tracked-link page — /v/:token (a unit link) and /v/:token/:section
 * (photos · videos · brochure · units · location of a project message).
 *
 * Outside the app shell: no login, no CRM store (App.tsx treats /v/ as a
 * self-contained public path). Everything it shows comes from the anonymous
 * /api/tracked-link endpoint; everything the customer does is reported by the
 * Tracker so the CRM can score their interest.
 */

const SECTION_LABEL: Record<LinkSection, Key> = {
  photos: 'photos', videos: 'videos', brochure: 'brochure', units: 'units', location: 'location',
};

export default function TrackedLinkPage({ api = trackedLinkApi }: { api?: TrackedLinkApi }) {
  const { token = '', section } = useParams(), { search } = useLocation();
  const isAr = new URLSearchParams(search).get('lang') !== 'en';
  return <StandardLanguageProvider language={isAr ? 'ar' : 'en'}><TrackedLinkApiContext.Provider value={api}><TrackedForScope key={`${token}:${section ?? ''}:${isAr}`} token={token} section={section} isAr={isAr} /></TrackedLinkApiContext.Provider></StandardLanguageProvider>;
}
function TrackedForScope({ token, section, isAr }: { token: string; section?: string; isAr: boolean }) {
  const api = useTrackedLinkApi(), current = useCustomerFence(`${token}:${section ?? ''}:${isAr}`), navigate = useNavigate();
  const company = useCompanyProfile();
  const companyName = companyDisplayName(company, isAr ? 'ar' : 'en');
  useCustomerTheme(company);
  const theme = customerStandardStyle(company);
  const [page, setPage] = useState<LinkPage | null>(null);
  const [error, setError] = useState<'missing' | 'failed' | null>(null);
  const [loading, setLoading] = useState(true), [attempt, setAttempt] = useState(0);
  const ticket = useRef(0);

  useEffect(() => {
    document.documentElement.dir = isAr ? 'rtl' : 'ltr';
    document.documentElement.lang = isAr ? 'ar' : 'en';
  }, [isAr]);

  const load = useCallback(async () => {
    const id = ++ticket.current; setLoading(true);
    try {
      const result = await api.page(token, section, isAr ? 'ar' : 'en');
      if (!current() || ticket.current !== id) return false;
      setPage(result); setError(null); return true;
    } catch (reason) {
      if (!current() || ticket.current !== id) return false;
      const missing = /not available/i.test(reason instanceof Error ? reason.message : String(reason)) || [401, 403, 404].includes(Number((reason as { status?: number })?.status));
      if (missing) setPage(null);
      setError(missing ? 'missing' : 'failed'); setAttempt((value) => value + 1); return false;
    } finally { if (current() && ticket.current === id) setLoading(false); }
  }, [api, token, section, isAr, current]);
  useEffect(() => { void load(); return () => { ticket.current++; }; }, [load]);
  const retry = async () => { if (!await load()) throw new Error(customerReadFailure(isAr)); };

  // One tracker per page view (section), started once the page is known.
  const trackSection: TrackSection | null = page ? (page.kind === 'unit' ? 'unit' : page.section) : null;
  const tracker = useMemo(() => (trackSection ? api.tracker(token, trackSection) : null), [api, token, trackSection]);
  useEffect(() => {
    if (!tracker) return;
    tracker.start();
    if (page?.kind === 'unit') tracker.track('unit_open', { item: page.unit.id, once: true });
    return () => tracker.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once per tracker
  }, [tracker]);

  useEffect(() => {
    if (page) document.title = [page.project.name, companyName].filter(Boolean).join(' — ');
  }, [page, companyName]);

  if (!page || !tracker) return <div className="customer-standard min-h-screen bg-cream px-6 py-12" style={theme}><main className="mx-auto max-w-3xl space-y-4">
    <h1>{error === 'missing' ? tr('notAvailable', isAr) : error ? tr('loadFailed', isAr) : companyName || tr('photos', isAr)}</h1>
    {error === 'missing' ? <p>{tr('notAvailableHint', isAr)}</p> : error ? <FailureBanner placement="in-place" message={customerReadFailure(isAr)} attempt={attempt} onRetry={retry} /> : <LoadingShapes variant="cards" />}
  </main></div>;

  const p = page.project;
  const place = [p.district, p.city].filter(Boolean).join('، ');
  const langQs = isAr ? '' : '?lang=en';

  return (
    <div className="customer-standard min-h-screen bg-cream text-charcoal" style={theme} aria-busy={loading}>
      <header className="relative">
        {p.cover_url
          ? <img src={p.cover_url} alt="" className="h-52 w-full object-cover sm:h-72" />
          : <div className="h-24 w-full bg-chocolate" />}
        <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/75 to-transparent px-4 pb-3 pt-10 text-white">
          <h1 className="text-2xl font-bold">{p.name}</h1>
          <p className="riyal-amount text-sm text-white/85">
            {[place, p.readiness ? tr(p.readiness === 'ready' ? 'ready' : 'offPlan', isAr) : null,
              p.price_from ? `${tr('from', isAr)} ${money(p.price_from, isAr)}` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
      </header>

      {page.kind === 'project' && page.sections.length > 1 && <Tabs label={p.name} selectedKey={page.section ?? page.sections[0]!} onChange={(value) => navigate(`/v/${token}/${value}${langQs}`)} items={page.sections.map((value) => ({ key: value, label: tr(SECTION_LABEL[value], isAr), content: null }))} />}

      <main className="mx-auto max-w-3xl px-3 py-4">
        {error === 'failed' && <FailureBanner message={customerReadFailure(isAr)} attempt={attempt} onRetry={retry} onClose={() => setError(null)} />}
        {page.kind === 'unit' && (
          <>
            <h2 className="mb-3 text-lg font-semibold text-chocolate">
              {tr('unit', isAr)} {page.unit.code ?? ''}
            </h2>
            <UnitDetailView unit={page.unit} isAr={isAr} />
          </>
        )}
        {page.kind === 'project' && page.section === 'photos' && page.photos && (
          <PhotosSection photos={page.photos} tracker={tracker} isAr={isAr} />
        )}
        {page.kind === 'project' && page.section === 'videos' && page.videos && (
          <VideosSection videos={page.videos} tracker={tracker} isAr={isAr} />
        )}
        {page.kind === 'project' && page.section === 'brochure' && page.brochure && (
          <BrochureSection brochure={page.brochure} tracker={tracker} isAr={isAr} />
        )}
        {page.kind === 'project' && page.section === 'units' && page.units && (
          <UnitsSection token={token} units={page.units} tracker={tracker} isAr={isAr} />
        )}
        {page.kind === 'project' && page.section === 'location' && page.location && (
          <LocationSection mapsUrl={page.location.maps_url} place={place} tracker={tracker} isAr={isAr} />
        )}
      </main>

      <footer className="py-6 text-center text-xs text-charcoal/50">{companyName}</footer>
    </div>
  );
}
