import { useEffect, useState, useCallback } from 'react';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Num } from '@/components/ui/standard/Num';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Tabs } from '@/components/ui/standard/Tabs';
import '../records.css';
import { useHas } from '@/lib/access/useAccess';
import {
  fetchProjectOverview, fetchProjectContent, fetchProjectMarketers,
  fetchProviderHealth, decideAttribution, fetchCollectionStatus,
  runCollection, retryJob, setAccountCollection, setCollectionPaused, refreshProviderHealthNow,
  fetchProjectAds, fetchAdTimeline, fetchProjectInsights,
  type OverviewData, type ContentRow, type MarketerRow, type ProviderRow, type CollectionStatusData,
  type AdRow, type AdTimelineEvent, type InsightRow,
} from '@/lib/marketing/client';

interface Props { projectId: string }

type SubTab = 'overview' | 'developer' | 'marketer' | 'ads' | 'collection';

const PLATFORM_LABEL: Record<string, string> = {
  tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', snapchat: 'Snapchat', x: 'X', facebook: 'Facebook',
};
const HEALTH_LABEL: Record<string, { ar: string; tone: StatusTone }> = {
  not_configured: { ar: 'غير مُهيّأ', tone: 'quiet' },
  connected: { ar: 'متصل', tone: 'success' },
  auth_failed: { ar: 'فشل المصادقة', tone: 'danger' },
  rate_limited: { ar: 'تجاوز الحد', tone: 'sand' },
  unavailable: { ar: 'غير متاح', tone: 'danger' },
  config_invalid: { ar: 'إعداد غير صالح', tone: 'danger' },
};

/** A date in Riyadh, Latin digits in both languages (B6.1). */
function riyadhDate(iso: string, isAr: boolean): string {
  return new Date(iso).toLocaleDateString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', year: 'numeric' });
}

function timeAgo(iso: string | null, isAr: boolean): string {
  if (!iso) return isAr ? '—' : '—';
  const d = (Date.now() - new Date(iso).getTime()) / 864e5;
  if (d < 1) return isAr ? 'اليوم' : 'today';
  if (d < 30) return isAr ? `قبل ${Math.floor(d)} يوم` : `${Math.floor(d)}d ago`;
  return isAr ? `قبل ${Math.floor(d / 30)} شهر` : `${Math.floor(d / 30)}mo ago`;
}

function Card({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="records-card">
      <Num className="records-card__value">{value}</Num>
      <div className="records-card__label">{label}</div>
      {sub && <div className="records-card__sub">{sub}</div>}
    </div>
  );
}

export default function MarketingTabPane({ projectId }: Props) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const canManage = useHas('marketing', 'competitors.manage');
  const addToast = useAppStore((s) => s.addToast);
  const L = (ar: string, en: string) => (isAr ? ar : en);

  const [sub, setSub] = useState<SubTab>('overview');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [content, setContent] = useState<ContentRow[]>([]);
  const [marketers, setMarketers] = useState<MarketerRow[]>([]);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [status, setStatus] = useState<CollectionStatusData | null>(null);
  const [ads, setAds] = useState<AdRow[]>([]);
  const [adEvents, setAdEvents] = useState<AdTimelineEvent[]>([]);
  const [insights, setInsights] = useState<InsightRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      if (sub === 'overview') setOverview(await fetchProjectOverview(projectId));
      else if (sub === 'developer') setContent((await fetchProjectContent(projectId, 'developer')).rows);
      else if (sub === 'marketer') {
        setMarketers((await fetchProjectMarketers(projectId)).marketers);
        setContent((await fetchProjectContent(projectId, 'marketer')).rows);
      } else if (sub === 'ads') {
        const [a, t, i] = await Promise.all([fetchProjectAds(projectId), fetchAdTimeline(projectId), fetchProjectInsights(projectId)]);
        setAds(a.rows); setAdEvents(t.events); setInsights(i.insights);
      } else if (sub === 'collection') {
        setProviders((await fetchProviderHealth()).providers);
        setStatus(await fetchCollectionStatus(projectId));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setFailures((n) => n + 1);
    } finally { setLoading(false); }
  }, [sub, projectId]);

  useEffect(() => { void load(); }, [load]);

  const TABS: Array<{ id: SubTab; ar: string; en: string }> = [
    { id: 'overview', ar: 'نظرة عامة', en: 'Overview' },
    { id: 'developer', ar: 'المطوّر', en: 'Developer' },
    { id: 'marketer', ar: 'المسوّقون', en: 'Marketers' },
    { id: 'ads', ar: 'الإعلانات المدفوعة', en: 'Paid Ads' },
    { id: 'collection', ar: 'حالة التجميع', en: 'Collection' },
  ];

  const decide = async (id: string, d: 'confirm' | 'reject') => {
    try { await decideAttribution(id, d); addToast(L('تم', 'Done'), 'success'); void load(); }
    catch (e) { addToast(e instanceof Error ? e.message : 'error', 'error'); }
  };
  const act = async (run: () => Promise<unknown>, done: string) => {
    try { await run(); addToast(done, 'success'); void load(); }
    catch (e) { addToast(e instanceof Error ? e.message : 'error', 'error'); }
  };

  const body = (
    <div className="flex flex-col gap-4">
      {error && (
        <FailureBanner
          message={L(`تعذّر تحميل بيانات التسويق: ${error}`, `Could not load the marketing data: ${error}`)}
          attempt={failures}
          onRetry={async () => { await load(); }}
          onClose={() => setError(null)}
        />
      )}
      {loading && <LoadingShapes variant="cards" label={L('جارٍ التحميل…', 'Loading…')} rows={2} />}

      {/* OVERVIEW */}
      {sub === 'overview' && overview && !loading && (
        <>
          <div className="records-cards">
            <Card label={L('منشورات المطوّر', 'Developer posts')} value={overview.developer.posts} sub={L(`${overview.developer.this_month} هذا الشهر`, `${overview.developer.this_month} this month`)} />
            <Card label={L('فيديوهات', 'Videos')} value={overview.developer.videos} />
            <Card label={L('المسوّقون', 'Marketers')} value={overview.competitors.marketers} sub={L(`${overview.competitors.posts} منشور`, `${overview.competitors.posts} posts`)} />
            <Card label={L('بانتظار المراجعة', 'Review queue')} value={overview.review_queue} sub={L('إسناد مبدئي', 'candidate matches')} />
          </div>
          <p className="records-note">
            {L('محتوى غير مملوك لنا — يُجمع من مصادر عامة. تظهر المنصة ووقت التجميع لكل عنصر.',
               'Non-owned content collected from public sources. Source + collection time are shown per item.')}
          </p>
        </>
      )}

      {/* DEVELOPER / MARKETER content grid */}
      {(sub === 'developer' || sub === 'marketer') && !loading && (
        <>
          {sub === 'marketer' && marketers.length > 0 && (
            <div className="records-plain-table">
              <table>
                <thead><tr>
                  <th>{L('المسوّق', 'Marketer')}</th>
                  <th>{L('منشورات', 'Posts')}</th>
                  <th>{L('فيديو', 'Videos')}</th>
                  <th>{L('صور', 'Images')}</th>
                  <th>{L('آخر نشاط', 'Recent')}</th>
                </tr></thead>
                <tbody>
                  {marketers.map((m) => (
                    <tr key={m.org.id}>
                      <td><strong>{isAr ? m.org.name_ar : m.org.name_en}</strong> <span className="records-card__meta">({m.org.org_type})</span></td>
                      <td><Num>{m.posts}</Num></td>
                      <td><Num>{m.videos}</Num></td>
                      <td><Num>{m.images}</Num></td>
                      <td>{timeAgo(m.last, isAr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ContentGrid rows={content} isAr={isAr} canManage={canManage} onDecide={(id, d) => { void decide(id, d); }} L={L} timeAgo={timeAgo} />
          {content.length === 0 && <p className="records-note">{L('لا يوجد محتوى مُسند بعد.', 'No attributed content yet.')}</p>}
        </>
      )}

      {/* PAID ADS */}
      {sub === 'ads' && !loading && (
        <PaidAdsView ads={ads} events={adEvents} insights={insights} isAr={isAr} canManage={canManage} L={L} timeAgo={timeAgo}
          onDecide={(id, d) => { void decide(id, d); }} />
      )}

      {/* COLLECTION STATUS */}
      {sub === 'collection' && !loading && (
        <div className="flex flex-col gap-4">
          {/* provider health */}
          <section aria-label={L('صحة المزوّدين', 'Provider health')}>
            <div className="records-tools" style={{ justifyContent: 'space-between' }}>
              <h3 className="records-h3">{L('صحة المزوّدين', 'Provider health')}</h3>
              {canManage && (
                <Button tone="quiet" onClick={async () => { try { setProviders((await refreshProviderHealthNow()).providers); addToast(L('تم الفحص', 'Checked'), 'success'); } catch (e) { addToast(e instanceof Error ? e.message : 'error', 'error'); } }}>
                  {L('إعادة الفحص', 'Re-check')}
                </Button>
              )}
            </div>
            <div className="records-cards">
              {providers.map((p) => {
                const h = HEALTH_LABEL[p.health_status] ?? { ar: p.health_status, tone: 'quiet' as StatusTone };
                return (
                  <div key={p.provider_key} className="records-card">
                    <div className="records-tools" style={{ justifyContent: 'space-between' }}>
                      <span className="records-card__label">{p.display_name}</span>
                      <StatusChip tone={h.tone}>{isAr ? h.ar : p.health_status}</StatusChip>
                    </div>
                    {p.health_detail && <div className="records-card__meta">{p.health_detail}</div>}
                    <div className="records-card__meta">{L('آخر فحص:', 'Checked:')} {timeAgo(p.last_checked_at, isAr)}</div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* per-account collection status */}
          <section aria-label={L('حالة التجميع لكل حساب', 'Per-account collection')}>
            <h3 className="records-h3">{L('حالة التجميع لكل حساب', 'Per-account collection')}</h3>
            {status && <AccountStatusTable status={status} isAr={isAr} canManage={canManage} L={L} timeAgo={timeAgo}
              onRun={(acc, prov) => { void act(() => runCollection(acc, prov), L('تم جدولة التجميع', 'Collection queued')); }}
              onRetry={(jid) => { void act(() => retryJob(jid), L('تمت إعادة المحاولة', 'Retried')); }}
              onToggle={(acc, en) => { void act(() => setAccountCollection(acc, en), L('تم', 'Done')); }}
            />}
            {canManage && (
              <div className="records-tools mt-3">
                <span className="records-note">{L('المفتاح العام للتجميع:', 'Global collection switch:')}</span>
                <Button tone="quiet" onClick={async () => { try { await setCollectionPaused(false); addToast(L('تم التفعيل', 'Resumed'), 'success'); } catch (e) { addToast(e instanceof Error ? e.message : 'error', 'error'); } }}>{L('تفعيل', 'Resume')}</Button>
                <Button tone="quiet" onClick={async () => { try { await setCollectionPaused(true); addToast(L('تم الإيقاف', 'Paused'), 'success'); } catch (e) { addToast(e instanceof Error ? e.message : 'error', 'error'); } }}>{L('إيقاف', 'Pause')}</Button>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );

  return (
    <Tabs
      label={L('أقسام التسويق', 'Marketing sections')}
      items={TABS.map((tb) => ({ key: tb.id, label: isAr ? tb.ar : tb.en, content: tb.id === sub ? body : null }))}
      selectedKey={sub}
      onChange={(key) => setSub(key as SubTab)}
    />
  );
}

function ContentGrid({ rows, isAr, canManage, onDecide, L, timeAgo: ago }: {
  rows: ContentRow[]; isAr: boolean; canManage: boolean;
  onDecide: (id: string, d: 'confirm' | 'reject') => void;
  L: (ar: string, en: string) => string; timeAgo: (iso: string | null, isAr: boolean) => string;
}) {
  return (
    <div className="records-cards">
      {rows.map((r) => {
        const p = r.mkt_content_posts;
        const org = p.mkt_organizations;
        const views = p.engagement?.views;
        const platform = PLATFORM_LABEL[p.platform] ?? p.platform;
        return (
          <div key={r.id} className="records-card records-card--media">
            <a href={p.post_url ?? '#'} target="_blank" rel="noreferrer" className="records-card__thumb" aria-label={L(`فتح المنشور على ${platform}`, `Open the post on ${platform}`)}>
              {p.thumbnail_ref
                ? <img src={p.thumbnail_ref} alt="" loading="lazy" />
                : <span>{platform}</span>}
            </a>
            <div className="records-card__body">
              <div className="records-chiprow">
                <StatusChip tone="sand">{platform}</StatusChip>
                {org && <span className="records-card__meta truncate">{isAr ? org.name_ar : org.name_en}</span>}
                {org && <span className="records-card__meta">{org.org_type === 'developer' ? L('مطوّر', 'developer') : L('مسوّق', 'marketer')}</span>}
              </div>
              {p.caption && <div className="records-card__caption" dir="rtl">{p.caption}</div>}
              <div className="records-card__meta records-chiprow">
                {typeof views === 'number' && <span><Num>{views.toLocaleString('en-US')}</Num> {L('مشاهدة', 'views')}</span>}
                {p.published_at && <span>{riyadhDate(p.published_at, isAr)}</span>}
              </div>
              <div className="records-card__meta records-chiprow">
                {p.post_url && <a href={p.post_url} target="_blank" rel="noreferrer" className="records-a">{L('الأصل', 'source')}</a>}
                <span>· {L('جُمع', 'synced')} {ago(p.last_seen_at, isAr)}</span>
                <span>· {p.first_provider}</span>
              </div>
              <div className="records-chiprow">
                {r.review_status === 'candidate'
                  ? <StatusChip tone="sand">{L('مبدئي', 'candidate')} · <Num>{Math.round((r.confidence ?? 0) * 100)}%</Num></StatusChip>
                  : r.review_status === 'confirmed'
                    ? <StatusChip tone="success">{L('مؤكَّد', 'confirmed')}</StatusChip>
                    : <StatusChip tone="quiet">{L('مقبول تلقائيًا', 'auto')} · <Num>{Math.round((r.confidence ?? 0) * 100)}%</Num></StatusChip>}
                {r.evidence?.matched && <span className="records-card__meta" title={r.evidence.snippet ?? ''}>«{r.evidence.matched}»</span>}
              </div>
              {canManage && r.review_status === 'candidate' && (
                <div className="records-card__actions">
                  <Button tone="secondary" onClick={() => onDecide(r.id, 'confirm')}>{L('تأكيد', 'Confirm')}</Button>
                  <Button tone="quiet" onClick={() => onDecide(r.id, 'reject')}>{L('رفض', 'Reject')}</Button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function AccountStatusTable({ status, isAr, canManage, L, timeAgo: ago, onRun, onRetry, onToggle }: {
  status: CollectionStatusData; isAr: boolean; canManage: boolean;
  L: (ar: string, en: string) => string; timeAgo: (iso: string | null, isAr: boolean) => string;
  onRun: (accountId: string, provider: string) => void;
  onRetry: (jobId: string) => void;
  onToggle: (accountId: string, enabled: boolean) => void;
}) {
  // flatten accounts across linked orgs
  const accounts = status.links.flatMap((l) =>
    (l.mkt_organizations?.mkt_social_accounts ?? []).map((a) => ({ ...a, org: l.mkt_organizations })));
  const runsByAcct = new Map<string, CollectionStatusData['runs']>();
  for (const r of status.runs) {
    if (!r.source_account_id) continue;
    const arr = runsByAcct.get(r.source_account_id) ?? []; arr.push(r); runsByAcct.set(r.source_account_id, arr);
  }
  const jobsByAcct = new Map<string, CollectionStatusData['jobs']>();
  for (const j of status.jobs) {
    if (!j.social_account_id) continue;
    const arr = jobsByAcct.get(j.social_account_id) ?? []; arr.push(j); jobsByAcct.set(j.social_account_id, arr);
  }
  if (accounts.length === 0) return <p className="records-note">{L('لا توجد حسابات مرتبطة بهذا المشروع بعد.', 'No accounts linked to this project yet.')}</p>;

  return (
    <div className="records-plain-table">
      <table>
        <thead><tr>
          <th>{L('الحساب', 'Account')}</th>
          <th>{L('المزوّد', 'Provider')}</th>
          <th>{L('الحالة', 'Health')}</th>
          <th>{L('آخر نجاح', 'Last success')}</th>
          <th>{L('آخر فشل', 'Last fail')}</th>
          <th>{L('العناصر (استلام/إدراج/تحديث/تخطّي)', 'Items (rcv/ins/upd/skip)')}</th>
          <th>{L('التالي', 'Next')}</th>
          {canManage && <th>{L('إجراءات', 'Actions')}</th>}
        </tr></thead>
        <tbody>
          {accounts.map((a) => {
            const runs = (runsByAcct.get(a.id) ?? []);
            const lastOk = runs.find((r) => r.status === 'succeeded' || r.status === 'partial');
            const lastFail = runs.find((r) => r.status === 'failed');
            const jobs = jobsByAcct.get(a.id) ?? [];
            const failedJob = jobs.find((j) => j.status === 'failed');
            const queued = jobs.find((j) => j.status === 'queued' || j.status === 'running');
            return (
              <tr key={a.id}>
                <td><strong>@{a.handle}</strong><div className="records-card__meta">{a.platform}</div></td>
                <td>{a.provider ?? '—'}</td>
                <td>
                  <StatusChip tone={a.scrape_status === 'ok' ? 'success' : a.scrape_status === 'idle' ? 'quiet' : 'danger'}>{a.scrape_status}</StatusChip>
                  {!a.collection_enabled && <div className="records-card__meta">{L('التجميع موقوف', 'collection off')}</div>}
                </td>
                <td>{ago(lastOk?.started_at ?? null, isAr)}</td>
                <td className={lastFail ? 'records-subtable__formula--error' : undefined}>{lastFail ? ago(lastFail.started_at, isAr) : '—'}</td>
                <td><Num>{lastOk ? `${lastOk.items_received}/${lastOk.items_inserted}/${lastOk.items_updated}/${lastOk.items_skipped}` : '—'}</Num>
                  {(lastFail?.errors?.length || failedJob?.error_message) ? <div className="records-subtable__formula--error truncate" style={{ maxWidth: 180 }}>{failedJob?.error_message ?? JSON.stringify(lastFail?.errors?.[0])}</div> : null}
                </td>
                <td>{queued ? `${queued.kind} · ${queued.status}` : (a.collection_enabled ? ago(a.last_incremental_at, isAr) : '—')}</td>
                {canManage && (
                  <td>
                    <div className="flex flex-col gap-1 items-start">
                      <Button tone="secondary" onClick={() => onRun(a.id, a.provider ?? 'browserbase')}>{L('تجميع الآن', 'Run now')}</Button>
                      {failedJob && <Button tone="quiet" onClick={() => onRetry(failedJob.id)}>{L('أعد المحاولة', 'Retry')}</Button>}
                      <Button tone="quiet" onClick={() => onToggle(a.id, !a.collection_enabled)}>{a.collection_enabled ? L('إيقاف', 'Disable') : L('تفعيل', 'Enable')}</Button>
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const CHANGE_LABEL: Record<string, { ar: string; en: string; tone: StatusTone }> = {
  new: { ar: 'إعلان جديد', en: 'New ad', tone: 'success' },
  removed: { ar: 'أُزيل', en: 'Removed', tone: 'danger' },
  creative_change: { ar: 'تغيير التصميم', en: 'Creative changed', tone: 'sand' },
  cta_change: { ar: 'تغيير CTA', en: 'CTA changed', tone: 'sand' },
  landing_change: { ar: 'تغيير الرابط', en: 'Landing changed', tone: 'sand' },
  status_change: { ar: 'تغيير الحالة', en: 'Status changed', tone: 'quiet' },
  text_change: { ar: 'تغيير النص', en: 'Text changed', tone: 'sand' },
};

const INSIGHT_SEV: Record<string, StatusTone> = { info: 'quiet', opportunity: 'success', warning: 'sand' };

function PaidAdsView({ ads, events, insights, isAr, canManage, L, timeAgo: ago, onDecide }: {
  ads: AdRow[]; events: AdTimelineEvent[]; insights: InsightRow[]; isAr: boolean; canManage: boolean;
  L: (ar: string, en: string) => string; timeAgo: (iso: string | null, isAr: boolean) => string;
  onDecide: (attributionId: string, decision: 'confirm' | 'reject') => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <p className="records-note">
        {L('إعلانات ميتا العامة (مكتبة الإعلانات) — تغطية أفضل جهد. لا نعرض الإنفاق أو مقاييس خاصة (غير متاحة).',
           'Public Meta ads (Ad Library) — best-effort coverage. No spend or private metrics (unavailable).')}
      </p>

      {/* INTELLIGENCE (deterministic, generated events) */}
      {insights.length > 0 && (
        <section aria-label={L('استخبارات', 'Intelligence')}>
          <h3 className="records-h3">{L('استخبارات', 'Intelligence')}</h3>
          <div className="records-cards">
            {insights.slice(0, 8).map((i) => (
              <div key={i.id} className="records-card">
                <StatusChip tone={INSIGHT_SEV[i.severity] ?? 'quiet'}>{i.kind}</StatusChip>
                <div className="records-card__label truncate" dir="rtl">{i.title}</div>
                {i.body && <div className="records-card__meta truncate" dir="rtl">{i.body}</div>}
                <div className="records-card__meta">{ago(i.generated_at, isAr)}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* CHANGE TIMELINE — competitor campaign activity over time */}
      {events.length > 0 && (
        <section aria-label={L('سجل نشاط الإعلانات', 'Ad activity timeline')}>
          <h3 className="records-h3">{L('سجل نشاط الإعلانات', 'Ad activity timeline')}</h3>
          <div className="records-timeline">
            {events.map((e, i) => {
              const c = CHANGE_LABEL[e.change_type] ?? { ar: e.change_type, en: e.change_type, tone: 'quiet' as StatusTone };
              return (
                <div key={i} className="records-timeline__row">
                  <StatusChip tone={c.tone}>{isAr ? c.ar : c.en}</StatusChip>
                  <span className="records-timeline__who">{e.mkt_paid_ads?.advertiser_name}</span>
                  <span className="records-card__meta">{ago(e.observed_at, isAr)}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* AD CARDS */}
      {ads.length === 0
        ? <p className="records-note">{L('لا توجد إعلانات مُسندة لهذا المشروع بعد.', 'No ads attributed to this project yet.')}</p>
        : (
          <div className="records-cards">
            {ads.map((r) => {
              const a = r.mkt_paid_ads; const org = a.mkt_organizations;
              return (
                <div key={r.id} className="records-card records-card--media">
                  <div className="records-card__thumb records-card__thumb--wide">
                    {a.creative_media_ref
                      ? (a.creative_type === 'video'
                          ? <video src={a.creative_media_ref} controls preload="metadata" aria-label={a.headline ?? L('تصميم الإعلان', 'Ad creative')} />
                          : <img src={a.creative_media_ref} alt="" />)
                      : <span>{L('بدون تصميم', 'no creative')}</span>}
                  </div>
                  <div className="records-card__body">
                    <div className="records-chiprow">
                      <StatusChip tone={a.is_active ? 'success' : 'quiet'}>{a.is_active ? L('نشط', 'active') : L('متوقف', 'inactive')}</StatusChip>
                      {org && <span className="records-card__meta truncate">{isAr ? org.name_ar : org.name_en}</span>}
                    </div>
                    {a.headline && <div className="records-card__label" dir="rtl">{a.headline}</div>}
                    {a.body && <div className="records-card__caption" dir="rtl">{a.body}</div>}
                    <div className="records-chiprow">
                      {a.cta && <StatusChip tone="sand">{a.cta}</StatusChip>}
                      {a.landing_url && <a href={a.landing_url} target="_blank" rel="noreferrer" className="records-a">{L('الوجهة', 'landing')}</a>}
                    </div>
                    <div className="records-card__meta">
                      {L('أول ظهور', 'first')} {ago(a.first_seen_at, isAr)} · {L('آخر', 'last')} {ago(a.last_seen_at, isAr)} · {a.providers?.[0]}
                    </div>
                    <div className="records-chiprow">
                      {r.review_status === 'candidate'
                        ? <StatusChip tone="sand">{L('إسناد مبدئي', 'candidate')} · <Num>{Math.round((r.confidence ?? 0) * 100)}%</Num></StatusChip>
                        : <StatusChip tone="success">{r.review_status === 'confirmed' ? L('مؤكَّد', 'confirmed') : L('تلقائي', 'auto')}</StatusChip>}
                    </div>
                    {canManage && r.review_status === 'candidate' && (
                      <div className="records-card__actions">
                        <Button tone="secondary" onClick={() => onDecide(r.id, 'confirm')}>{L('تأكيد', 'Confirm')}</Button>
                        <Button tone="quiet" onClick={() => onDecide(r.id, 'reject')}>{L('رفض', 'Reject')}</Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
    </div>
  );
}
