import { Num } from '@/components/ui/standard/format';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useBrokerPortalApi } from './lib/apiContext';
import { TextField } from '@/components/ui/standard/Field';
import { Button } from '@/components/ui/standard/Button';
import { Tabs } from '@/components/ui/standard/Tabs';
import { StandardLanguageProvider } from '@/components/ui/standard/language';
import { customerStandardStyle, useCustomerTheme, customerReadFailure, useCustomerFence } from '../public/CustomerStandard';
/**
 * /brokers/:token — public broker portal (no login).
 *
 * One developer's full sales kit for outside brokers: every project with its
 * units, floor plans, payment plans, photos, videos, marketing library and
 * brochures. Data comes from the anonymous /api/broker-portal endpoint, which
 * resolves the token against `broker_portals` and returns a whitelisted,
 * signed-URL projection (see api/broker-portal.ts).
 *
 * URL state (so a broker can share a deep link with a client):
 *   ?p=<projectId>&tab=<tab>&u=<unitId>&lang=en
 * Arabic is the default language; the page keeps its own language (it does
 * not touch the logged-in app's stored preference).
 */

import { companyLogoUrl, useCompanyProfile } from '@/lib/companyProfile/client';
import { companyDisplayName } from '@/lib/companyProfile/format';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Building2, CheckCircle2, Globe, MapPin, Phone, Send } from 'lucide-react';
import {
  type PortalOverview, type PortalProjectCard, type PortalProjectDetail,
} from './lib/api';
import { bi, fmtMoneyShort, fmtNum, fmtRange, makeT } from './lib/i18n';
import ProjectView, { type TabKey } from './components/ProjectView';
import LibraryView from './components/LibraryView';
import SendToClientModal from './components/SendToClientModal';
import { onFlash, type FlashMsg } from './lib/flash';

const TABS: TabKey[] = ['overview', 'units', 'plans', 'photos', 'videos', 'library', 'documents'];

type Good<T> = { data: T; at: number };
type Load<T> = ({ phase: 'loading'; previous?: Good<T> } | { phase: 'ready'; data: T; at: number } | { phase: 'not-found' } | { phase: 'error'; message: string; previous?: Good<T> });
const lastGood = <T,>(state: Load<T>): Good<T> | undefined => state.phase === 'ready' ? { data: state.data, at: state.at } : 'previous' in state ? state.previous : undefined;
const unavailable = (reason: unknown) => [401, 403, 404].includes(Number((reason as { status?: unknown })?.status));

/** Signed media URLs live 6 h server-side; refresh a bit before that. */
const STALE_MS = 5 * 60 * 60 * 1000;

export default function BrokerPortalPage() {
  const { token = '' } = useParams<{ token: string }>();
  const [params] = useSearchParams();
  return <StandardLanguageProvider language={params.get('lang') === 'en' ? 'en' : 'ar'}><BrokerPortalForToken key={token} token={token} /></StandardLanguageProvider>;
}
function BrokerPortalForToken({ token }: { token: string }) {
  const { fetchPortalOverview, fetchPortalProject } = useBrokerPortalApi();
  const current = useCustomerFence(token);
  const [params, setParams] = useSearchParams();
  const isAr = params.get('lang') !== 'en';
  const t = makeT(isAr);
  const company = useCompanyProfile();
  useCustomerTheme(company);
  const brand = companyDisplayName(company, isAr ? 'ar' : 'en');
  const logo = companyLogoUrl(company);
  const projectId = params.get('p');
  const tabParam = params.get('tab') as TabKey | null;
  const tab: TabKey = tabParam && TABS.includes(tabParam) ? tabParam : (params.get('u') ? 'units' : 'overview');

  const [overview, setOverview] = useState<Load<PortalOverview>>({ phase: 'loading' });
  const [detail, setDetail] = useState<Load<PortalProjectDetail>>({ phase: 'loading' });
  const [query, setQuery] = useState('');
  const [sendFor, setSendFor] = useState<PortalProjectCard | null>(null);
  const view: 'projects' | 'library' = params.get('view') === 'library' ? 'library' : 'projects';
  const detailCache = useRef(new Map<string, { data: PortalProjectDetail; at: number }>());
  const overviewTicket = useRef(0), detailTicket = useRef(0), latestProject = useRef(projectId); latestProject.current = projectId;
  const detailTargetRef = useRef<string | null>(null), [detailTarget, setDetailTarget] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dir = isAr ? 'rtl' : 'ltr';
    document.documentElement.lang = isAr ? 'ar' : 'en';
  }, [isAr]);

  const loadOverview = useCallback(async () => {
    const ticket = ++overviewTicket.current;
    if (!token) { setOverview({ phase: 'not-found' }); return true; }
    setOverview((old) => ({ phase: 'loading', previous: lastGood(old) }));
    try {
      const data = await fetchPortalOverview(token);
      if (!current() || overviewTicket.current !== ticket) return false;
      setOverview({ phase: 'ready', data, at: Date.now() }); return true;
    } catch (reason) {
      if (!current() || overviewTicket.current !== ticket) return false;
      setOverview((old) => unavailable(reason) ? { phase: 'not-found' } : { phase: 'error', message: customerReadFailure(isAr), previous: lastGood(old) }); return false;
    }
  }, [token, isAr, current]);
  useEffect(() => { void loadOverview(); return () => { overviewTicket.current += 1; }; }, [loadOverview]);

  const loadDetail = useCallback(async (id: string, force = false) => {
    const ticket = ++detailTicket.current;
    const same = detailTargetRef.current === id; detailTargetRef.current = id; setDetailTarget(id);
    const cached = detailCache.current.get(id);
    if (cached && !force && Date.now() - cached.at < STALE_MS) { if (current() && latestProject.current === id) setDetail({ phase: 'ready', data: cached.data, at: cached.at }); return true; }
    setDetail((old) => ({ phase: 'loading', previous: same ? lastGood(old) : undefined }));
    try {
      const data = await fetchPortalProject(token, id);
      if (!current() || detailTicket.current !== ticket || latestProject.current !== id) return false;
      const at = Date.now(); detailCache.current.set(id, { data, at }); setDetail({ phase: 'ready', data, at }); return true;
    } catch (reason) {
      if (!current() || detailTicket.current !== ticket || latestProject.current !== id) return false;
      if (unavailable(reason)) detailCache.current.delete(id);
      setDetail((old) => unavailable(reason) ? { phase: 'not-found' } : { phase: 'error', message: customerReadFailure(isAr), previous: same ? lastGood(old) : undefined }); return false;
    }
  }, [token, isAr, current]);
  useEffect(() => { if (projectId) void loadDetail(projectId); return () => { detailTicket.current += 1; }; }, [projectId, loadDetail]);

  // A tab left open past the signed-URL lifetime re-fetches on focus.
  useEffect(() => {
    const onFocus = () => {
      if (overview.phase === 'ready' && Date.now() - overview.at > STALE_MS) loadOverview();
      if (projectId && detail.phase === 'ready' && Date.now() - detail.at > STALE_MS) loadDetail(projectId, true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [overview, detail, projectId, loadOverview, loadDetail]);

  const update = (patch: Record<string, string | null>, push = true) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v == null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: !push });
  };

  const openProject = (id: string) => {
    update({ p: id, tab: null, u: null });
    window.scrollTo({ top: 0 });
  };

  const data = lastGood(overview)?.data ?? null;
  const projectDetail = detailTarget === projectId ? lastGood(detail)?.data ?? null : null;
  const title = data ? (isAr ? data.portal.title_ar : data.portal.title_en) || data.developer.name : '';
  // «مكتبة الرمز» / "Al-Ramz Library" — the English name comes from the portal
  // title with its "… Real Estate Projects" tail removed.
  const libraryTitle = data
    ? isAr
      ? `${t('libraryOf')} ${data.developer.name}`
      : `${(data.portal.title_en ?? data.developer.name).replace(/\s*(real estate)?\s*projects?\s*$/i, '').trim()} ${t('libraryOf')}`
    : t('libraryOf');

  useEffect(() => {
    const projName = detail.phase === 'ready' && projectId ? detail.data.project.name : null;
    document.title = [projName, title, t('portalName')].filter(Boolean).join(' · ');
  }, [title, detail, projectId, t]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    if (!q) return data.projects;
    return data.projects.filter((p) =>
      [p.name, p.location.district?.ar, p.location.district?.en, p.location.city?.ar, p.location.city?.en]
        .some((s) => s?.toLowerCase().includes(q)),
    );
  }, [data, query]);

  const totals = useMemo(() => {
    const ps = data?.projects ?? [];
    return {
      projects: ps.length,
      units: ps.reduce((a, p) => a + p.unit_count, 0),
      available: ps.reduce((a, p) => a + p.available_units, 0),
    };
  }, [data]);


  return (
    <div className="customer-standard min-h-screen bg-cream-light text-charcoal overflow-x-hidden" style={customerStandardStyle(company)}>
      {/* Top bar */}
      <header className="bg-white/90 backdrop-blur-sm border-b border-sand/40">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {logo && <img src={logo} alt="" className="w-9 h-9 object-contain shrink-0" />}
            <div className="min-w-0">
              <div className="text-sm font-bold text-chocolate truncate">{title || brand}</div>
              <div className="text-[11px] text-charcoal/50 truncate">{[t('portalName'), brand].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
          <Button tone="secondary" onClick={() => update({ lang: isAr ? 'en' : null }, false)} icon={<Globe size={20} />}>{isAr ? 'English' : 'العربية'}</Button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 sm:py-8">
        {(!data || (!projectId && view === 'library') || (projectId && !projectDetail)) && <h1 className="standard-visually-hidden">{title || brand || t('portalName')}</h1>}
        {overview.phase === 'loading' && !data && <Centered><LoadingShapes variant="cards" /></Centered>}
        {overview.phase === 'not-found' && <Message title={t('notFoundTitle')} body={t('notFoundBody')} />}
        {overview.phase === 'error' && <Message title={t('errorTitle')} body={overview.message} onRetry={async () => { if (!await loadOverview()) throw new Error(customerReadFailure(isAr)); }} retryLabel={t('retry')} />}

        {data && !projectId && (
          <Tabs label={t('portalName')} selectedKey={view} onChange={(key) => update({ view: key === 'library' ? 'library' : null })} items={[{ key: 'projects', label: t('projects'), content: null }, { key: 'library', label: libraryTitle, content: null }]} />
        )}

        {data && !projectId && view === 'library' && <LibraryView token={token} isAr={isAr} title={libraryTitle} />}

        {data && !projectId && view === 'projects' && (
          <div className="space-y-8">
            {/* Developer hero */}
            <section className="relative overflow-hidden rounded-3xl bg-chocolate text-white px-6 sm:px-10 py-10 sm:py-14 shadow-xl">
              {logo && <img src={logo} alt="" className="absolute -bottom-10 -inset-e-10 w-64 opacity-[0.07] pointer-events-none" />}
              <div className="relative max-w-3xl">
                <div className="text-copper-200 text-sm font-bold mb-2">{t('portalName')}</div>
                <h1 className="text-3xl sm:text-5xl font-bold leading-tight">{title}</h1>
                <p className="mt-4 text-white/80 leading-8 text-[15px]">{t('intro')}</p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Stat label={t('projects')} value={fmtNum(totals.projects)} />
                  <Stat label={t('totalUnits')} value={fmtNum(totals.units)} />
                  <Stat label={t('available')} value={fmtNum(totals.available)} />
                </div>
                {(data.developer.phone || data.developer.website) && (
                  <div className="mt-6 flex flex-wrap gap-2 text-sm">
                    {data.developer.phone && (
                      <a href={`tel:${data.developer.phone.replace(/\s/g, '')}`} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
                        <Phone size={14} /> <span dir="ltr">{data.developer.phone}</span>
                      </a>
                    )}
                    {data.developer.website && (
                      <a href={data.developer.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
                        <Globe size={14} /> {t('website')}
                      </a>
                    )}
                  </div>
                )}
              </div>
            </section>

            <section>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <h2 className="text-2xl font-bold text-chocolate">{t('projects')}</h2>
                <TextField label={t('searchProjects')} type="search" value={query} onChange={setQuery} />
              </div>
              {filtered.length === 0 ? (
                <Message title={t('noResults')} body="" />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filtered.map((p) => (
                    <ProjectCard key={p.id} p={p} isAr={isAr} onOpen={() => openProject(p.id)} onSend={() => setSendFor(p)} />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {data && projectId && (
          <>
            {(detailTarget !== projectId || detail.phase === 'loading') && !projectDetail && <Centered><LoadingShapes variant="cards" /></Centered>}
            {detail.phase === 'not-found' && <Message title={t('notFoundTitle')} body="" onRetry={() => update({ p: null, tab: null, u: null })} retryLabel={t('back')} />}
            {detail.phase === 'error' && <Message title={t('errorTitle')} body={detail.message} onRetry={async () => { if (!await loadDetail(projectId, true)) throw new Error(customerReadFailure(isAr)); }} retryLabel={t('retry')} />}
            {projectDetail && (
              <ProjectView
                key={projectId}
                token={token}
                canSend={data.can_send}
                detail={projectDetail}
                isAr={isAr}
                onBack={() => update({ p: null, tab: null, u: null })}
                tab={tab}
                onTab={(k) => update({ tab: k === 'overview' ? null : k, u: null }, false)}
                initialUnitId={params.get('u')}
              />
            )}
          </>
        )}
      </main>

      {sendFor && data && (
        <SendToClientModal
          key={`${token}:${sendFor.id}`} token={token}
          projectId={sendFor.id}
          projectName={sendFor.name}
          isAr={isAr}
          canSend={data.can_send}
          brochures={[]}
          onClose={() => setSendFor(null)}
        />
      )}
      <FlashHost />

      <footer className="border-t border-sand/40 mt-10">
        <div className="max-w-7xl mx-auto px-4 py-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-charcoal/55">
          <div className="inline-flex items-center gap-2">
            {logo && <img src={logo} alt="" className="w-5 h-5 object-contain" />}
            {brand}
          </div>
          <div>{t('lastUpdated')}</div>
        </div>
      </footer>
    </div>
  );
}

function ProjectCard({ p, isAr, onOpen, onSend }: { p: PortalProjectCard; isAr: boolean; onOpen: () => void; onSend: () => void }) {
  const t = makeT(isAr);
  const place = [bi(p.location.district, isAr), bi(p.location.city, isAr)].filter(Boolean).join(isAr ? '، ' : ', ');
  const from = p.available_price_range?.min ?? p.available_price_range?.max ?? null;
  const area = fmtRange(p.available_area_range, (n) => `${fmtNum(n)} ${t('m2')}`);
  const hasUnits = p.unit_count > 0;
  return (
    <div className="group rounded-3xl overflow-hidden bg-white border border-sand/50 hover:shadow-xl hover:-translate-y-0.5 transition flex flex-col">
    <button type="button" onClick={onOpen} className="text-start flex-1 flex flex-col">
      <div className="relative w-full aspect-3/2 bg-linear-to-br from-chocolate to-copper overflow-hidden">
        {p.cover ? (
          <img src={p.cover} alt={p.name} loading="lazy" className="w-full h-full object-cover group-hover:scale-105 transition duration-500" />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Building2 size={48} className="text-white/30" />
          </div>
        )}
        <div className="absolute top-3 inset-s-3 flex flex-wrap gap-1.5">
          {p.status && <span className="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-sm text-white text-[11px] font-bold">{bi(p.status, isAr)}</span>}
        </div>
        {hasUnits && (
          <div className={`absolute bottom-3 inset-e-3 px-2.5 py-1 rounded-full text-[11px] font-bold ${p.available_units > 0 ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>
            {p.available_units > 0 ? `${fmtNum(p.available_units)} ${t('availableUnits')}` : t('soldOut')}
          </div>
        )}
      </div>
      <div className="p-4 flex-1 flex flex-col gap-2">
        <div className="text-xl font-bold text-chocolate leading-snug">{p.name}</div>
        {place && <div className="inline-flex items-center gap-1 text-sm text-charcoal/60"><MapPin size={14} /> {place}</div>}
        <div className="flex flex-wrap gap-1.5">
          {p.unit_types.map((u) => (
            <span key={u.ar} className="px-2 py-0.5 rounded-full bg-cream border border-sand/50 text-[11px] text-charcoal">{bi(u, isAr)}</span>
          ))}
        </div>
        <div className="mt-auto pt-3 flex items-end justify-between gap-2 border-t border-sand/30">
          <div>
            <div className="text-[11px] text-charcoal/50">{from != null ? t('from') : ''}</div>
            <div className="text-lg font-bold text-copper">{from != null ? <Num>{fmtMoneyShort(from, isAr)}</Num> : (hasUnits ? '—' : t('comingSoon'))}</div>
          </div>
          {area && <div className="text-xs text-charcoal/60">{area}</div>}
        </div>
      </div>
    </button>
    {hasUnits && (
      <div className="px-4 pb-4">
        <Button tone="secondary" fullWidth onClick={onSend} icon={<Send size={20} />}>{t('sendShort')}</Button>
      </div>
    )}
    </div>
  );
}

function FlashHost() {
  const [msgs, setMsgs] = useState<FlashMsg[]>([]);
  useEffect(() => onFlash((m) => {
    setMsgs((prev) => [...prev, m]);
    window.setTimeout(() => setMsgs((prev) => prev.filter((x) => x.id !== m.id)), 2600);
  }), []);
  if (!msgs.length) return null;
  return (
    <div className="fixed bottom-4 inset-x-0 z-90 flex flex-col items-center gap-2 px-4 pointer-events-none">
      {msgs.map((m) => (
        <div
          key={m.id}
          className={`pointer-events-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-xl shadow-lg text-sm font-bold ${
            m.kind === 'ok' ? 'bg-chocolate text-white' : 'bg-rose-600 text-white'
          }`}
        >
          {m.kind === 'ok' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />} {m.text}
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-2.5 rounded-2xl bg-white/10 backdrop-blur-sm">
      <div className="text-2xl font-bold leading-none">{value}</div>
      <div className="text-xs text-white/70 mt-1">{label}</div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="py-32 flex items-center justify-center">{children}</div>;
}

function Message({ title, body, onRetry, retryLabel }: { title: string; body: string; onRetry?: () => void | Promise<void>; retryLabel?: string }) {
  if (onRetry) return <FailureBanner placement="in-place" message={`${title}. ${body}`} attempt={1} onRetry={onRetry} retryLabel={retryLabel} />;
  return (
    <div className="max-w-md mx-auto my-16 text-center rounded-3xl bg-white border border-sand/50 p-8">
      <AlertTriangle className="mx-auto text-copper" size={32} />
      <h2 className="mt-3 text-xl font-bold text-chocolate">{title}</h2>
      {body && <p className="mt-2 text-sm text-charcoal/60 leading-7">{body}</p>}
      {onRetry && (
        <div className="customer-controls mt-5"><Button tone="secondary" onClick={onRetry}>{retryLabel}</Button></div>
      )}
    </div>
  );
}
