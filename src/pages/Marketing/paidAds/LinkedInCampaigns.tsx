import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import {
  linkedinAdsApi, LinkedinRequestError, type CreateLinkedinCampaignInput, type LinkedinAdsApi,
  type LinkedinCampaign, type LinkedinCampaignsView, type LinkedinLocation,
} from '@/lib/linkedinAds/client';
import { linkedinAdsErrorText } from '@/lib/linkedinAds/errors';
import { planApi, type PlanApi, type WalletSummary } from '@/pages/Settings/Plan/planApi';
import { ErrorNotice, Status, StudioEmpty, useStudio } from '../StudioWorkspace';
import { Field, Modal } from '../StudioForms';
import { formats } from '../StudioMetaNumbers';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { formatDate } from '@/components/ui/standard/dates';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import FeeNotice from './FeeNotice';
import { exactGoogleHoldAmount } from './GoogleCampaigns';

/** Riyadh has no daylight saving time: a Riyadh wall time is UTC+03:00. */
export function riyadhWallTimeMs(value: string): number | null {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const parsed = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4] ?? '00'}+03:00`);
  return Number.isFinite(parsed) && new Date(Date.parse(`${match[1]}T00:00:00Z`)).toISOString().slice(0, 10) === match[1] ? parsed : null;
}

/** A LinkedIn Page post: its URN, or a linkedin.com/feed/update/{urn} link (the server checks the same). */
export function linkedinPostUrn(value: string): string | null {
  const text = value.trim();
  if (/^urn:li:(?:share|ugcPost):\d{1,30}$/.test(text)) return text;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || !['www.linkedin.com', 'linkedin.com'].includes(url.hostname)) return null;
    return decodeURIComponent(url.pathname).match(/^\/feed\/update\/(urn:li:(?:share|ugcPost):\d{1,30})\/?$/)?.[1] ?? null;
  } catch { return null; }
}

function campaignStatus(row: LinkedinCampaign, ar: boolean): { label: string; tone: string; ended: boolean } {
  if (row.status === 'ending') return { label: ar ? 'تنتهي' : 'Ending', tone: 'attention', ended: true };
  const ended = row.status === 'ENDED' || row.hold?.status === 'closed' || Date.parse(row.ends_at) <= Date.now();
  if (ended) return { label: ar ? 'منتهية' : 'Ended', tone: 'neutral', ended: true };
  if (row.status === 'ENABLED') return { label: ar ? 'تعمل' : 'On', tone: 'good', ended: false };
  if (row.status === 'PAUSED') return { label: ar ? 'متوقفة' : 'Paused', tone: 'neutral', ended: false };
  return { label: ar ? 'تحتاج تحققاً' : 'Needs checking', tone: 'attention', ended: false };
}

export default function LinkedInCampaigns({ api = linkedinAdsApi, wallet = planApi }: { api?: LinkedinAdsApi; wallet?: Pick<PlanApi, 'summary'> }) {
  const s = useStudio();
  const enabled = serviceOn('/api/linkedin-ads');
  const canPush = useHas('marketing', 'campaigns.push');
  const canActivate = useHas('marketing', 'campaigns.activate');
  const [data, setData] = useState<LinkedinCampaignsView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [creating, setCreating] = useState(false);
  const [turnOn, setTurnOn] = useState<LinkedinCampaign | null>(null);
  const [ending, setEnding] = useState<LinkedinCampaign | null>(null);
  const [balance, setBalance] = useState<WalletSummary | null>(null);
  const [balanceError, setBalanceError] = useState(false);
  const [balanceRetry, setBalanceRetry] = useState(0);
  const f = formats(s.ar, 'SAR');

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      setData(await api.campaigns());
      setError(null);
    } catch (cause) { setError(cause); }
  }, [api, enabled]);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);
  useEffect(() => {
    let live = true;
    if (!turnOn) return;
    setBalance(null);
    setBalanceError(false);
    wallet.summary().then(value => { if (live) setBalance(value); }).catch(() => { if (live) setBalanceError(true); });
    return () => { live = false; };
  }, [turnOn, wallet, balanceRetry]);

  async function run(action: 'activate' | 'pause' | 'end' | 'recheck' | 'sync', externalId: string) {
    setBusy(`${action}:${externalId}`);
    setError(null);
    setNotice('');
    try {
      const result = action === 'activate' ? await api.activate(externalId)
        : action === 'pause' ? await api.pause(externalId)
          : action === 'end' ? await api.end(externalId)
            : action === 'recheck' ? await api.recheck(externalId) : await api.sync(externalId);
      if (action === 'recheck') {
        setNotice(result.state !== 'confirmed'
          ? s.text('لم تتأكد حالة الحملة في لينكدإن بعد. لم يتغير الحجز.', 'LinkedIn’s campaign state is still unclear. The hold was not changed.')
          : result.status === 'PAUSED'
            ? result.hold_released === true
              ? s.text('أكد لينكدإن أن الحملة متوقفة، وأُلغي الحجز لعدم وجود إنفاق مسجل.', 'LinkedIn confirmed the campaign is paused; the hold with no recorded spend was released.')
              : s.text('أكد لينكدإن أن الحملة متوقفة، والحجز باقٍ حتى التسوية أو تاريخ الانتهاء.', 'LinkedIn confirmed the campaign is paused; its hold remains until settlement or the end date.')
            : s.text('أكد لينكدإن أن الحملة تعمل، والحجز باقٍ.', 'LinkedIn confirmed that the campaign is on; its hold remains.'));
        await load();
        return;
      }
      if (result.state && result.state !== 'confirmed') {
        throw new LinkedinRequestError(502, action === 'activate' ? result.state === 'failed' ? 'enable_refused' : 'enable_unconfirmed' : action === 'pause' || action === 'end' ? 'pause_unconfirmed' : 'linkedin_unavailable');
      }
      setNotice(action === 'activate' ? s.text('أكد لينكدإن تشغيل الحملة. يبدأ عرض الإعلان بعد مراجعة لينكدإن له.', 'LinkedIn confirmed the campaign is on. The ad shows once LinkedIn has reviewed it.')
        : action === 'pause' ? s.text('أكد لينكدإن إيقاف الحملة. يعود المبلغ غير المستخدم بعد التسوية أو تاريخ الانتهاء.', 'LinkedIn confirmed the campaign is paused. Unused money returns after settlement or the end date.')
          : action === 'end' ? result.status === 'ENDED'
            ? s.text('انتهت الحملة وسُوّي إنفاقها.', 'The campaign has ended and its spend was settled.')
            : s.text('تنتهي الحملة. يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف لينكدإن المتأخرة.', 'The campaign is ending. Unused money returns after 24 hours, once late LinkedIn costs are settled.')
            : s.text('حُدّثت تكلفة لينكدإن والتسوية.', 'LinkedIn cost and settlement were updated.'));
      await load();
    } catch (cause) { setError(cause); }
    finally { setBusy(''); }
  }

  const availableCampaigns = useMemo(() => s.data.campaigns.filter(campaign => !s.project || campaign.project_id === s.project), [s.data.campaigns, s.project]);
  if (!enabled) return null;

  const account = data?.account ?? null;
  const accountReady = account?.connected === true && account.ads_scopes && account.currency === 'SAR' && account.status === 'ACTIVE';
  const feeAccepted = data?.fee_notice_enabled === true && data.fee_notice.accepted;
  const billingAdmin = data?.billing_admin ?? null;
  const payerReady = data?.billing_enabled === true && billingAdmin?.status === 'wassel' && !billingAdmin.serving_statuses.includes('BILLING_HOLD');
  const activationReason = !data?.fee_notice_enabled
    ? s.text('لا يمكن التشغيل قبل تفعيل إشعار رسوم وصل.', "Turning on needs Wassel's fee notice, which is not switched on yet.")
    : !feeAccepted ? s.text('وافق على إشعار الرسوم أعلاه', 'Accept the fee notice above')
      : !data.billing_enabled ? s.text('لا يمكن لوصل الدفع للينكدإن بعد.', "Wassel can't pay LinkedIn yet.")
        : billingAdmin?.status === 'stop_requested' ? s.text('الدفع موقوف — راجع الحسابات المتصلة', 'Payment stopped — check Connections')
          : billingAdmin?.status === 'wassel' && billingAdmin.serving_statuses.includes('BILLING_HOLD')
            ? s.text('الحساب موقوف للفوترة حتى تُدخل وصل بيانات الدفع.', 'The account is on billing hold until Wassel enters payment details.')
            : !payerReady ? s.text('وصل ليست مسؤولة الفوترة بعد — أكمل الخطوات في الحسابات المتصلة.', "Wassel isn't billing admin yet — finish the steps in Connections.")
              : '';
  const holdAmount = turnOn && data ? Number(exactGoogleHoldAmount(turnOn.lifetime_budget, data.fee_notice.fee_pct)) : 0;
  const insufficient = Boolean(turnOn && balance && balance.available_sar < holdAmount);
  return <section className="pa-local linkedin-campaigns" aria-labelledby="linkedin-campaigns-title">
    <div className="app-section-head">
      <div>
        <h2 id="linkedin-campaigns-title">{s.text('حملاتك على لينكدإن', 'Your LinkedIn campaigns')}</h2>
        <p>{s.text('حملات تروّج منشوراً من صفحتك، تُنشأ متوقفة ولا تعمل إلا بعد إشعار الرسوم والتحقق من مسؤول الفوترة والمحفظة.', 'Campaigns that promote a post from your Page are created paused and turn on only after fee, billing-admin and wallet checks.')}</p>
      </div>
      <div className="app-actions">
        {canPush && <button className="app-btn" disabled={!accountReady} onClick={() => setCreating(true)}>{s.text('حملة لينكدإن جديدة', 'New LinkedIn campaign')}</button>}
      </div>
    </div>
    <ErrorNotice error={error ? linkedinAdsErrorText(error, s.ar) : null} />
    {Boolean(error) && <button className="app-btn" onClick={() => void load()}>{s.text('إعادة المحاولة', 'Retry')}</button>}
    {notice && <div className="app-notice" role="status">{notice}</div>}
    {!data && !error && <div className="app-loading" role="status">{s.text('جارٍ تحميل حملات لينكدإن…', 'Loading LinkedIn campaigns…')}</div>}
    {data && <>
      {!accountReady ? <div className="app-notice">
        <AlertCircle size={17} />
        <span>{account && !account.ads_scopes
          ? s.text('أعد ربط لينكدإن ووافق على صلاحيات الإعلانات. ', 'Reconnect LinkedIn and allow the advertising permissions. ')
          : account?.currency && account.currency !== 'SAR'
            ? s.text('حساب لينكدإن المختار ليس بالريال السعودي. ', 'The chosen LinkedIn account is not in Saudi riyals. ')
            : s.text('اختر حساب إعلانات لينكدإن متصلاً من الحسابات المتصلة. ', 'Choose a connected LinkedIn ad account in Connections. ')}
          <Link to={s.href('/m/connections')}>{s.text('الحسابات المتصلة', 'Connections')}</Link></span>
      </div> : <p><bdi>{account!.name}</bdi></p>}

      {!data.fee_notice_enabled
        ? <div className="app-notice"><AlertCircle size={17} /><span>{activationReason}</span></div>
        : !data.fee_notice.accepted && <FeeNotice route="linkedin" onAccepted={() => void load()} />}
      {accountReady && data.fee_notice_enabled && activationReason && data.fee_notice.accepted && <div className="app-notice">
        <AlertCircle size={17} /><span>{activationReason}{' '}<Link to={s.href('/m/connections')}>{s.text('الحسابات المتصلة', 'Connections')}</Link></span>
      </div>}
      {data.outside_spend_events.length > 0 && <div className="app-notice" role="status">
        <AlertCircle size={17} /><span>{s.text('وُجد إنفاق على حملات خارج وصل في لينكدإن؛ لا يمكن التراجع عن الإنفاق السابق. ', 'Spend was found on LinkedIn campaigns outside Wassel; past spend cannot be undone. ')}
          {data.outside_spend_events.map(event => <span key={`${event.created_at}:${event.campaign_name}`} style={{ display: 'block' }}>
            <bdi>{event.campaign_name}</bdi>{': '}{event.paused ? s.text('أُوقفت تلقائياً', 'Paused automatically') : s.text('لم يتأكد إيقافها', 'Pause was not confirmed')}
            {s.text('؛ يزول المنع في ', '; the block clears on ')}<bdi>{formatDate(event.clears_on, new Date(), s.ar ? 'ar' : 'en')}</bdi>
            {s.text(' عندما يخرج الإنفاق من نافذة 30 يوماً.', ' when that spend leaves the 30-day window.')}
          </span>)}</span>
      </div>}

      {data.campaigns.length === 0 ? <StudioEmpty icon="campaign" title={s.text('لا توجد حملات لينكدإن بعد', 'No LinkedIn campaigns yet')}
        description={s.text('أنشئ حملة متوقفة تروّج منشوراً من صفحتك. لا يبدأ أي إنفاق عند الإنشاء.', 'Create a paused campaign that promotes a post from your Page. Creation starts no spending.')} /> : <div className="app-table-wrap pa-table-wrap">
        <table className="app-table pa-table">
          <thead><tr>{[
            s.text('الاسم', 'Name'), s.text('الحالة', 'Status'), s.text('الميزانية الكاملة', 'Lifetime budget'), s.text('المحجوز', 'Held'),
            s.text('المشحون حتى الآن', 'Charged so far'), s.text('تكلفة لينكدإن (30 يوماً)', 'LinkedIn cost (30 days)'),
            s.text('النقرات', 'Clicks'), s.text('مرات الظهور', 'Impressions'), s.text('الإجراء', 'Action'),
          ].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{data.campaigns.map(row => {
            const status = campaignStatus(row, s.ar);
            return <tr key={row.external_id}>
              <td className="app-title-cell" data-label={s.text('الاسم', 'Name')}><Link to={s.href(`/m/campaigns/${row.campaign_id}`)}>{row.name}</Link></td>
              <td data-label={s.text('الحالة', 'Status')}><Status tone={status.tone}>{status.label}</Status>
                {row.status === 'ending' && <span className="app-muted pa-status-note">{s.text('يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف لينكدإن المتأخرة.', 'Unused money returns after 24 hours, once late LinkedIn costs are settled.')}</span>}</td>
              <td data-label={s.text('الميزانية الكاملة', 'Lifetime budget')}><bdi>{f.money(row.lifetime_budget)}</bdi></td>
              <td data-label={s.text('المحجوز', 'Held')}><bdi>{f.money(row.hold?.amount_held)}</bdi></td>
              <td data-label={s.text('المشحون حتى الآن', 'Charged so far')}><bdi>{f.money(row.hold?.amount_settled)}</bdi></td>
              <td data-label={s.text('تكلفة لينكدإن (30 يوماً)', 'LinkedIn cost (30 days)')}><bdi>{f.money(row.linkedin_cost)}</bdi></td>
              <td data-label={s.text('النقرات', 'Clicks')}>{f.n(row.clicks)}</td>
              <td data-label={s.text('مرات الظهور', 'Impressions')}>{f.n(row.impressions)}</td>
              <td data-label={s.text('الإجراء', 'Action')}><div className="pa-actions">
                {row.status === 'PAUSED' && !status.ended && canActivate && (feeAccepted && payerReady
                  ? <button className="app-btn" disabled={Boolean(busy)} onClick={() => setTurnOn(row)}>{s.text('تشغيل', 'Turn on')}</button>
                  : <span className="app-muted">{activationReason}</span>)}
                {['enabling', 'enable_unclear'].includes(row.status) && canPush && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('recheck', row.external_id)}>
                  <RefreshCw size={14} className={busy === `recheck:${row.external_id}` ? 'app-spin' : ''} />{s.text('تحقق في لينكدإن', 'Check at LinkedIn')}
                </button>}
                {row.status === 'ENABLED' && canPush && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('pause', row.external_id)}>{s.text('إيقاف', 'Pause')}</button>}
                {['PAUSED', 'ENABLED', 'ending'].includes(row.status) && canPush && <button className="app-btn" disabled={Boolean(busy)} onClick={() => setEnding(row)}>{row.status === 'ending' ? s.text('إعادة المحاولة', 'Try again') : s.text('إنهاء وإرجاع المبلغ غير المستخدم', 'End and return unused money')}</button>}
                {row.hold?.status === 'open' && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('sync', row.external_id)}>
                  <RefreshCw size={14} className={busy === `sync:${row.external_id}` ? 'app-spin' : ''} />{s.text('تحديث الأرقام', 'Update numbers')}
                </button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    </>}
    {creating && <LinkedInCampaignForm campaigns={availableCampaigns} api={api} onClose={() => setCreating(false)} onCreated={async () => {
      setCreating(false);
      setNotice(s.text('أُنشئت حملة لينكدإن متوقفة. لم يبدأ أي إنفاق.', 'The LinkedIn campaign was created paused. No spending has started.'));
      await load();
    }} />}
    {turnOn && data && <Modal title={s.text('تشغيل حملة لينكدإن', 'Turn on LinkedIn campaign')} onClose={() => setTurnOn(null)} footer={<>
      <button className="app-btn" onClick={() => setTurnOn(null)}>{s.text('إلغاء', 'Cancel')}</button>
      <button className="app-btn primary" disabled={Boolean(busy) || !balance || insufficient} onClick={() => { const row = turnOn; setTurnOn(null); void run('activate', row.external_id); }}>
        {s.text('احجز وشغّل', 'Hold and turn on')}
      </button>
    </>}>
      <p><strong>{turnOn.name}</strong></p>
      <div className="app-notice"><AlertCircle size={17} /><span>
        {s.text('ستتحقق وصل من الرسوم ومسؤول الفوترة والإنفاق الآخر، ثم تحجز من محفظتك قبل تشغيل الحملة.', 'Wassel checks the fee, billing admin and outside spend, then holds your wallet amount before turning on the campaign.')}
      </span></div>
      <p>{s.text('الميزانية الكاملة: ', 'Lifetime budget: ')}<strong><bdi>{f.money(turnOn.lifetime_budget)}</bdi></strong><br />
        {s.text('رسوم وصل: ', 'Wassel fee: ')}<strong><bdi>{f.money(turnOn.lifetime_budget * data.fee_notice.fee_pct / 100)} ({f.pct(data.fee_notice.fee_pct)})</bdi></strong><br />
        {s.text('المبلغ الذي سيُحجز بالضبط: ', 'Exact amount to be held: ')}<strong data-testid="linkedin-hold-amount"><bdi>{f.money(holdAmount)}</bdi></strong><br />
        {s.text('الرصيد المتاح في المحفظة: ', 'Available wallet balance: ')}<strong><bdi>{balance ? f.money(balance.available_sar) : '…'}</bdi></strong></p>
      {balanceError && <div className="app-notice danger" role="alert">{s.text('تعذر قراءة الرصيد المتاح. ', 'The available balance could not be read. ')}<button className="app-btn" onClick={() => setBalanceRetry(value => value + 1)}>{s.text('إعادة المحاولة', 'Retry')}</button></div>}
      {insufficient && <div className="app-notice danger" role="alert">{s.text('الرصيد المتاح لا يكفي لهذا الحجز. ', 'The available balance is insufficient for this hold. ')}<Link to={s.href('/settings/plan')}>{s.text('اشحن المحفظة من إعدادات الباقة', 'Top up in Plan settings')}</Link></div>}
    </Modal>}
    {ending && <Modal title={s.text('إنهاء حملة لينكدإن', 'End LinkedIn campaign')} onClose={() => setEnding(null)} footer={<>
      <button className="app-btn" onClick={() => setEnding(null)}>{s.text('إلغاء', 'Cancel')}</button>
      <button className="app-btn primary" disabled={Boolean(busy)} onClick={() => { const row = ending; setEnding(null); void run('end', row.external_id); }}>{s.text('أوقف وابدأ الإنهاء', 'Pause and start ending')}</button>
    </>}>
      <p><strong><bdi>{ending.name}</bdi></strong></p>
      <p>{s.text('ستوقف وصل الحملة أولاً، ولن يتغير الحجز إذا لم يتأكد الإيقاف. بعد تأكيد الإيقاف تسجّل وصل طلب الإنهاء وتسوّي ما يبلغه لينكدإن الآن. يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف لينكدإن المتأخرة. لا يمكن تشغيل الحملة بعد إنهائها.', 'Wassel pauses the campaign first, and the hold stays unchanged if pause is not confirmed. After a confirmed pause, Wassel records the ending request and settles the spend LinkedIn reports now. Unused money returns after 24 hours, once late LinkedIn costs are settled. The campaign cannot be turned on after ending.')}</p>
    </Modal>}
  </section>;
}

type FormErrorKey = 'campaign' | 'budget' | 'start' | 'end' | 'locations' | 'post';

function LinkedInCampaignForm({ campaigns, api, onClose, onCreated }: {
  campaigns: WorkspaceData['campaigns'];
  api: Pick<LinkedinAdsApi, 'create' | 'locations'>;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const s = useStudio();
  const [campaignId, setCampaignId] = useState('');
  const [budget, setBudget] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [locale, setLocale] = useState<'ar' | 'en'>(s.ar ? 'ar' : 'en');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<LinkedinLocation[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [locations, setLocations] = useState<LinkedinLocation[]>([]);
  const [post, setPost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<Partial<Record<FormErrorKey, string>>>({});

  async function search() {
    if (query.trim().length < 2) return;
    setSearching(true);
    setError(null);
    try { setFound((await api.locations(query.trim())).locations); }
    catch (cause) { setError(cause); }
    finally { setSearching(false); }
  }

  async function submit() {
    setError(null);
    const startMs = riyadhWallTimeMs(start), endMs = riyadhWallTimeMs(end);
    const numericBudget = Number(budget);
    const postUrn = linkedinPostUrn(post);
    const next: Partial<Record<FormErrorKey, string>> = {};
    if (!campaigns.some(campaign => campaign.id === campaignId)) next.campaign = s.text('اختر حملة وصل.', 'Choose a Wassel campaign.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(budget) || !Number.isFinite(numericBudget) || numericBudget <= 0) next.budget = s.text('أدخل ميزانية موجبة بحد أقصى منزلتين عشريتين.', 'Enter a positive budget with at most two decimal places.');
    if (startMs === null) next.start = s.text('أدخل وقت بداية صحيحاً.', 'Enter a valid start time.');
    if (endMs === null) next.end = s.text('أدخل وقت نهاية صحيحاً.', 'Enter a valid end time.');
    else if (startMs !== null && startMs >= endMs) next.end = s.text('يجب أن تكون النهاية بعد البداية.', 'The end must follow the start.');
    if (!locations.length) next.locations = s.text('أضف موقعاً واحداً على الأقل.', 'Add at least one location.');
    if (!postUrn) next.post = s.text('أدخل رابط منشور من صفحتك على لينكدإن (linkedin.com/feed/update/…) أو معرّفه.', 'Enter a link to a post from your LinkedIn Page (linkedin.com/feed/update/…) or its ID.');
    setErrors(next);
    if (Object.keys(next).length || startMs === null || endMs === null || !postUrn) return;
    const input: CreateLinkedinCampaignInput = {
      campaign_id: campaignId, lifetime_budget: numericBudget, start_ms: startMs, end_ms: endMs, locale,
      location_urns: locations.map(location => location.urn), post_urn: postUrn,
    };
    setBusy(true);
    try {
      const result = await api.create(input);
      if (result.state !== 'confirmed') throw new LinkedinRequestError(502, result.state === 'failed' ? 'linkedin_request_refused' : 'campaign_state_unclear');
      await onCreated();
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  return <Modal wide title={s.text('حملة لينكدإن جديدة', 'New LinkedIn campaign')} onClose={onClose} footer={<>
    <button className="app-btn" onClick={onClose}>{s.text('إلغاء', 'Cancel')}</button>
    <button type="submit" form="linkedin-campaign-form" className="app-btn primary" disabled={busy || !campaigns.length}>{busy ? s.text('جارٍ الإنشاء…', 'Creating…') : s.text('أنشئها متوقفة', 'Create paused')}</button>
  </>}>
    <p className="app-notice">{s.text('تُنشأ مجموعة الحملات والحملة والإعلان دون تشغيل. لا يبدأ أي إنفاق، والتشغيل خطوة منفصلة.', 'The campaign group, campaign and ad are created without turning on. No spending starts; turn-on is separate.')}</p>
    <ErrorNotice error={error ? linkedinAdsErrorText(error, s.ar) : null} />
    <form noValidate id="linkedin-campaign-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="app-fields">
        <div className="app-field full"><SearchPicker label={s.text('حملة وصل', 'Wassel campaign')} value={campaignId}
          options={campaigns.map(campaign => ({ value: campaign.id, label: campaign.name }))} onChange={setCampaignId}
          placeholder={s.text('اختر حملة', 'Choose a campaign')} />{errors.campaign && <small role="alert">{errors.campaign}</small>}</div>
        <Field label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')} error={errors.budget}><input required aria-label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')}
          type="number" min="0.01" step="0.01" value={budget} onChange={event => setBudget(event.target.value)} /></Field>
        <Field label={s.text('لغة الحملة', 'Campaign language')} hint={s.text('لغة الأعضاء الذين يرون الإعلان.', 'The language of the members who see the ad.')}><ChoiceButtons label={s.text('لغة الحملة', 'Campaign language')}
          value={locale} options={[{ value: 'ar', label: s.text('العربية', 'Arabic') }, { value: 'en', label: s.text('الإنجليزية', 'English') }]}
          onChange={value => setLocale(value as 'ar' | 'en')} /></Field>
        <div className="app-field"><DateTimePicker label={s.text('البداية (بتوقيت الرياض)', 'Start (Riyadh time)')} value={start} onChange={setStart} from="00:00" to="23:45" step={15} />{errors.start && <small role="alert">{errors.start}</small>}</div>
        <div className="app-field"><DateTimePicker label={s.text('النهاية (بتوقيت الرياض)', 'End (Riyadh time)')} value={end} onChange={setEnd} from="00:00" to="23:45" step={15} />{errors.end && <small role="alert">{errors.end}</small>}</div>
        <Field full label={s.text('المواقع', 'Locations')} error={errors.locations} hint={s.text('ابحث بالإنجليزية، مثل Riyadh أو Saudi Arabia.', 'Search in English, for example Riyadh or Saudi Arabia.')}>
          <div className="pa-actions">
            <input aria-label={s.text('ابحث عن موقع', 'Search for a location')} value={query} onChange={event => setQuery(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }} />
            <button type="button" className="app-btn" disabled={searching || query.trim().length < 2} onClick={() => void search()}>{searching ? s.text('جارٍ البحث…', 'Searching…') : s.text('بحث', 'Search')}</button>
          </div>
          {found && found.length === 0 && <p className="app-muted">{s.text('لا توجد نتائج.', 'No results.')}</p>}
          {found && found.length > 0 && <ul className="pa-location-results">{found.filter(item => !locations.some(chosen => chosen.urn === item.urn)).map(item => <li key={item.urn}>
            <button type="button" className="app-btn" disabled={locations.length >= 10} onClick={() => setLocations(current => [...current, item])}><bdi>{item.name}</bdi> · {s.text('إضافة', 'Add')}</button>
          </li>)}</ul>}
          {locations.length > 0 && <ul className="pa-location-chosen" aria-label={s.text('المواقع المختارة', 'Chosen locations')}>{locations.map(item => <li key={item.urn}>
            <bdi>{item.name}</bdi>
            <button type="button" className="app-btn" aria-label={s.text(`إزالة ${item.name}`, `Remove ${item.name}`)} onClick={() => setLocations(current => current.filter(chosen => chosen.urn !== item.urn))}><X size={14} aria-hidden="true" /></button>
          </li>)}</ul>}
        </Field>
        <Field full label={s.text('منشور صفحتك على لينكدإن', 'Your LinkedIn Page post')} error={errors.post} hint={s.text('انسخ رابط المنشور من لينكدإن. يروّج الإعلان هذا المنشور كما هو.', 'Copy the post’s link from LinkedIn. The ad promotes this post as it is.')}>
          <input required aria-label={s.text('منشور صفحتك على لينكدإن', 'Your LinkedIn Page post')} value={post} onChange={event => setPost(event.target.value)} /></Field>
      </div>
    </form>
    <p className="app-muted">{s.text('لا يجوز استخدام أدوات لينكدإن للتمييز على أساس الخصائص الشخصية مثل الجنس أو العمر أو العرق أو الأصل الإثني. ', 'LinkedIn tools may not be used to discriminate based on personal characteristics such as gender, age, race, or ethnicity. ')}
      <a href="https://www.linkedin.com/help/lms/answer/86856" target="_blank" rel="noopener noreferrer">{s.text('سياسة لينكدإن', 'LinkedIn policy')}</a></p>
  </Modal>;
}
