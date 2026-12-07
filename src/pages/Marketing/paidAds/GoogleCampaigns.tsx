import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import {
  googleAdsApi, GoogleRequestError, type CreateGoogleCampaignInput, type GoogleAdsApi,
  type GoogleCampaign, type GoogleCampaignsView,
} from '@/lib/googleAds/client';
import { googleAdsErrorText, googleRefusedField, googleRefusedFieldNote, googleRefusedRowText, type GoogleRefusedField } from '@/lib/googleAds/errors';
import { GOOGLE_TOTAL_BUDGET_DAYS, googleWholeDays, riyadhToday } from '@/lib/googleAds/schedule';
import { planApi, type PlanApi, type WalletSummary } from '@/pages/Settings/Plan/planApi';
import { ErrorNotice, StudioEmpty, useStudio } from '../StudioWorkspace';
import { Field, Modal } from '../StudioForms';
import { formats } from '../StudioMetaNumbers';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { formatDate } from '@/components/ui/standard/dates';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import FeeNotice from './FeeNotice';
import { exactHoldAmount } from '@/lib/ads/holdAmount';
import { CampaignStatusChip, type CampaignState } from './CampaignStatusChip';
import { GoogleCampaignEdit } from './GoogleCampaignEdit';

/** Kept for existing callers; the platform-neutral helper is src/lib/ads/holdAmount.ts. */
export const exactGoogleHoldAmount = exactHoldAmount;

/** A message kept in both languages, so it follows a language switch after it was shown. */
type NoticeText = readonly [ar: string, en: string];
const say = (ar: string, en: string): NoticeText => [ar, en];

function textLines(value: string): string[] {
  return value.split('\n').map(line => line.trim()).filter(Boolean);
}

function wallTime(value: string): string | null {
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value.replace('T', ' ')}:00`
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value) ? value.replace('T', ' ') : null;
  if (!normalized) return null;
  const [day, time] = normalized.split(' ');
  const timestamp = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== day
    || Number(time!.slice(0, 2)) > 23 || Number(time!.slice(3, 5)) > 59 || Number(time!.slice(6, 8)) > 59) return null;
  return normalized;
}

function campaignStatus(row: GoogleCampaign, ar: boolean): { label: string; state: CampaignState; ended: boolean } {
  // A refused create never runs or ends. Google is named only when its own words were kept.
  if (row.status === 'refused') {
    return row.google_reason ? { label: ar ? 'رفضتها Google' : 'Refused by Google', state: 'failed', ended: true }
      : { label: ar ? 'لم تُنشأ' : 'Not created', state: 'failed', ended: true };
  }
  if (row.status === 'ending')return { label: ar ? 'تنتهي' : 'Ending', state: 'ending', ended: true };
  const ended = row.status === 'ENDED' || row.hold?.status === 'closed' || Date.parse(row.ends_at) <= Date.now();
  if (ended) return { label: ar ? 'منتهية' : 'Ended', state: 'ended', ended: true };
  if (row.status === 'ENABLED') return { label: ar ? 'تعمل' : 'On', state: 'on', ended: false };
  if (row.status === 'PAUSED') return { label: ar ? 'متوقفة' : 'Paused', state: 'paused', ended: false };
  return { label: ar ? 'تحتاج تحققاً' : 'Needs checking', state: 'checking', ended: false };
}

export default function GoogleCampaigns({ api = googleAdsApi, wallet = planApi }: { api?: GoogleAdsApi; wallet?: Pick<PlanApi, 'summary'> }) {
  const s = useStudio();
  const enabled = serviceOn('/api/google-ads');
  const canPush = useHas('marketing', 'campaigns.push');
  const canActivate = useHas('marketing', 'campaigns.activate');
  const canBudget = useHas('marketing', 'campaigns.budget');
  const [data, setData] = useState<GoogleCampaignsView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<NoticeText | null>(null);
  const [busy, setBusy] = useState('');
  const [creating, setCreating] = useState(false);
  const [turnOn, setTurnOn] = useState<GoogleCampaign | null>(null);
  const [ending, setEnding] = useState<GoogleCampaign | null>(null);
  const [editing, setEditing] = useState<GoogleCampaign | null>(null);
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
  // The customer's own Google Ads billing pays Google: no fee notice, no wallet hold (decision C).
  const clientPays = data?.payer === 'client';
  useEffect(() => {
    let live = true;
    if (!turnOn || clientPays) return;
    setBalance(null);
    setBalanceError(false);
    wallet.summary().then(value => { if (live) setBalance(value); }).catch(() => { if (live) setBalanceError(true); });
    return () => { live = false; };
  }, [turnOn, clientPays, wallet, balanceRetry]);

  async function run(action: 'activate' | 'pause' | 'end' | 'recheck' | 'sync', externalId: string) {
    setBusy(`${action}:${externalId}`);
    setError(null);
    setNotice(null);
    const noHold = data?.campaigns.find(row => row.external_id === externalId)?.hold === null;
    try {
      const result = action === 'activate' ? await api.activate(externalId)
        : action === 'pause' ? await api.pause(externalId)
          : action === 'end' ? await api.end(externalId)
            : action === 'recheck' ? await api.recheck(externalId) : await api.sync(externalId);
      if (action === 'recheck' && noHold && result.hold_released !== true && result.hold_kept !== true) {
        setNotice(result.state !== 'confirmed'
          ? say('لم تتأكد حالة الحملة في Google بعد.', 'Google’s campaign state is still unclear.')
          : result.status === 'PAUSED' ? say('أكدت Google إيقاف الحملة.', 'Google confirmed the campaign is paused.')
            : say('أكدت Google أن الحملة تعمل.', 'Google confirmed that the campaign is on.'));
        await load();
        return;
      }
      if (action === 'recheck') {
        setNotice(result.state !== 'confirmed'
          ? say('لم تتأكد حالة الحملة في Google بعد. لم يتغير الحجز.', 'Google’s campaign state is still unclear. The hold was not changed.')
          : result.status === 'PAUSED'
            ? result.hold_released === true
              ? say('أكدت Google إيقاف الحملة، وأُلغي الحجز لعدم وجود إنفاق مسجل.', 'Google confirmed the campaign is paused; the hold with no recorded spend was released.')
              : say('أكدت Google إيقاف الحملة، والحجز باقٍ حتى التسوية أو تاريخ الانتهاء.', 'Google confirmed the campaign is paused; its hold remains until settlement or the end date.')
            : say('أكدت Google أن الحملة تعمل، والحجز باقٍ.', 'Google confirmed that the campaign is on; its hold remains.'));
        await load();
        return;
      }
      if (result.state && result.state !== 'confirmed') {
        throw new GoogleRequestError(502, action === 'activate' ? result.state === 'failed' ? 'enable_refused' : 'enable_unconfirmed' : action === 'pause' || action === 'end' ? 'pause_unconfirmed' : 'google_unavailable');
      }
      setNotice(action === 'activate' ? result.payer === 'client'
        ? say('أكدت Google تشغيل الحملة. تفوتر Google حساب Google Ads الخاص بك، ولم يُحجز أي مبلغ في محفظتك.', 'Google confirmed that the campaign is on. Google bills your own Google Ads account; nothing was held in your wallet.')
        : say('أكدت Google تشغيل الحملة.', 'Google confirmed that the campaign is on.')
        : action === 'pause' ? noHold ? say('أكدت Google إيقاف الحملة.', 'Google confirmed the campaign is paused.')
          : say('أكدت Google إيقاف الحملة. يعود المبلغ غير المستخدم بعد التسوية أو تاريخ الانتهاء.', 'Google confirmed the campaign is paused. Unused money returns after settlement or the end date.')
          : action === 'end' ? result.status === 'ENDED' && result.hold_closed === false
            ? say('انتهت الحملة. لم يُحجز أي مبلغ، فلا شيء يُعاد.', 'The campaign has ended. Nothing was held, so there is nothing to return.')
            : result.status === 'ENDED'
              ? say('انتهت الحملة وسُوّي إنفاقها.', 'The campaign has ended and its spend was settled.')
              : say('تنتهي الحملة. يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف Google المتأخرة.', 'The campaign is ending. Unused money returns after 24 hours, once late Google costs are settled.')
            : result.hold_id === null
              ? say('حُدّثت أرقام Google. لا يُسوّى أي مبلغ من محفظتك؛ تفوتر Google حسابك مباشرة.', 'Google’s numbers were updated. Nothing is settled from your wallet; Google bills your own account.')
              : say('حُدّثت تكلفة Google والتسوية.', 'Google cost and settlement were updated.'));
      await load();
    } catch (cause) { setError(cause); }
    finally { setBusy(''); }
  }

  const availableCampaigns = useMemo(() => s.data.campaigns.filter(campaign => !s.project || campaign.project_id === s.project), [s.data.campaigns, s.project]);
  if (!enabled) return null;

  const customer = data?.customer ?? null;
  const customerReady = customer?.connected === true && customer.currency === 'SAR';
  const feeAccepted = data?.fee_notice_enabled === true && data.fee_notice.accepted;
  const billing = data?.billing ?? null;
  const activationReason = clientPays ? '' : !data?.fee_notice_enabled
    ? s.text('لا يمكن التشغيل قبل تفعيل إشعار رسوم وصل.', "Turning on needs Wassel's fee notice, which is not switched on yet.")
    : !feeAccepted ? s.text('وافق على إشعار الرسوم أعلاه', 'Accept the fee notice above')
      : billing === null ? s.text('لا يمكن لوصل الدفع لـ Google بعد.', "Wassel can't pay Google yet.")
        : billing.billing_status === 'stop_requested' ? s.text('الدفع موقوف — راجع إعداد الدفع', 'Payment stopped — check the billing setup')
          : billing.wassel_payer !== true
            ? s.text('وصل ليست الجهة الدافعة بعد — أكمل الربط وإعداد الدفع من الحسابات المتصلة.', "Wassel isn't the payer yet — finish the link and billing setup in Connections.")
            : '';
  const holdAmount = turnOn && data ? Number(exactGoogleHoldAmount(turnOn.lifetime_budget, data.fee_notice.fee_pct)) : 0;
  const insufficient = Boolean(turnOn && balance && balance.available_sar < holdAmount);
  return <section className="pa-local google-campaigns" aria-labelledby="google-campaigns-title">
    <div className="app-section-head">
      <div>
        <h2 id="google-campaigns-title">{s.text('حملاتك على Google', 'Your Google campaigns')}</h2>
        <p>{clientPays
          ? s.text('حملات بحث تُنشأ متوقفة. عند تشغيلها تفوترها Google على حساب Google Ads الخاص بك، ولا يُحجز أي مبلغ في محفظتك.', 'Search campaigns are created paused. When one turns on, Google bills your own Google Ads account; nothing is held in your wallet.')
          : s.text('حملات بحث تُنشأ متوقفة، ولا تعمل إلا بعد إشعار الرسوم والتحقق من الدفع والمحفظة.', 'Search campaigns are created paused and turn on only after fee, payer and wallet checks.')}</p>
      </div>
      <div className="app-actions">
        {canPush && <button className="app-btn" disabled={!customerReady} onClick={() => setCreating(true)}>{s.text('حملة Google Search جديدة', 'New Google Search campaign')}</button>}
      </div>
    </div>
    {data && !customerReady && <p className="app-muted">{s.text('إنشاء حملة يحتاج حساب Google Ads متصلاً بالريال السعودي. ', 'Creating a campaign needs a connected Google Ads account in Saudi riyals. ')}<Link to={s.href('/m/connections')}>{s.text('الحسابات المتصلة', 'Connections')}</Link></p>}
    <ErrorNotice error={error ? googleAdsErrorText(error, s.ar) : null} />
    {Boolean(error) && <button className="app-btn" onClick={() => void load()}>{s.text('إعادة المحاولة', 'Retry')}</button>}
    {notice && <div className="app-notice" role="status">{s.text(notice[0], notice[1])}</div>}
    {!data && !error && <div className="app-loading" role="status">{s.text('جارٍ تحميل حملات Google…', 'Loading Google campaigns…')}</div>}
    {data && <>
      {!customerReady ? <div className="app-notice">
        <AlertCircle size={17} />
        <span>{customer?.currency && customer.currency !== 'SAR'
          ? s.text('حساب Google المختار ليس بالريال السعودي. ', 'The chosen Google account is not in Saudi riyals. ')
          : s.text('اختر حساب Google Ads متصلاً من الحسابات المتصلة. ', 'Choose a connected Google Ads account in Connections. ')}
          <Link to={s.href('/m/connections')}>{s.text('الحسابات المتصلة', 'Connections')}</Link></span>
      </div> : <p><bdi>{customer!.customer_id_dashed} · {customer!.display_name}</bdi></p>}

      {clientPays
        ? customerReady && <div className="app-notice" data-testid="google-client-pays">
          <AlertCircle size={17} />
          <span>{s.text('تفوتر Google حساب Google Ads هذا مباشرة، ولا يُحجز أي مبلغ من محفظتك. يتحقق كل تشغيل أولاً في Google Ads من وجود إعداد دفع معتمد في الحساب.', 'Google bills this Google Ads account directly, and nothing is held from your wallet. Each turn-on first checks in Google Ads that the account has an approved billing setup.')}</span>
        </div>
        : !data.fee_notice_enabled
          ? <div className="app-notice"><AlertCircle size={17} /><span>{activationReason}</span></div>
          : !data.fee_notice.accepted && <FeeNotice route="google_ads" onAccepted={() => void load()} />}
      {billing && !clientPays && <div className="app-notice">
        <AlertCircle size={17} />
        <span>{billing.billing_status === 'stop_requested'
          ? s.text('الخطوة التالية: أنهِ إعداد الدفع النشط من إعدادات الفوترة في Google Ads أو عبر دعم Google. لا تتيح وصل تشغيل أي حملة بعد طلب الإيقاف.', 'Next step: end the active billing setup in Google Ads billing settings or through Google support. Wassel blocks every turn-on after a stop request.')
          : billing.wassel_payer
            ? s.text('وصل هي الجهة الدافعة؛ يمكن تشغيل الحملات', 'Wassel is the payer; campaigns can be turned on')
            : billing.link_status !== 'active' ? s.text('الخطوة التالية: اربط الحساب بوصل من إعداد الدفع.', 'Next step: link the account to Wassel from billing setup.')
              : s.text('الخطوة التالية: أكمل إعداد الدفع ثم تحقق منه قبل تشغيل أي حملة.', 'Next step: complete billing setup and check it before turning on any campaign.')}
          {billing.wassel_payer !== true && <>{' '}<Link to={s.href('/m/connections')}>{s.text('إعداد الدفع', 'Billing setup')}</Link></>}</span>
      </div>}
      {(data.outside_spend_events ?? []).length > 0 && <div className="app-notice" role="status">
        <AlertCircle size={17} /><span>{s.text('وُجدت حملات خارج وصل أو إنفاق سابق عليها؛ لا يمكن التراجع عن الإنفاق السابق. ', 'Outside campaigns or past spend were found; past spend cannot be undone. ')}
          {(data.outside_spend_events ?? []).map(event => <span key={`${event.created_at}:${event.campaign_name}`} style={{ display: 'block' }}>
            <bdi>{event.campaign_name}</bdi>{': '}{event.paused ? s.text('أُوقفت تلقائياً', 'Paused automatically') : s.text('لم يتأكد إيقافها', 'Pause was not confirmed')}
            {event.cost_micros === '0' ? s.text('؛ سُجّلت في ', '; recorded on ') : s.text('؛ يزول المنع في ', '; the block clears on ')}
            <bdi>{formatDate(event.clears_on, new Date(), s.ar ? 'ar' : 'en')}</bdi>
            {event.cost_micros !== '0' && s.text(' عندما يخرج الإنفاق من نافذة 30 يوماً.', ' when that spend leaves the 30-day window.')}
          </span>)}</span>
      </div>}

      {data.campaigns.length === 0 ? <StudioEmpty icon="campaign" title={s.text('لا توجد حملات Google بعد', 'No Google campaigns yet')}
        description={s.text('أنشئ حملة Search متوقفة. لا يبدأ أي إنفاق عند الإنشاء.', 'Create a paused Search campaign. Creation starts no spending.')} /> : <div className="app-table-wrap pa-table-wrap">
        <table className="app-table pa-table">
          <thead><tr>{[
            s.text('الاسم', 'Name'), s.text('الحالة', 'Status'), s.text('الميزانية الكاملة', 'Lifetime budget'), s.text('المحجوز', 'Held'),
            s.text('المشحون حتى الآن', 'Charged so far'), s.text('تكلفة Google (30 يوماً)', 'Google cost (30 days)'),
            s.text('النقرات', 'Clicks'), s.text('مرات الظهور', 'Impressions'), s.text('الإجراء', 'Action'),
          ].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{data.campaigns.map(row => {
            const status = campaignStatus(row, s.ar);
            return <tr key={row.external_id ?? `ref:${row.campaign_id}`}>
              <td className="app-title-cell" data-label={s.text('الاسم', 'Name')}><Link to={s.href(`/m/campaigns/${row.campaign_id}`)}>{row.name}</Link></td>
              <td data-label={s.text('الحالة', 'Status')}><CampaignStatusChip state={status.state}>{status.label}</CampaignStatusChip>
                {row.status === 'refused' && <span className="app-muted pa-status-note" data-testid="google-refused-reason">{googleRefusedRowText(row.google_reason, s.ar)}</span>}
                {row.status === 'ending' && <span className="app-muted pa-status-note">{s.text('يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف Google المتأخرة.', 'Unused money returns after 24 hours, once late Google costs are settled.')}</span>}</td>
              <td data-label={s.text('الميزانية الكاملة', 'Lifetime budget')}><bdi>{f.money(row.lifetime_budget)}</bdi></td>
              <td data-label={s.text('المحجوز', 'Held')}><bdi>{f.money(row.hold?.amount_held)}</bdi></td>
              <td data-label={s.text('المشحون حتى الآن', 'Charged so far')}><bdi>{f.money(row.hold?.amount_settled)}</bdi></td>
              <td data-label={s.text('تكلفة Google (30 يوماً)', 'Google cost (30 days)')}><bdi>{f.money(row.google_cost)}</bdi></td>
              <td data-label={s.text('النقرات', 'Clicks')}>{f.n(row.clicks)}</td>
              <td data-label={s.text('مرات الظهور', 'Impressions')}>{f.n(row.impressions)}</td>
              <td data-label={s.text('الإجراء', 'Action')}><div className="pa-actions">
                {row.status === 'PAUSED' && !status.ended && canActivate && (clientPays || (feeAccepted && billing?.wassel_payer === true)
                  ? <button className="app-btn" disabled={Boolean(busy)} onClick={() => setTurnOn(row)}>{s.text('تشغيل', 'Turn on')}</button>
                  : <span className="app-muted">{activationReason}</span>)}
                {['enabling', 'enable_unclear'].includes(row.status) && canPush && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('recheck', row.external_id)}>
                  <RefreshCw size={14} className={busy === `recheck:${row.external_id}` ? 'app-spin' : ''} />{s.text('تحقق في Google', 'Check at Google')}
                </button>}
                {['PAUSED', 'ENABLED'].includes(row.status) && !status.ended && (canPush || canBudget) && <button className="app-btn" disabled={Boolean(busy)} onClick={() => setEditing(row)}>{s.text('تعديل', 'Edit')}</button>}
                {row.status === 'ENABLED' && canPush && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('pause', row.external_id)}>{s.text('إيقاف', 'Pause')}</button>}
                {['PAUSED', 'ENABLED', 'ending'].includes(row.status) && canPush && <button className="app-btn" disabled={Boolean(busy)} onClick={() => setEnding(row)}>{row.status === 'ending' ? s.text('إعادة المحاولة', 'Try again') : row.hold === null ? s.text('إنهاء الحملة', 'End campaign') : s.text('إنهاء وإرجاع المبلغ غير المستخدم', 'End and return unused money')}</button>}
                {(row.hold?.status === 'open' || (row.hold === null && ['ENABLED', 'PAUSED', 'ending', 'ENDED'].includes(row.status))) && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('sync', row.external_id)}>
                  <RefreshCw size={14} className={busy === `sync:${row.external_id}` ? 'app-spin' : ''} />{s.text('تحديث الأرقام', 'Update numbers')}
                </button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    </>}
    {creating && <GoogleCampaignForm campaigns={availableCampaigns} api={api} onClose={() => setCreating(false)} onCreated={async () => {
      setCreating(false);
      setNotice(say('أُنشئت حملة Google متوقفة. لم يبدأ أي إنفاق.', 'The Google campaign was created paused. No spending has started.'));
      await load();
    }} />}
    {turnOn && data && clientPays && <Modal title={s.text('تشغيل حملة Google', 'Turn on Google campaign')} onClose={() => setTurnOn(null)} footer={<>
      <button className="app-btn" onClick={() => setTurnOn(null)}>{s.text('إلغاء', 'Cancel')}</button>
      <button className="app-btn primary" disabled={Boolean(busy)} onClick={() => { const row = turnOn; setTurnOn(null); void run('activate', row.external_id); }}>
        {s.text('شغّل', 'Turn on')}
      </button>
    </>}>
      <p><strong><bdi>{turnOn.name}</bdi></strong></p>
      <div className="app-notice" data-testid="google-client-pays-turn-on"><AlertCircle size={17} /><span>
        {s.text('تفوتر Google حساب Google Ads الخاص بك عن هذه الحملة. لا يُحجز أي مبلغ في محفظتك. يتحقق التشغيل أولاً في Google Ads من وجود إعداد دفع معتمد في الحساب، ثم تُشغَّل الحملة.', 'Google bills your own Google Ads account for this campaign. Nothing is held in your wallet. Turning on first checks in Google Ads that the account has an approved billing setup, then turns the campaign on.')}
      </span></div>
      <p>{s.text('الميزانية الكاملة (تفوترها Google على حسابك): ', 'Lifetime budget (Google bills your account): ')}<strong><bdi>{f.money(turnOn.lifetime_budget)}</bdi></strong></p>
    </Modal>}
    {turnOn && data && !clientPays && <Modal title={s.text('تشغيل حملة Google', 'Turn on Google campaign')} onClose={() => setTurnOn(null)} footer={<>
      <button className="app-btn" onClick={() => setTurnOn(null)}>{s.text('إلغاء', 'Cancel')}</button>
      <button className="app-btn primary" disabled={Boolean(busy) || !balance || insufficient} onClick={() => { const row = turnOn; setTurnOn(null); void run('activate', row.external_id); }}>
        {s.text('احجز وشغّل', 'Hold and turn on')}
      </button>
    </>}>
      <p><strong>{turnOn.name}</strong></p>
      <div className="app-notice"><AlertCircle size={17} /><span>
        {s.text('ستتحقق وصل من الرسوم والجهة الدافعة والإنفاق الآخر، ثم تحجز من محفظتك قبل تشغيل الحملة.', 'Wassel checks the fee, live payer and outside spend, then holds your wallet amount before turning on the campaign.')}
      </span></div>
      <p>{s.text('الميزانية الكاملة: ', 'Lifetime budget: ')}<strong><bdi>{f.money(turnOn.lifetime_budget)}</bdi></strong><br />
        {s.text('رسوم وصل: ', 'Wassel fee: ')}<strong><bdi>{f.money(turnOn.lifetime_budget * data.fee_notice.fee_pct / 100)} ({f.pct(data.fee_notice.fee_pct)})</bdi></strong><br />
        {s.text('المبلغ الذي سيُحجز بالضبط: ', 'Exact amount to be held: ')}<strong data-testid="google-hold-amount"><bdi>{f.money(holdAmount)}</bdi></strong><br />
        {s.text('الرصيد المتاح في المحفظة: ', 'Available wallet balance: ')}<strong><bdi>{balance ? f.money(balance.available_sar) : '…'}</bdi></strong></p>
      {balanceError && <div className="app-notice danger" role="alert">{s.text('تعذر قراءة الرصيد المتاح. ', 'The available balance could not be read. ')}<button className="app-btn" onClick={() => setBalanceRetry(value => value + 1)}>{s.text('إعادة المحاولة', 'Retry')}</button></div>}
      {insufficient && <div className="app-notice danger" role="alert">{s.text('الرصيد المتاح لا يكفي لهذا الحجز. ', 'The available balance is insufficient for this hold. ')}<Link to={s.href('/settings/plan')}>{s.text('اشحن المحفظة من إعدادات الباقة', 'Top up in Plan settings')}</Link></div>}
    </Modal>}
    {editing && <GoogleCampaignEdit api={api} campaign={editing} canBudget={canBudget} canPush={canPush} onClose={() => setEditing(null)} onChanged={load} />}
    {ending && <Modal title={s.text('إنهاء حملة Google', 'End Google campaign')} onClose={() => setEnding(null)} footer={<>
      <button className="app-btn" onClick={() => setEnding(null)}>{s.text('إلغاء', 'Cancel')}</button>
      <button className="app-btn primary" disabled={Boolean(busy)} onClick={() => { const row = ending; setEnding(null); void run('end', row.external_id); }}>{ending.hold === null ? s.text('أوقف وأنهِ', 'Pause and end') : s.text('أوقف وابدأ الإنهاء', 'Pause and start ending')}</button>
    </>}>
      <p><strong><bdi>{ending.name}</bdi></strong></p>
      {ending.hold === null ? <p>{s.text('تُوقَف الحملة أولاً ثم تُسجَّل منتهية. لا يوجد مبلغ محجوز في محفظتك، فلا شيء يُعاد؛ تفوتر Google حساب Google Ads الخاص بك عن الإنفاق حتى الآن. لا يمكن تشغيل الحملة بعد إنهائها.', 'The campaign is paused first, then marked ended. Nothing is held in your wallet, so there is nothing to return; Google bills your own Google Ads account for spend so far. The campaign cannot be turned on after ending.')}</p>
        : <p>{s.text('ستوقف وصل الحملة أولاً، ولن يتغير الحجز إذا لم يتأكد الإيقاف. بعد تأكيد الإيقاف تسجّل وصل طلب الإنهاء وتسوّي ما تبلغه Google الآن. يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف Google المتأخرة. لا يمكن تشغيل الحملة بعد إنهائها.', 'Wassel pauses the campaign first, and the hold stays unchanged if pause is not confirmed. After a confirmed pause, Wassel records the ending request and settles the spend Google reports now. Unused money returns after 24 hours, once late Google costs are settled. The campaign cannot be turned on after ending.')}</p>}
    </Modal>}
  </section>;
}

type FormErrorKey = 'campaign' | 'budget' | 'start' | 'end' | 'keywords' | 'headlines' | 'descriptions' | 'finalUrl';
/** The form field behind each field name the Google route can refuse. */
const REFUSED_FIELD_KEY: Record<GoogleRefusedField, FormErrorKey> = {
  campaign_id: 'campaign', lifetime_budget: 'budget', start_date_time: 'start', end_date_time: 'end',
  keywords: 'keywords', headlines: 'headlines', descriptions: 'descriptions', final_url: 'finalUrl',
};

function GoogleCampaignForm({ campaigns, api, onClose, onCreated }: {
  campaigns: WorkspaceData['campaigns'];
  api: Pick<GoogleAdsApi, 'create'>;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const s = useStudio();
  const [campaignId, setCampaignId] = useState('');
  const [budget, setBudget] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [keywords, setKeywords] = useState('');
  const [matchType, setMatchType] = useState<'EXACT' | 'PHRASE' | 'BROAD'>('EXACT');
  const [headlines, setHeadlines] = useState('');
  const [descriptions, setDescriptions] = useState('');
  const [finalUrl, setFinalUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Kept in both languages, so a message shown before a language switch follows it.
  const [errors, setErrors] = useState<Partial<Record<FormErrorKey, NoticeText>>>({});
  // When the route refuses a field it names it; the note sits under that field, in the current language.
  const refused = googleRefusedField(error);
  const fieldError = (key: FormErrorKey): string | undefined => {
    const own = errors[key];
    if (own) return s.text(own[0], own[1]);
    return refused && REFUSED_FIELD_KEY[refused] === key ? googleRefusedFieldNote(s.ar) : undefined;
  };
  const headlineLines = textLines(headlines);
  const descriptionLines = textLines(descriptions);
  const longestHeadline = Math.max(0, ...headlineLines.map(line => line.length));
  const longestDescription = Math.max(0, ...descriptionLines.map(line => line.length));
  // The whole days Google will run for the chosen times, shown under the dates before anything is sent.
  const chosenStart = wallTime(start), chosenEnd = wallTime(end);
  const span = chosenStart && chosenEnd && chosenStart < chosenEnd ? googleWholeDays(chosenStart, chosenEnd) : null;

  async function submit() {
    setError(null);
    const startTime = wallTime(start), endTime = wallTime(end);
    const keywordLines = textLines(keywords);
    const numericBudget = Number(budget);
    const next: Partial<Record<FormErrorKey, NoticeText>> = {};
    if (!campaigns.some(campaign => campaign.id === campaignId)) next.campaign = say('اختر حملة وصل.', 'Choose a Wassel campaign.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(budget) || !Number.isFinite(numericBudget) || numericBudget <= 0) next.budget = say('أدخل ميزانية موجبة بحد أقصى منزلتين عشريتين.', 'Enter a positive budget with at most two decimal places.');
    if (!startTime) next.start = say('أدخل وقت بداية صحيحاً.', 'Enter a valid start time.');
    if (!endTime) next.end = say('أدخل وقت نهاية صحيحاً.', 'Enter a valid end time.');
    else if (startTime && startTime >= endTime) next.end = say('يجب أن تكون النهاية بعد البداية.', 'The end must follow the start.');
    else if (startTime) {
      // Google's own date rules for a total budget (src/lib/googleAds/schedule.ts), checked before sending.
      const days = googleWholeDays(startTime, endTime);
      const { min, max } = GOOGLE_TOTAL_BUDGET_DAYS;
      if (days.first < riyadhToday()) next.start = say('هذه البداية في الماضي، ولا تقبلها Google. اختر اليوم أو يوماً بعده (بتوقيت الرياض).', 'This start is in the past, and Google won’t take it. Choose today or a later day (Riyadh time).');
      else if (days.days < min) next.end = say(`مع الميزانية الكاملة تحتاج Google ${min} أيام كاملة على الأقل، من 12:00 ص إلى 12:00 ص بتوقيت الرياض. الأيام الكاملة هنا: ${days.days}.`, `With a total budget, Google needs at least ${min} whole days, from 12:00 am to 12:00 am Riyadh time. Whole days here: ${days.days}.`);
      else if (days.days > max) next.end = say(`مع الميزانية الكاملة تقبل Google ${max} يوماً على الأكثر. الأيام الكاملة هنا: ${days.days}.`, `With a total budget, Google takes at most ${max} days. Whole days here: ${days.days}.`);
    }
    if (keywordLines.length < 1 || keywordLines.length > 20 || keywordLines.some(line => line.length > 80)) next.keywords = say('أدخل من كلمة مفتاحية إلى 20، كل واحدة في سطر وبحد أقصى 80 حرفاً.', 'Enter 1–20 keywords, one per line, with at most 80 characters each.');
    if (headlineLines.length < 3 || headlineLines.length > 15 || longestHeadline > 30 || new Set(headlineLines).size !== headlineLines.length) next.headlines = say('أدخل من 3 إلى 15 عنواناً مختلفاً، كل واحد في سطر وبحد أقصى 30 حرفاً.', 'Enter 3–15 distinct headlines, one per line, with at most 30 characters each.');
    if (descriptionLines.length < 2 || descriptionLines.length > 4 || longestDescription > 90 || new Set(descriptionLines).size !== descriptionLines.length) next.descriptions = say('أدخل من وصفين إلى 4 أوصاف مختلفة، كل واحد في سطر وبحد أقصى 90 حرفاً.', 'Enter 2–4 distinct descriptions, one per line, with at most 90 characters each.');
    try {
      const url = new URL(finalUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) next.finalUrl = say('أدخل رابط HTTPS عاماً لصفحة الهبوط.', 'Enter a public HTTPS landing-page URL.');
    } catch { next.finalUrl = say('أدخل رابط HTTPS عاماً لصفحة الهبوط.', 'Enter a public HTTPS landing-page URL.'); }
    setErrors(next);
    if (Object.keys(next).length || !startTime || !endTime) return;
    const input: CreateGoogleCampaignInput = {
      campaign_id: campaignId, lifetime_budget: numericBudget, start_date_time: startTime, end_date_time: endTime,
      keywords: keywordLines.map(text => ({ text, match_type: matchType })), headlines: headlineLines, descriptions: descriptionLines, final_url: finalUrl,
    };
    setBusy(true);
    try {
      const result = await api.create(input);
      if (result.state !== 'confirmed') {
        // A refusal carries Google's own words; the message explains them and says this campaign's one create is used.
        throw new GoogleRequestError(502, result.state === 'failed' ? 'create_refused' : 'campaign_state_unclear', undefined,
          result.state === 'failed' && typeof result.google_reason === 'string' ? { google_reason: result.google_reason } : {});
      }
      await onCreated();
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  return <Modal wide title={s.text('حملة Google Search جديدة', 'New Google Search campaign')} onClose={onClose} footer={<>
    <button className="app-btn" onClick={onClose}>{s.text('إلغاء', 'Cancel')}</button>
    <button type="submit" form="google-search-campaign-form" className="app-btn primary" disabled={busy || !campaigns.length}>{busy ? s.text('جارٍ الإنشاء…', 'Creating…') : s.text('أنشئها متوقفة', 'Create paused')}</button>
  </>}>
    <p className="app-notice">{s.text('تُنشأ الحملة والمجموعة والإعلان دون تشغيل الحملة. لا يبدأ أي إنفاق، والتشغيل خطوة منفصلة.', 'The campaign, ad group and ad are created with the campaign paused. No spending starts; turn-on is separate.')}</p>
    <ErrorNotice error={typeof error === 'string' ? error : error ? googleAdsErrorText(error, s.ar) : null} />
    <form noValidate id="google-search-campaign-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="app-fields">
        <div className="app-field full"><SearchPicker label={s.text('حملة وصل', 'Wassel campaign')} value={campaignId}
          options={campaigns.map(campaign => ({ value: campaign.id, label: campaign.name }))} onChange={setCampaignId}
          placeholder={s.text('اختر حملة', 'Choose a campaign')} />{fieldError('campaign') && <small role="alert">{fieldError('campaign')}</small>}</div>
        <Field label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')} error={fieldError('budget')}><input required aria-label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')}
          type="number" min="0.01" step="0.01" value={budget} onChange={event => setBudget(event.target.value)} /></Field>
        <Field label={s.text('نوع المطابقة للكلمات', 'Keyword match type')} hint={s.text('التامة تطابق العبارة نفسها، والعبارة تحافظ على ترتيبها، والواسعة تسمح بصيغ مرتبطة.', 'Exact matches the same phrase, Phrase preserves its order, and Broad allows related wording.')}><ChoiceButtons label={s.text('نوع المطابقة للكلمات', 'Keyword match type')}
          value={matchType} options={[
            { value: 'EXACT', label: s.text('مطابقة تامة', 'Exact') },
            { value: 'PHRASE', label: s.text('مطابقة العبارة', 'Phrase') },
            { value: 'BROAD', label: s.text('مطابقة واسعة', 'Broad') },
          ]} onChange={value => setMatchType(value as typeof matchType)} /></Field>
        <div className="app-field"><DateTimePicker label={s.text('البداية (بتوقيت الرياض)', 'Start (Riyadh time)')} value={start} onChange={setStart} from="00:00" to="23:45" step={15} />{fieldError('start') && <small role="alert">{fieldError('start')}</small>}</div>
        <div className="app-field"><DateTimePicker label={s.text('النهاية (بتوقيت الرياض)', 'End (Riyadh time)')} value={end} onChange={setEnd} from="00:00" to="23:45" step={15} />{fieldError('end') && <small role="alert">{fieldError('end')}</small>}</div>
        {span && span.days > 0 && <div className="app-field full"><small className="app-muted" data-testid="google-whole-days">
          {s.text('تعمل Google أياماً كاملة بتوقيت الرياض: ', 'Google runs whole days, Riyadh time: ')}
          <bdi>{formatDate(span.first, new Date(), s.ar ? 'ar' : 'en')}</bdi>{s.text(' إلى ', ' to ')}<bdi>{formatDate(span.last, new Date(), s.ar ? 'ar' : 'en')}</bdi>
          {s.text(` (عدد الأيام: ${span.days}). مع الميزانية الكاملة تقبل Google من ${GOOGLE_TOTAL_BUDGET_DAYS.min} إلى ${GOOGLE_TOTAL_BUDGET_DAYS.max} يوماً كاملاً.`, ` (${span.days} ${span.days === 1 ? 'day' : 'days'}). With a total budget, Google takes ${GOOGLE_TOTAL_BUDGET_DAYS.min} to ${GOOGLE_TOTAL_BUDGET_DAYS.max} whole days.`)}
        </small></div>}
        <Field full label={s.text('الكلمات المفتاحية، واحدة في كل سطر', 'Keywords, one per line')} error={fieldError('keywords')} hint={s.text(`${textLines(keywords).length}/20`, `${textLines(keywords).length}/20`)}>
          <textarea required aria-label={s.text('الكلمات المفتاحية، واحدة في كل سطر', 'Keywords, one per line')} rows={5} value={keywords} onChange={event => setKeywords(event.target.value)} /></Field>
        <Field full label={s.text('العناوين، واحد في كل سطر', 'Headlines, one per line')} error={fieldError('headlines')} hint={s.text(`${headlineLines.length}/15 · ${longestHeadline}/30`, `${headlineLines.length}/15 · ${longestHeadline}/30`)}>
          <textarea required aria-label={s.text('العناوين، واحد في كل سطر', 'Headlines, one per line')} rows={6} value={headlines} onChange={event => setHeadlines(event.target.value)} /></Field>
        <Field full label={s.text('الأوصاف، واحد في كل سطر', 'Descriptions, one per line')} error={fieldError('descriptions')} hint={s.text(`${descriptionLines.length}/4 · ${longestDescription}/90`, `${descriptionLines.length}/4 · ${longestDescription}/90`)}>
          <textarea required aria-label={s.text('الأوصاف، واحد في كل سطر', 'Descriptions, one per line')} rows={5} value={descriptions} onChange={event => setDescriptions(event.target.value)} /></Field>
        <Field full label={s.text('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')} error={fieldError('finalUrl')}><input required aria-label={s.text('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')}
          type="url" value={finalUrl} onChange={event => setFinalUrl(event.target.value)} /></Field>
      </div>
    </form>
  </Modal>;
}
