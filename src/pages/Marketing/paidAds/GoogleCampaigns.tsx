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
import { googleAdsErrorText } from '@/lib/googleAds/errors';
import { ErrorNotice, PlusButton, Status, StudioEmpty, useStudio } from '../StudioWorkspace';
import { Field, Modal } from '../StudioForms';
import { formats } from '../StudioMetaNumbers';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import FeeNotice from './FeeNotice';

export function exactGoogleHoldAmount(budget: number, feePct: number): string {
  return (Math.round((budget * (1 + feePct / 100) + Number.EPSILON) * 100) / 100).toFixed(2);
}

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

function campaignStatus(row: GoogleCampaign, ar: boolean): { label: string; tone: string; ended: boolean } {
  const ended = row.hold?.status === 'closed' || Date.parse(row.ends_at) <= Date.now();
  if (ended) return { label: ar ? 'منتهية' : 'Ended', tone: 'neutral', ended: true };
  if (row.status === 'ENABLED') return { label: ar ? 'تعمل' : 'On', tone: 'good', ended: false };
  if (row.status === 'PAUSED') return { label: ar ? 'متوقفة' : 'Paused', tone: 'neutral', ended: false };
  return { label: ar ? 'تحتاج تحققاً' : 'Needs checking', tone: 'attention', ended: false };
}

export default function GoogleCampaigns({ api = googleAdsApi }: { api?: GoogleAdsApi }) {
  const s = useStudio();
  const enabled = serviceOn('/api/google-ads');
  const canPush = useHas('marketing', 'campaigns.push');
  const canActivate = useHas('marketing', 'campaigns.activate');
  const [data, setData] = useState<GoogleCampaignsView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [creating, setCreating] = useState(false);
  const [turnOn, setTurnOn] = useState<GoogleCampaign | null>(null);
  const f = formats(s.ar, 'SAR');

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      setData(await api.campaigns());
      setError(null);
    } catch (cause) { setError(cause); }
  }, [api, enabled]);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);

  async function run(action: 'activate' | 'pause' | 'recheck' | 'sync', externalId: string) {
    setBusy(`${action}:${externalId}`);
    setError(null);
    setNotice('');
    try {
      const result = action === 'activate' ? await api.activate(externalId)
        : action === 'pause' ? await api.pause(externalId)
          : action === 'recheck' ? await api.recheck(externalId) : await api.sync(externalId);
      if (action === 'recheck') {
        setNotice(result.state !== 'confirmed'
          ? s.text('لم تتأكد حالة الحملة في Google بعد. لم يتغير الحجز.', 'Google’s campaign state is still unclear. The hold was not changed.')
          : result.status === 'PAUSED'
            ? result.hold_released === true
              ? s.text('أكدت Google إيقاف الحملة، وأُلغي الحجز لعدم وجود إنفاق مسجل.', 'Google confirmed the campaign is paused; the hold with no recorded spend was released.')
              : s.text('أكدت Google إيقاف الحملة، ولم يُلغَ حجز عليه إنفاق مسجل.', 'Google confirmed the campaign is paused; no hold with recorded spend was released.')
            : s.text('أكدت Google أن الحملة تعمل، والحجز باقٍ.', 'Google confirmed that the campaign is on; its hold remains.'));
        await load();
        return;
      }
      if (result.state && result.state !== 'confirmed') {
        throw new GoogleRequestError(502, action === 'activate' ? result.state === 'failed' ? 'enable_refused' : 'enable_unconfirmed' : action === 'pause' ? 'pause_unconfirmed' : 'google_unavailable');
      }
      setNotice(action === 'activate' ? s.text('أكدت Google تشغيل الحملة.', 'Google confirmed that the campaign is on.')
        : action === 'pause' ? s.text('أكدت Google إيقاف الحملة.', 'Google confirmed that the campaign is paused.')
          : s.text('حُدّثت تكلفة Google والتسوية.', 'Google cost and settlement were updated.'));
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
  const activationReason = !data?.fee_notice_enabled
    ? s.text('لا يمكن التشغيل قبل تفعيل إشعار رسوم وصل.', "Turning on needs Wassel's fee notice, which is not switched on yet.")
    : !feeAccepted ? s.text('وافق على إشعار الرسوم أعلاه', 'Accept the fee notice above')
      : billing === null ? s.text('لا يمكن لوصل الدفع لـ Google بعد.', "Wassel can't pay Google yet.")
        : billing.wassel_payer !== true
          ? s.text('وصل ليست الجهة الدافعة بعد — أكمل الربط وإعداد الدفع من الحسابات المتصلة.', "Wassel isn't the payer yet — finish the link and billing setup in Connections.")
          : '';
  return <section className="pa-local google-campaigns" aria-labelledby="google-campaigns-title">
    <div className="app-section-head">
      <div>
        <h2 id="google-campaigns-title">{s.text('حملاتك على Google', 'Your Google campaigns')}</h2>
        <p>{s.text('حملات بحث تُنشأ متوقفة، ولا تعمل إلا بعد إشعار الرسوم والتحقق من الدفع والمحفظة.', 'Search campaigns are created paused and turn on only after fee, payer and wallet checks.')}</p>
      </div>
      <div className="app-actions">
        {canPush && <PlusButton onClick={() => setCreating(true)}>{s.text('حملة Google Search جديدة', 'New Google Search campaign')}</PlusButton>}
      </div>
    </div>
    <ErrorNotice error={error ? googleAdsErrorText(error, s.ar) : null} />
    {notice && <div className="app-notice" role="status">{notice}</div>}
    {!data && !error && <div className="app-loading" role="status">{s.text('جارٍ تحميل حملات Google…', 'Loading Google campaigns…')}</div>}
    {data && <>
      {!customerReady ? <div className="app-notice">
        <AlertCircle size={17} />
        <span>{customer?.currency && customer.currency !== 'SAR'
          ? s.text('حساب Google المختار ليس بالريال السعودي. ', 'The chosen Google account is not in Saudi riyals. ')
          : s.text('اختر حساب Google Ads متصلاً من الحسابات المتصلة. ', 'Choose a connected Google Ads account in Connections. ')}
          <Link to={s.href('/m/connections')}>{s.text('الحسابات المتصلة', 'Connections')}</Link></span>
      </div> : <p><bdi>{customer!.customer_id_dashed} · {customer!.display_name}</bdi> <span className="app-muted">· {customer!.currency}</span></p>}

      {!data.fee_notice_enabled
        ? <div className="app-notice"><AlertCircle size={17} /><span>{activationReason}</span></div>
        : !data.fee_notice.accepted && <FeeNotice route="google_ads" onAccepted={() => void load()} />}
      {billing && <div className={`app-notice ${billing.wassel_payer ? '' : 'danger'}`}>
        <AlertCircle size={17} />
        <span>{billing.wassel_payer
          ? s.text('تدفع وصل لـ Google: الربط نشط وإعداد الدفع معتمد.', 'Wassel pays Google: the manager link is active and billing is approved.')
          : billing.link_status !== 'active' ? s.text('تدفع وصل لـ Google: ينقص الربط النشط بمدير وصل. ', 'Wassel pays Google: an active manager link is still needed. ')
            : s.text('تدفع وصل لـ Google: ينقص اعتماد إعداد الدفع على حساب وصل المختار. ', 'Wassel pays Google: approval on Wassel’s selected payments account is still needed. ')}
          <Link to={s.href('/m/connections')}>{s.text('إعداد الدفع', 'Billing setup')}</Link></span>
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
            return <tr key={row.external_id}>
              <td className="app-title-cell" data-label={s.text('الاسم', 'Name')}><Link to={s.href(`/m/campaigns/${row.campaign_id}`)}>{row.name}</Link><span className="app-muted"><bdi>{row.external_id}</bdi></span></td>
              <td data-label={s.text('الحالة', 'Status')}><Status tone={status.tone}>{status.label}</Status></td>
              <td data-label={s.text('الميزانية الكاملة', 'Lifetime budget')}>{f.money(row.lifetime_budget)}</td>
              <td data-label={s.text('المحجوز', 'Held')}>{f.money(row.hold?.amount_held)}</td>
              <td data-label={s.text('المشحون حتى الآن', 'Charged so far')}>{f.money(row.hold?.amount_settled)}</td>
              <td data-label={s.text('تكلفة Google (30 يوماً)', 'Google cost (30 days)')}>{f.money(row.google_cost)}</td>
              <td data-label={s.text('النقرات', 'Clicks')}>{f.n(row.clicks)}</td>
              <td data-label={s.text('مرات الظهور', 'Impressions')}>{f.n(row.impressions)}</td>
              <td data-label={s.text('الإجراء', 'Action')}><div className="pa-actions">
                {row.status === 'PAUSED' && !status.ended && canActivate && (feeAccepted && billing?.wassel_payer === true
                  ? <button className="app-btn primary" disabled={Boolean(busy)} onClick={() => setTurnOn(row)}>{s.text('تشغيل', 'Turn on')}</button>
                  : <span className="app-muted">{activationReason}</span>)}
                {['enabling', 'enable_unclear'].includes(row.status) && canPush && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('recheck', row.external_id)}>
                  <RefreshCw size={14} className={busy === `recheck:${row.external_id}` ? 'app-spin' : ''} />{s.text('تحقق في Google', 'Check at Google')}
                </button>}
                {row.status === 'ENABLED' && canPush && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('pause', row.external_id)}>{s.text('إيقاف', 'Pause')}</button>}
                {row.hold?.status === 'open' && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void run('sync', row.external_id)}>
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
      setNotice(s.text('أُنشئت حملة Google متوقفة. لم يبدأ أي إنفاق.', 'The Google campaign was created paused. No spending has started.'));
      await load();
    }} />}
    {turnOn && data && <Modal title={s.text('تشغيل حملة Google', 'Turn on Google campaign')} onClose={() => setTurnOn(null)} footer={<>
      <button className="app-btn" onClick={() => setTurnOn(null)}>{s.text('إلغاء', 'Cancel')}</button>
      <button className="app-btn danger" disabled={Boolean(busy)} onClick={() => { const row = turnOn; setTurnOn(null); void run('activate', row.external_id); }}>
        {s.text('احجز وشغّل', 'Hold and turn on')}
      </button>
    </>}>
      <p><strong>{turnOn.name}</strong></p>
      <div className="app-notice danger"><AlertCircle size={17} /><span>
        {s.text('ستتحقق وصل من الرسوم والجهة الدافعة والإنفاق الآخر، ثم تحجز من محفظتك قبل تشغيل الحملة.', 'Wassel checks the fee, live payer and outside spend, then holds your wallet amount before turning on the campaign.')}
      </span></div>
      <p>{s.text('الميزانية الكاملة: ', 'Lifetime budget: ')}<strong>{f.money(turnOn.lifetime_budget)}</strong><br />
        {s.text('رسوم وصل: ', 'Wassel fee: ')}<strong>{f.pct(data.fee_notice.fee_pct)}</strong><br />
        {s.text('المبلغ الذي سيُحجز بالضبط: ', 'Exact amount to be held: ')}<strong data-testid="google-hold-amount">{exactGoogleHoldAmount(turnOn.lifetime_budget, data.fee_notice.fee_pct)} SAR</strong></p>
    </Modal>}
  </section>;
}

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
  const headlineLines = textLines(headlines);
  const descriptionLines = textLines(descriptions);
  const longestHeadline = Math.max(0, ...headlineLines.map(line => line.length));
  const longestDescription = Math.max(0, ...descriptionLines.map(line => line.length));

  async function submit() {
    setError(null);
    const startTime = wallTime(start), endTime = wallTime(end);
    const keywordLines = textLines(keywords);
    const numericBudget = Number(budget);
    let problem: [string, string] | null = null;
    if (!campaigns.some(campaign => campaign.id === campaignId)) problem = ['اختر حملة وصل.', 'Choose a Wassel campaign.'];
    else if (!/^\d+(?:\.\d{1,2})?$/.test(budget) || !Number.isFinite(numericBudget) || numericBudget <= 0) problem = ['أدخل ميزانية موجبة بحد أقصى منزلتين عشريتين.', 'Enter a positive budget with at most two decimal places.'];
    else if (!startTime || !endTime || startTime >= endTime) problem = ['أدخل وقت بداية ونهاية صحيحين، وتكون النهاية بعد البداية.', 'Enter a valid start and end, with the end after the start.'];
    else if (keywordLines.length < 1 || keywordLines.length > 20 || keywordLines.some(line => line.length > 80)) problem = ['أدخل من كلمة مفتاحية إلى 20، كل واحدة في سطر وبحد أقصى 80 حرفاً.', 'Enter 1–20 keywords, one per line, with at most 80 characters each.'];
    else if (headlineLines.length < 3 || headlineLines.length > 15 || longestHeadline > 30 || new Set(headlineLines).size !== headlineLines.length) problem = ['أدخل من 3 إلى 15 عنواناً مختلفاً، كل واحد في سطر وبحد أقصى 30 حرفاً.', 'Enter 3–15 distinct headlines, one per line, with at most 30 characters each.'];
    else if (descriptionLines.length < 2 || descriptionLines.length > 4 || longestDescription > 90 || new Set(descriptionLines).size !== descriptionLines.length) problem = ['أدخل من وصفين إلى 4 أوصاف مختلفة، كل واحد في سطر وبحد أقصى 90 حرفاً.', 'Enter 2–4 distinct descriptions, one per line, with at most 90 characters each.'];
    else {
      try {
        const url = new URL(finalUrl);
        if (url.protocol !== 'https:' || url.username || url.password || url.hash) problem = ['أدخل رابط HTTPS عاماً لصفحة الهبوط.', 'Enter a public HTTPS landing-page URL.'];
      } catch { problem = ['أدخل رابط HTTPS عاماً لصفحة الهبوط.', 'Enter a public HTTPS landing-page URL.']; }
    }
    if (problem || !startTime || !endTime) { setError(problem ? problem[s.ar ? 0 : 1] : s.text('راجع الحقول ثم أعد المحاولة.', 'Review the fields and try again.')); return; }
    const input: CreateGoogleCampaignInput = {
      campaign_id: campaignId, lifetime_budget: numericBudget, start_date_time: startTime, end_date_time: endTime,
      keywords: keywordLines.map(text => ({ text, match_type: matchType })), headlines: headlineLines, descriptions: descriptionLines, final_url: finalUrl,
    };
    setBusy(true);
    try {
      const result = await api.create(input);
      if (result.state !== 'confirmed') throw new GoogleRequestError(502, result.state === 'failed' ? 'google_request_refused' : 'campaign_state_unclear');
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
    <form id="google-search-campaign-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="app-fields">
        <div className="app-field full"><SearchPicker label={s.text('حملة وصل', 'Wassel campaign')} value={campaignId}
          options={campaigns.map(campaign => ({ value: campaign.id, label: campaign.name }))} onChange={setCampaignId}
          placeholder={s.text('اختر حملة', 'Choose a campaign')} /></div>
        <Field label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')}><input required aria-label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')}
          type="number" min="0.01" step="0.01" value={budget} onChange={event => setBudget(event.target.value)} /></Field>
        <Field label={s.text('نوع المطابقة للكلمات', 'Keyword match type')}><ChoiceButtons label={s.text('نوع المطابقة للكلمات', 'Keyword match type')}
          value={matchType} options={['EXACT', 'PHRASE', 'BROAD'].map(value => ({ value, label: value }))}
          onChange={value => setMatchType(value as typeof matchType)} /></Field>
        <DateTimePicker label={s.text('البداية (بتوقيت الرياض)', 'Start (Riyadh time)')} value={start} onChange={setStart} from="00:00" to="23:45" step={15} />
        <DateTimePicker label={s.text('النهاية (بتوقيت الرياض)', 'End (Riyadh time)')} value={end} onChange={setEnd} from="00:00" to="23:45" step={15} />
        <Field full label={s.text('الكلمات المفتاحية، واحدة في كل سطر', 'Keywords, one per line')} hint={s.text(`${textLines(keywords).length}/20`, `${textLines(keywords).length}/20`)}>
          <textarea required aria-label={s.text('الكلمات المفتاحية، واحدة في كل سطر', 'Keywords, one per line')} rows={5} value={keywords} onChange={event => setKeywords(event.target.value)} /></Field>
        <Field full label={s.text('العناوين، واحد في كل سطر', 'Headlines, one per line')} hint={s.text(`${headlineLines.length}/15 · ${longestHeadline}/30`, `${headlineLines.length}/15 · ${longestHeadline}/30`)}>
          <textarea required aria-label={s.text('العناوين، واحد في كل سطر', 'Headlines, one per line')} rows={6} value={headlines} onChange={event => setHeadlines(event.target.value)} /></Field>
        <Field full label={s.text('الأوصاف، واحد في كل سطر', 'Descriptions, one per line')} hint={s.text(`${descriptionLines.length}/4 · ${longestDescription}/90`, `${descriptionLines.length}/4 · ${longestDescription}/90`)}>
          <textarea required aria-label={s.text('الأوصاف، واحد في كل سطر', 'Descriptions, one per line')} rows={5} value={descriptions} onChange={event => setDescriptions(event.target.value)} /></Field>
        <Field full label={s.text('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')}><input required aria-label={s.text('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')}
          type="url" value={finalUrl} onChange={event => setFinalUrl(event.target.value)} /></Field>
      </div>
    </form>
  </Modal>;
}
