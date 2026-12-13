import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { exactFeeAmount, exactHoldAmount } from '@/lib/ads/holdAmount';
import { planApi, type PlanApi, type WalletSummary } from '@/pages/Settings/Plan/planApi';
import { ErrorNotice, useStudio } from '../StudioWorkspace';
import { Field, Modal } from '../StudioForms';
import { formats } from '../StudioMetaNumbers';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { formatDate } from '@/components/ui/standard/dates';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { LoadingShapes } from '@/components/ui/standard/States';
import FeeNotice from './FeeNotice';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { busyReason, ListNotice, PlatformHead, rowMenuName } from './CampaignListParts';
import { CampaignStatusChip, type CampaignState } from './CampaignStatusChip';

const CONNECTIONS_HASH = '#linkedin-ads-billing-admin';
const LOCATION_LIMIT = 10;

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

export function campaignStatus(row: LinkedinCampaign, ar: boolean): { label: string; state: CampaignState; ended: boolean } {
  if (row.status === 'ending') return { label: ar ? 'تنتهي' : 'Ending', state: 'ending', ended: true };
  const ended = row.status === 'ENDED' || row.hold?.status === 'closed' || Date.parse(row.ends_at) <= Date.now();
  if (ended) return { label: ar ? 'منتهية' : 'Ended', state: 'ended', ended: true };
  if (row.status === 'ENABLED') return { label: ar ? 'تعمل' : 'On', state: 'on', ended: false };
  if (row.status === 'PAUSED') return { label: ar ? 'متوقفة' : 'Paused', state: 'paused', ended: false };
  return { label: ar ? 'تحتاج تحققاً' : 'Needs checking', state: 'checking', ended: false };
}

export default function LinkedInCampaigns({ api = linkedinAdsApi, wallet = planApi, onNewLocalCampaign }: {
  api?: LinkedinAdsApi;
  wallet?: Pick<PlanApi, 'summary'>;
  /** Opens the page's own "New campaign" form, for when there is no local campaign to promote yet. */
  onNewLocalCampaign?: () => void;
}) {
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
  const noticeRef = useRef<HTMLDivElement>(null);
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
  // The result of Turn on, Pause or End is read out where it appears.
  useEffect(() => { if (notice) noticeRef.current?.focus(); }, [notice]);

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

  // One LinkedIn run per local campaign: one with a live LinkedIn campaign, or one that ever held wallet money
  // (its hold is one per campaign), is not offered again; the server refuses it too (campaign_used).
  const liveRefs = useMemo(() => new Set((data?.campaigns ?? []).filter(row => !campaignStatus(row, s.ar).ended || row.hold !== null).map(row => row.campaign_id)), [data, s.ar]);
  const availableCampaigns = useMemo(() => s.data.campaigns.filter(campaign => (!s.project || campaign.project_id === s.project) && !liveRefs.has(campaign.id)),
    [s.data.campaigns, s.project, liveRefs]);
  if (!enabled) return null;

  const account = data?.account ?? null;
  const accountReady = account?.connected === true && account.ads_scopes && account.currency === 'SAR' && account.status === 'ACTIVE';
  const feeAccepted = data?.fee_notice_enabled === true && data.fee_notice.accepted;
  const billingAdmin = data?.billing_admin ?? null;
  const billingHold = billingAdmin?.serving_statuses.includes('BILLING_HOLD') === true;
  const payerReady = data?.billing_enabled === true && billingAdmin?.status === 'wassel' && !billingHold;
  const activationReason = !data?.fee_notice_enabled
    ? s.text('لا يمكن التشغيل قبل تفعيل إشعار رسوم وصل.', "Turning on needs Wassel's fee notice, which is not switched on yet.")
    : !feeAccepted ? s.text('وافق على إشعار الرسوم أعلاه', 'Accept the fee notice above')
      : !data.billing_enabled ? s.text('لا يمكن لوصل الدفع للينكدإن بعد.', "Wassel can't pay LinkedIn yet.")
        : billingAdmin?.status === 'stop_requested' ? s.text('الدفع موقوف — راجع الحسابات المتصلة', 'Payment stopped — check Connections')
          : billingAdmin?.status === 'wassel' && billingHold
            ? s.text('أوقف لينكدإن الحساب للفوترة حتى تُدخل وصل بيانات الدفع؛ هذه خطوة وصل. إذا بقي أكثر من يوم عمل فتواصل مع وصل.', 'LinkedIn holds the account until Wassel enters its payment details; that is Wassel’s step. If it stays for more than a working day, contact Wassel.')
            : !payerReady ? s.text('وصل ليست مسؤولة الفوترة بعد — أكمل الخطوات في الحسابات المتصلة.', "Wassel isn't billing admin yet — finish the steps in Connections.")
              : '';
  const feePct = data?.fee_notice.fee_pct ?? 0;
  const holdAmount = turnOn && data ? Number(exactHoldAmount(turnOn.lifetime_budget, feePct)) : 0;
  const insufficient = Boolean(turnOn && balance && balance.available_sar < holdAmount);
  const headerReason = !accountReady ? s.text('اختر حساب إعلانات لينكدإن جاهزاً أولاً.', 'Choose a ready LinkedIn ad account first.') : '';
  return <section className="pa-local cl-block linkedin-campaigns" aria-labelledby="linkedin-campaigns-title">
    <PlatformHead platform="linkedin" titleId="linkedin-campaigns-title" title={s.text('حملاتك على لينكدإن', 'Your LinkedIn campaigns')}
      line={data && (accountReady || !data.campaigns.length) ? <>
        {accountReady && <>{s.text('حساب الإعلانات: ', 'Ad account: ')}<bdi>{account!.name}</bdi></>}{accountReady && !data.campaigns.length && ' · '}
        {!data.campaigns.length && s.text('لا توجد حملات لينكدإن بعد. أنشئ حملة متوقفة تروّج منشوراً من صفحتك. لا يبدأ أي إنفاق عند الإنشاء.', 'No LinkedIn campaigns yet. Create a paused campaign that promotes a post from your Page. Creation starts no spending.')}</> : undefined}
      help={s.text('حملات تروّج منشوراً من صفحتك، تُنشأ متوقفة ولا تعمل إلا بعد إشعار الرسوم والتحقق من مسؤول الفوترة والمحفظة.', 'Campaigns that promote a post from your Page are created paused and turn on only after fee, billing-admin and wallet checks.')}>
        {canPush && <div className="li-action-with-reason">
          <button className="app-btn li-tap" disabled={!accountReady} aria-describedby={headerReason ? 'linkedin-new-reason' : undefined} onClick={() => setCreating(true)}>{s.text('حملة لينكدإن جديدة', 'New LinkedIn campaign')}</button>
          {headerReason && <small id="linkedin-new-reason" className="li-reason">{headerReason}</small>}
        </div>}
    </PlatformHead>
    <ErrorNotice error={error ? linkedinAdsErrorText(error, s.ar) : null} />
    {Boolean(error) && <button className="app-btn li-tap" onClick={() => void load()}>{s.text('إعادة المحاولة', 'Retry')}</button>}
    {notice && <ListNotice plain role="status" tabIndex={-1} ref={noticeRef}>{notice}</ListNotice>}
    {!data && !error && <LoadingShapes variant="list" rows={2} label={s.text('جارٍ تحميل حملات لينكدإن', 'Loading LinkedIn campaigns')} />}
    {data && <>
      {!accountReady && <ListNotice>{account && !account.ads_scopes
          ? s.text('أعد ربط لينكدإن ووافق على صلاحيات الإعلانات. ', 'Reconnect LinkedIn and allow the advertising permissions. ')
          : account?.currency && account.currency !== 'SAR'
            ? s.text('حساب لينكدإن المختار ليس بالريال السعودي. ', 'The chosen LinkedIn account is not in Saudi riyals. ')
            : s.text('اختر حساب إعلانات لينكدإن متصلاً من الحسابات المتصلة. ', 'Choose a connected LinkedIn ad account in Connections. ')}
          <Link to={`${s.href('/m/connections')}${CONNECTIONS_HASH}`}>{s.text('الحسابات المتصلة', 'Connections')}</Link></ListNotice>}

      {!data.fee_notice_enabled
        ? <ListNotice>{activationReason}</ListNotice>
        : !data.fee_notice.accepted && <FeeNotice route="linkedin" main={false} onAccepted={() => void load()} />}
      {accountReady && data.fee_notice_enabled && activationReason && data.fee_notice.accepted && <ListNotice>{activationReason}{' '}<Link to={`${s.href('/m/connections')}${CONNECTIONS_HASH}`}>{s.text('الحسابات المتصلة', 'Connections')}</Link></ListNotice>}
      {data.outside_spend_events.length > 0 && <ListNotice role="status">{s.text('وُجد إنفاق على حملات خارج وصل في لينكدإن؛ لا يمكن التراجع عن الإنفاق السابق. ', 'Spend was found on LinkedIn campaigns outside Wassel; past spend cannot be undone. ')}
          {data.outside_spend_events.map(event => <span key={`${event.created_at}:${event.campaign_name}`} style={{ display: 'block' }}>
            <bdi>{event.campaign_name}</bdi>{': '}{event.paused ? s.text('أُوقفت تلقائياً', 'Paused automatically') : s.text('لم يتأكد إيقافها', 'Pause was not confirmed')}
            {s.text('؛ لا يمكن تشغيل حملات جديدة حتى ', '; new campaigns cannot turn on until ')}<bdi>{formatDate(event.clears_on, new Date(), s.ar ? 'ar' : 'en')}</bdi>{s.text('.', '.')}
          </span>)}</ListNotice>}

      {data.campaigns.length > 0 && <div className="cl-fit"><div className="app-table-wrap pa-table-wrap cl-table-wrap">
        <table className="app-table pa-table cl-table">
          <thead><tr>{[
            s.text('الاسم', 'Name'), s.text('الحالة', 'Status'), s.text('الميزانية الكاملة', 'Lifetime budget'), s.text('المحجوز', 'Held'),
            s.text('المشحون حتى الآن', 'Charged so far'), s.text('تكلفة لينكدإن (30 يوماً)', 'LinkedIn cost (30 days)'),
            s.text('النقرات', 'Clicks'), s.text('مرات الظهور', 'Impressions'), s.text('الإجراء', 'Action'),
          ].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{data.campaigns.map(row => {
            const status = campaignStatus(row, s.ar), wait = busyReason(Boolean(busy), s.ar);
            const more: ActionsMenuItem[] = [
              ...(['PAUSED', 'ENABLED'].includes(row.status) && canPush ? [{ key: 'end', label: s.text('إنهاء وإرجاع المبلغ غير المستخدم', 'End and return unused money'), onClick: () => setEnding(row), disabledReason: wait }] : []),
              ...(row.hold?.status === 'open' ? [{ key: 'sync', label: s.text('تحديث الأرقام', 'Update numbers'), onClick: () => void run('sync', row.external_id), disabledReason: wait }] : []),
            ];
            return <tr key={row.external_id}>
              <td className="app-title-cell" data-label={s.text('الاسم', 'Name')}><Link to={s.href(`/m/campaigns/${row.campaign_id}`)}>{row.name}</Link></td>
              <td className="cl-status" data-label={s.text('الحالة', 'Status')}><CampaignStatusChip state={status.state}>{status.label}</CampaignStatusChip>
                {row.status === 'ending' && <span className="cl-note">{s.text('يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف لينكدإن المتأخرة.', 'Unused money returns after 24 hours, once late LinkedIn costs are settled.')}</span>}</td>
              <td data-label={s.text('الميزانية الكاملة', 'Lifetime budget')}><bdi>{f.money(row.lifetime_budget)}</bdi></td>
              <td data-label={s.text('المحجوز', 'Held')}><bdi>{f.money(row.hold?.amount_held)}</bdi></td>
              <td data-label={s.text('المشحون حتى الآن', 'Charged so far')}><bdi>{f.money(row.hold?.amount_settled)}</bdi></td>
              <td data-label={s.text('تكلفة لينكدإن (30 يوماً)', 'LinkedIn cost (30 days)')}><bdi>{f.money(row.linkedin_cost)}</bdi></td>
              <td data-label={s.text('النقرات', 'Clicks')}>{f.n(row.clicks)}</td>
              <td data-label={s.text('مرات الظهور', 'Impressions')}>{f.n(row.impressions)}</td>
              <td className="cl-actions" data-label={s.text('الإجراء', 'Action')}><div className="pa-actions">
                {row.status === 'PAUSED' && !status.ended && canActivate && (feeAccepted && payerReady
                  ? <button className="app-btn li-tap" disabled={Boolean(busy)} onClick={() => setTurnOn(row)}>{s.text('تشغيل', 'Turn on')}</button>
                  : <span className="app-muted">{s.text('غير جاهزة للتشغيل، انظر أعلاه', 'Not ready, see above')}</span>)}
                {['enabling', 'enable_unclear'].includes(row.status) && canPush && <button className="app-btn li-tap" disabled={Boolean(busy)} onClick={() => void run('recheck', row.external_id)}>
                  <RefreshCw size={14} aria-hidden="true" className={busy === `recheck:${row.external_id}` ? 'app-spin' : ''} />{s.text('تحقق في لينكدإن', 'Check at LinkedIn')}
                </button>}
                {row.status === 'ENABLED' && canPush && <button className="app-btn li-tap" disabled={Boolean(busy)} onClick={() => void run('pause', row.external_id)}>{s.text('إيقاف', 'Pause')}</button>}
                {row.status === 'ending' && canPush && <button className="app-btn li-tap" disabled={Boolean(busy)} onClick={() => setEnding(row)}>{s.text('إعادة المحاولة', 'Try again')}</button>}
                <ActionsMenu compact ariaLabel={rowMenuName(row.name, s.ar)} items={more} />
                {busy === `sync:${row.external_id}` && <span className="cl-busy" role="status"><RefreshCw size={14} aria-hidden="true" className="app-spin" />{s.text('جارٍ التحديث…', 'Updating…')}</span>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div></div>}
    </>}
    {creating && <LinkedInCampaignForm campaigns={availableCampaigns} api={api} onNewLocalCampaign={onNewLocalCampaign} onClose={() => setCreating(false)} onCreated={async () => {
      setCreating(false);
      setNotice(s.text('أُنشئت حملة لينكدإن متوقفة. لم يبدأ أي إنفاق.', 'The LinkedIn campaign was created paused. No spending has started.'));
      await load();
    }} />}
    {turnOn && data && <Modal title={s.text('تشغيل حملة لينكدإن', 'Turn on LinkedIn campaign')} onClose={() => setTurnOn(null)} footer={<>
      <button className="app-btn li-tap" onClick={() => setTurnOn(null)}>{s.text('إلغاء', 'Cancel')}</button>
      <button className="app-btn primary li-tap" disabled={Boolean(busy) || !balance || insufficient} onClick={() => { const row = turnOn; setTurnOn(null); void run('activate', row.external_id); }}>
        {s.text('احجز وشغّل', 'Hold and turn on')}
      </button>
    </>}>
      <div className="linkedin-campaign-dialog">
        <p><strong><bdi>{turnOn.name}</bdi></strong></p>
        <div className="app-notice"><AlertCircle size={17} /><span>
          {s.text('ستتحقق وصل من الرسوم ومسؤول الفوترة والإنفاق الآخر، ثم تحجز من محفظتك قبل تشغيل الحملة.', 'Wassel checks the fee, billing admin and outside spend, then holds your wallet amount before turning on the campaign.')}
        </span></div>
        <p>{s.text('الميزانية الكاملة: ', 'Lifetime budget: ')}<strong><bdi>{f.money(turnOn.lifetime_budget)}</bdi></strong><br />
          {feePct > 0 && <>{s.text('رسوم وصل: ', 'Wassel fee: ')}<strong><bdi>{f.money(Number(exactFeeAmount(turnOn.lifetime_budget, feePct)))} ({f.pct(feePct)})</bdi></strong><br /></>}
          {s.text('المبلغ الذي سيُحجز بالضبط: ', 'Exact amount to be held: ')}<strong data-testid="linkedin-hold-amount"><bdi>{f.money(holdAmount)}</bdi></strong><br />
          {s.text('الرصيد المتاح في المحفظة: ', 'Available wallet balance: ')}<strong><bdi>{balance ? f.money(balance.available_sar) : '…'}</bdi></strong></p>
        {balanceError && <div className="app-notice danger" role="alert">{s.text('تعذر قراءة الرصيد المتاح. ', 'The available balance could not be read. ')}<button className="app-btn li-tap" onClick={() => setBalanceRetry(value => value + 1)}>{s.text('إعادة المحاولة', 'Retry')}</button></div>}
        {insufficient && <div className="app-notice danger" role="alert">{s.text('الرصيد المتاح لا يكفي لهذا الحجز. ', 'The available balance is insufficient for this hold. ')}<Link to={s.href('/settings/plan')}>{s.text('اشحن المحفظة من إعدادات الباقة', 'Top up in Plan settings')}</Link></div>}
      </div>
    </Modal>}
    {ending && <Modal title={s.text('إنهاء حملة لينكدإن', 'End LinkedIn campaign')} onClose={() => setEnding(null)} footer={<>
      <button className="app-btn li-tap" onClick={() => setEnding(null)}>{s.text('إلغاء', 'Cancel')}</button>
      <button className="app-btn primary li-tap" disabled={Boolean(busy)} onClick={() => { const row = ending; setEnding(null); void run('end', row.external_id); }}>{s.text('أوقف وابدأ الإنهاء', 'Pause and start ending')}</button>
    </>}>
      <p><strong><bdi>{ending.name}</bdi></strong></p>
      <p>{s.text('ستوقف وصل الحملة أولاً، ولن يتغير الحجز إذا لم يتأكد الإيقاف. بعد تأكيد الإيقاف تسجّل وصل طلب الإنهاء وتسوّي ما يبلغه لينكدإن الآن. يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف لينكدإن المتأخرة. لا يمكن تشغيل الحملة بعد إنهائها.', 'Wassel pauses the campaign first, and the hold stays unchanged if pause is not confirmed. After a confirmed pause, Wassel records the ending request and settles the spend LinkedIn reports now. Unused money returns after 24 hours, once late LinkedIn costs are settled. The campaign cannot be turned on after ending.')}</p>
    </Modal>}
  </section>;
}

type FormErrorKey = 'campaign' | 'budget' | 'start' | 'end' | 'locations' | 'post';
const FIELD_ORDER: FormErrorKey[] = ['campaign', 'budget', 'start', 'end', 'locations', 'post'];

function LinkedInCampaignForm({ campaigns, api, onClose, onCreated, onNewLocalCampaign }: {
  campaigns: WorkspaceData['campaigns'];
  api: Pick<LinkedinAdsApi, 'create' | 'locations'>;
  onClose: () => void;
  onCreated: () => Promise<void>;
  onNewLocalCampaign?: () => void;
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
  const [searchError, setSearchError] = useState<unknown>(null);
  const [locations, setLocations] = useState<LinkedinLocation[]>([]);
  const [post, setPost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<Partial<Record<FormErrorKey, string>>>({});
  const [focusAttempt, setFocusAttempt] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const atLimit = locations.length >= LOCATION_LIMIT;

  // After a failed submit, the first box with an error takes focus.
  useEffect(() => {
    if (!focusAttempt) return;
    const first = FIELD_ORDER.find(key => errors[key]);
    const holder = first ? formRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`) : null;
    const box = holder?.matches('input, textarea, button') ? holder : holder?.querySelector<HTMLElement>('input, button, textarea');
    box?.focus();
  }, [focusAttempt, errors]);

  async function search() {
    if (query.trim().length < 2) return;
    setSearching(true);
    setSearchError(null);
    try { setFound((await api.locations(query.trim())).locations); }
    catch (cause) { setFound(null); setSearchError(cause); }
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
    if (Object.keys(next).length || startMs === null || endMs === null || !postUrn) { setFocusAttempt(value => value + 1); return; }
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

  const noCampaigns = campaigns.length === 0;
  return <Modal wide title={s.text('حملة لينكدإن جديدة', 'New LinkedIn campaign')} onClose={onClose} footer={<>
    <button className="app-btn li-tap" onClick={onClose}>{s.text('إلغاء', 'Cancel')}</button>
    <button type="submit" form="linkedin-campaign-form" className="app-btn primary li-tap" disabled={busy || noCampaigns}
      aria-describedby={noCampaigns ? 'linkedin-no-campaigns' : undefined}>{busy ? s.text('جارٍ الإنشاء…', 'Creating…') : s.text('أنشئها متوقفة', 'Create paused')}</button>
  </>}>
    <div className="linkedin-campaign-form">
      <p className="app-notice">{s.text('تُنشأ مجموعة الحملات والحملة والإعلان دون تشغيل. لا يبدأ أي إنفاق، والتشغيل خطوة منفصلة.', 'The campaign group, campaign and ad are created without turning on. No spending starts; turn-on is separate.')}</p>
      {noCampaigns && <p id="linkedin-no-campaigns" className="li-reason">{s.text('لا توجد حملة وصل متاحة: كل حملة لها أو كان لها تشغيل على لينكدإن، أو لم تُنشأ حملة بعد. ', 'No Wassel campaign is free: each one already has or had a LinkedIn run, or none exists yet. ')}
        {onNewLocalCampaign && <button type="button" className="app-btn li-tap" onClick={() => { onClose(); onNewLocalCampaign(); }}>{s.text('حملة وصل جديدة', 'New Wassel campaign')}</button>}</p>}
      <ErrorNotice error={error ? linkedinAdsErrorText(error, s.ar) : null} />
      <form noValidate id="linkedin-campaign-form" ref={formRef} onSubmit={event => { event.preventDefault(); void submit(); }}>
        <div className="app-fields">
          <div className="app-field full" data-field="campaign"><SearchPicker label={s.text('حملة وصل', 'Wassel campaign')} value={campaignId}
            options={campaigns.map(campaign => ({ value: campaign.id, label: campaign.name }))} onChange={setCampaignId}
            placeholder={s.text('اختر حملة', 'Choose a campaign')} />{errors.campaign && <small role="alert">{errors.campaign}</small>}</div>
          <Field label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')} error={errors.budget}><input required aria-label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')}
            data-field="budget" aria-invalid={Boolean(errors.budget)} type="number" min="0.01" step="0.01" value={budget} onChange={event => setBudget(event.target.value)} /></Field>
          <Field label={s.text('لغة الحملة', 'Campaign language')} hint={s.text('لغة الأعضاء الذين يرون الإعلان.', 'The language of the members who see the ad.')}><ChoiceButtons label={s.text('لغة الحملة', 'Campaign language')}
            value={locale} options={[{ value: 'ar', label: s.text('العربية', 'Arabic') }, { value: 'en', label: s.text('الإنجليزية', 'English') }]}
            onChange={value => setLocale(value as 'ar' | 'en')} /></Field>
          <div className="app-field" data-field="start"><DateTimePicker label={s.text('البداية (بتوقيت الرياض)', 'Start (Riyadh time)')} value={start} onChange={setStart} from="00:00" to="23:45" step={15} />{errors.start && <small role="alert">{errors.start}</small>}</div>
          <div className="app-field" data-field="end"><DateTimePicker label={s.text('النهاية (بتوقيت الرياض)', 'End (Riyadh time)')} value={end} onChange={setEnd} from="00:00" to="23:45" step={15} />{errors.end && <small role="alert">{errors.end}</small>}</div>
          <div className="app-field full" data-field="locations">
            <label htmlFor="linkedin-location-search">{s.text('المواقع', 'Locations')}</label>
            <div className="pa-actions">
              <input id="linkedin-location-search" aria-label={s.text('ابحث عن موقع', 'Search for a location')} value={query} onChange={event => setQuery(event.target.value)}
                aria-describedby="linkedin-location-hint" onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }} />
              <button type="button" className="app-btn li-tap" disabled={searching || query.trim().length < 2} onClick={() => void search()}>{searching ? s.text('جارٍ البحث…', 'Searching…') : s.text('بحث', 'Search')}</button>
            </div>
            <small id="linkedin-location-hint">{atLimit ? s.text('الحد 10 مواقع', 'The limit is 10 locations') : s.text('ابحث بالإنجليزية، مثل Riyadh أو Saudi Arabia.', 'Search in English, for example Riyadh or Saudi Arabia.')}</small>
            {searchError ? <small role="alert">{linkedinAdsErrorText(searchError, s.ar)}</small> : null}
            {errors.locations && <small role="alert">{errors.locations}</small>}
            {found && found.length === 0 && <small>{s.text('لا توجد نتائج.', 'No results.')}</small>}
            {found && found.length > 0 && <ul className="pa-location-results">{found.filter(item => !locations.some(chosen => chosen.urn === item.urn)).map(item => <li key={item.urn}>
              <button type="button" className="app-btn li-tap" disabled={atLimit} aria-describedby={atLimit ? 'linkedin-location-hint' : undefined}
                onClick={() => setLocations(current => [...current, item])}><bdi>{item.name}</bdi> · {s.text('إضافة', 'Add')}</button>
            </li>)}</ul>}
            {locations.length > 0 && <ul className="pa-location-chosen" aria-label={s.text('المواقع المختارة', 'Chosen locations')}>{locations.map(item => <li key={item.urn}>
              <bdi>{item.name}</bdi>
              <button type="button" className="app-btn li-tap li-remove" aria-label={s.text(`إزالة ${item.name}`, `Remove ${item.name}`)} onClick={() => setLocations(current => current.filter(chosen => chosen.urn !== item.urn))}><X size={16} aria-hidden="true" /></button>
            </li>)}</ul>}
          </div>
          <Field full label={s.text('منشور صفحتك على لينكدإن', 'Your LinkedIn Page post')} error={errors.post} hint={s.text('انسخ رابط المنشور من لينكدإن. يروّج الإعلان هذا المنشور كما هو.', 'Copy the post’s link from LinkedIn. The ad promotes this post as it is.')}>
            <input required aria-label={s.text('منشور صفحتك على لينكدإن', 'Your LinkedIn Page post')} data-field="post" aria-invalid={Boolean(errors.post)} value={post} onChange={event => setPost(event.target.value)} /></Field>
        </div>
      </form>
      <p className="app-muted">{s.text('لا يجوز استخدام أدوات لينكدإن للتمييز على أساس الخصائص الشخصية مثل الجنس أو العمر أو العرق أو الأصل الإثني. ', 'LinkedIn tools may not be used to discriminate based on personal characteristics such as gender, age, race, or ethnicity. ')}
        <a className="li-policy-link" href="https://www.linkedin.com/help/lms/answer/86856" target="_blank" rel="noopener noreferrer">{s.text('سياسة لينكدإن', 'LinkedIn policy')}</a></p>
    </div>
  </Modal>;
}
