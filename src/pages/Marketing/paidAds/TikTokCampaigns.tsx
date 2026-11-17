import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import { AdRouteRequestError, tiktokAdsApi, type AdAccount, type TikTokAdsApi, type TikTokAdsView } from '@/lib/adRoutes/client';
import { adRouteErrorText, tiktokCallbackErrorText } from '@/lib/adRoutes/errors';
import { ErrorNotice, useStudio } from '../StudioWorkspace';
import { Field, Modal } from '../StudioForms';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { AccountLines, PausedCampaignsTable, turnOnReason } from './PausedCampaigns';

/** TikTok's Location IDs appendix (read 2026-11-17); the server accepts these ids only. */
const LOCATIONS: { value: string; ar: string; en: string }[] = [
  { value: '102358', ar: 'السعودية كاملة', en: 'All of Saudi Arabia' },
  { value: '108411', ar: 'منطقة الرياض', en: 'Riyadh region' },
  { value: '104514', ar: 'منطقة مكة المكرمة', en: 'Makkah region' },
  { value: '108241', ar: 'المنطقة الشرقية', en: 'Eastern Province' },
  { value: '109224', ar: 'منطقة المدينة المنورة', en: 'Madinah region' },
  { value: '108933', ar: 'منطقة القصيم', en: 'Qassim region' },
  { value: '108179', ar: 'منطقة عسير', en: 'Asir region' },
];
const CALLS: { value: string; ar: string; en: string }[] = [
  { value: 'LEARN_MORE', ar: 'اعرف المزيد', en: 'Learn more' },
  { value: 'CONTACT_US', ar: 'تواصل معنا', en: 'Contact us' },
  { value: 'BOOK_NOW', ar: 'احجز الآن', en: 'Book now' },
  { value: 'CALL_NOW', ar: 'اتصل الآن', en: 'Call now' },
];
const ID = /^[A-Za-z0-9_-]{1,100}$/;

export function riyadhWallTime(value: string): string | null {
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value.replace('T', ' ')}:00`
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value) ? value.replace('T', ' ') : null;
  if (!normalized) return null;
  const [day, time] = normalized.split(' ');
  const timestamp = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== day
    || Number(time!.slice(0, 2)) > 23 || Number(time!.slice(3, 5)) > 59 || Number(time!.slice(6, 8)) > 59) return null;
  return normalized;
}

export function httpsOk(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  } catch { return false; }
}

const openPage = (url: string) => { window.location.assign(url); };

export default function TikTokCampaigns({ api = tiktokAdsApi, open = openPage }: { api?: TikTokAdsApi; open?: (url: string) => void }) {
  const s = useStudio();
  const enabled = serviceOn('/api/tiktok-ads');
  const canPush = useHas('marketing', 'campaigns.push');
  const canConnect = useHas('marketing', 'marketing.connections_manage');
  const [params] = useSearchParams();
  const [returned] = useState(() => ({ connected: params.get('tiktok_ads') === 'connected', count: Number(params.get('tiktok_ads_count') ?? 0), error: params.get('tiktok_ads_error') }));
  const [data, setData] = useState<TikTokAdsView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      setData(await api.view());
      setError(null);
    } catch (cause) { setError(cause); }
  }, [api, enabled]);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);

  async function connect() {
    setBusy('connect');
    setError(null);
    try {
      const { url } = await api.connectStart();
      open(url);
    } catch (cause) { setError(cause); setBusy(''); }
  }

  async function sync(externalId: string) {
    setBusy(`sync:${externalId}`);
    setError(null);
    setNotice('');
    try {
      const result = await api.sync(externalId);
      setNotice(result.days ? s.text('حُدّثت أرقام تيك توك لآخر 30 يوماً.', "TikTok's numbers for the last 30 days were updated.")
        : s.text('لا توجد أرقام من تيك توك لهذه الحملة بعد.', 'TikTok has no numbers for this campaign yet.'));
      await load();
    } catch (cause) { setError(cause); }
    finally { setBusy(''); }
  }

  const availableCampaigns = useMemo(() => s.data.campaigns.filter(campaign => !s.project || campaign.project_id === s.project), [s.data.campaigns, s.project]);
  if (!enabled) return null;
  const sarAccounts = (data?.advertisers ?? []).filter(account => account.connected && account.currency === 'SAR');
  const reason = turnOnReason('tiktok', s.ar);
  return <section className="pa-local" aria-labelledby="tiktok-campaigns-title">
    <div className="app-section-head">
      <div>
        <h2 id="tiktok-campaigns-title">{s.text('حملاتك على تيك توك', 'Your TikTok campaigns')}</h2>
        <p>{s.text('تُنشأ الحملة والمجموعة والإعلان متوقفة على حساب إعلانات تيك توك الخاص بك. لا يبدأ أي إنفاق.', 'The campaign, ad group and ad are created paused on your own TikTok ad account. No spending starts.')}</p>
      </div>
      <div className="app-actions">
        {canConnect && data?.advertiser_auth_enabled && <button className="app-btn" disabled={Boolean(busy)} onClick={() => void connect()}>
          {busy === 'connect' ? s.text('جارٍ فتح تيك توك…', 'Opening TikTok…') : s.text('ربط حساب إعلانات تيك توك', 'Connect a TikTok ad account')}</button>}
        {canPush && data?.campaigns_enabled && sarAccounts.length > 0 && <button className="app-btn" disabled={Boolean(busy)} onClick={() => setCreating(true)}>
          {s.text('حملة تيك توك جديدة', 'New TikTok campaign')}</button>}
      </div>
    </div>
    <div className="app-notice" id="tiktok-turn-on-reason"><AlertCircle size={17} /><span>{reason}</span></div>
    {returned.connected && <div className="app-notice" role="status">{returned.count === 1
      ? s.text('رُبط حساب إعلانات تيك توك واحد.', 'One TikTok ad account was connected.')
      : s.text(`رُبطت حسابات إعلانات تيك توك: ${returned.count}.`, `TikTok ad accounts connected: ${returned.count}.`)}</div>}
    {returned.error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{tiktokCallbackErrorText(returned.error, s.ar)}</span></div>}
    <ErrorNotice error={error ? adRouteErrorText(error, s.ar, 'tiktok') : null} />
    {Boolean(error) && !(error instanceof AdRouteRequestError && error.status === 403) && <button className="app-btn" onClick={() => void load()}>{s.text('إعادة المحاولة', 'Retry')}</button>}
    {notice && <div className="app-notice" role="status">{notice}</div>}
    {!data && !error && <div className="app-loading" role="status">{s.text('جارٍ تحميل حملات تيك توك…', 'Loading TikTok campaigns…')}</div>}
    {data && <>
      <AccountLines accounts={data.advertisers} platform="tiktok" />
      {data.advertisers.length === 0 && <p className="app-muted">{data.advertiser_auth_enabled
        ? canConnect ? s.text('لا يوجد حساب إعلانات تيك توك مربوط بعد. اربط حسابك أولاً.', 'No TikTok ad account is connected yet. Connect yours first.')
          : s.text('لا يوجد حساب إعلانات تيك توك مربوط بعد. يربطه من يملك صلاحية إدارة الحسابات المتصلة.', 'No TikTok ad account is connected yet. Someone who manages connected accounts can connect one.')
        : s.text('ربط حساب إعلانات تيك توك غير مفعّل لهذه الشركة بعد.', 'Connecting a TikTok ad account is not switched on for this company yet.')}</p>}
      {data.advertisers.length > 0 && sarAccounts.length === 0 && <p className="app-muted">{s.text('إنشاء حملة يحتاج حساب إعلانات تيك توك متصلاً بالريال السعودي.', 'Creating a campaign needs a connected TikTok ad account in Saudi riyals.')}</p>}
      {!data.campaigns_enabled && <p className="app-muted">{s.text('إنشاء حملات تيك توك غير مفعّل لهذه الشركة بعد.', 'Creating TikTok campaigns is not switched on for this company yet.')}</p>}
      <PausedCampaignsTable platform="tiktok" campaigns={data.campaigns} accounts={data.advertisers} busy={busy}
        canSync={data.campaigns_enabled} onSync={id => void sync(id)} />
    </>}
    {creating && <TikTokCampaignForm campaigns={availableCampaigns} accounts={sarAccounts} api={api} onClose={() => setCreating(false)} onCreated={async message => {
      setCreating(false);
      setNotice(message);
      await load();
    }} />}
  </section>;
}

type Key = 'campaign' | 'account' | 'budget' | 'start' | 'end' | 'identity' | 'video' | 'text' | 'url';

function TikTokCampaignForm({ campaigns, accounts, api, onClose, onCreated }: {
  campaigns: WorkspaceData['campaigns'];
  accounts: AdAccount[];
  api: Pick<TikTokAdsApi, 'create'>;
  onClose: () => void;
  onCreated: (message: string) => Promise<void>;
}) {
  const s = useStudio();
  const [campaignId, setCampaignId] = useState('');
  const [accountId, setAccountId] = useState(accounts.length === 1 ? accounts[0]!.id : '');
  const [budget, setBudget] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [location, setLocation] = useState(LOCATIONS[0]!.value);
  const [identity, setIdentity] = useState('');
  const [video, setVideo] = useState('');
  const [adText, setAdText] = useState('');
  const [call, setCall] = useState(CALLS[0]!.value);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});

  async function submit() {
    setError(null);
    const startTime = riyadhWallTime(start), endTime = riyadhWallTime(end);
    const amount = Number(budget);
    const next: Partial<Record<Key, string>> = {};
    if (!campaigns.some(campaign => campaign.id === campaignId)) next.campaign = s.text('اختر حملة وصل.', 'Choose a Wassel campaign.');
    if (!accounts.some(account => account.id === accountId)) next.account = s.text('اختر حساب إعلانات تيك توك.', 'Choose a TikTok ad account.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(budget) || amount < 50) next.budget = s.text('أدخل 50 ر.س أو أكثر، بحد أقصى منزلتين عشريتين.', 'Enter SAR 50 or more, with at most two decimal places.');
    if (!startTime) next.start = s.text('أدخل وقت بداية صحيحاً.', 'Enter a valid start time.');
    if (!endTime) next.end = s.text('أدخل وقت نهاية صحيحاً.', 'Enter a valid end time.');
    else if (startTime && startTime >= endTime) next.end = s.text('يجب أن تكون النهاية بعد البداية.', 'The end must follow the start.');
    if (!ID.test(identity.trim())) next.identity = s.text('أدخل معرّف حساب تيك توك المرتبط (حروف لاتينية وأرقام).', 'Enter the linked TikTok account id (Latin letters and digits).');
    if (!ID.test(video.trim())) next.video = s.text('أدخل معرّف الفيديو من مكتبة حساب الإعلانات.', "Enter the video id from the ad account's library.");
    if (!adText.trim() || adText.trim().length > 100 || /\p{Extended_Pictographic}/u.test(adText)) next.text = s.text('أدخل نص إعلان حتى 100 حرف دون رموز تعبيرية.', 'Enter ad text of up to 100 characters with no emoji.');
    if (!httpsOk(url)) next.url = s.text('أدخل رابط HTTPS عاماً لصفحة الهبوط.', 'Enter a public HTTPS landing-page URL.');
    setErrors(next);
    if (Object.keys(next).length || !startTime || !endTime) return;
    setBusy(true);
    try {
      const result = await api.create({
        campaign_id: campaignId, advertiser_id: accountId, lifetime_budget: amount, start_date_time: startTime, end_date_time: endTime,
        location_id: location, identity_id: identity.trim(), video_id: video.trim(), ad_text: adText.trim(), call_to_action: call, landing_page_url: url,
      });
      await onCreated(result.state === 'confirmed'
        ? s.text('أُنشئت حملة تيك توك متوقفة. لم يبدأ أي إنفاق.', 'The TikTok campaign was created paused. No spending has started.')
        : result.state === 'failed'
          ? s.text('رفضت تيك توك جزءاً من الحملة. ما أُنشئ منها متوقف؛ راجع الحالة في الجدول.', 'TikTok refused part of the campaign. What was created is paused; see its status in the table.')
          : s.text('لم تتأكد تيك توك من كل الأجزاء. لن ترسل وصل طلباً مكرراً؛ راجع الحالة في الجدول.', 'TikTok did not confirm every part. Wassel will not send a duplicate; see its status in the table.'));
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  return <Modal wide title={s.text('حملة تيك توك جديدة', 'New TikTok campaign')} onClose={onClose} footer={<>
    <button className="app-btn" onClick={onClose}>{s.text('إلغاء', 'Cancel')}</button>
    <button type="submit" form="tiktok-campaign-form" className="app-btn primary" disabled={busy || !campaigns.length}>{busy ? s.text('جارٍ الإنشاء…', 'Creating…') : s.text('أنشئها متوقفة', 'Create paused')}</button>
  </>}>
    <p className="app-notice">{s.text('تُنشأ الحملة والمجموعة والإعلان متوقفة بهدف زيارات الموقع. لا يبدأ أي إنفاق، والتشغيل غير متاح بعد.', 'The campaign, ad group and ad are created paused, aimed at website visits. No spending starts, and turning on is not available yet.')}</p>
    <ErrorNotice error={error ? adRouteErrorText(error, s.ar, 'tiktok') : null} />
    <form noValidate id="tiktok-campaign-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="app-fields">
        <div className="app-field full"><SearchPicker label={s.text('حملة وصل', 'Wassel campaign')} value={campaignId}
          options={campaigns.map(campaign => ({ value: campaign.id, label: campaign.name }))} onChange={setCampaignId}
          placeholder={s.text('اختر حملة', 'Choose a campaign')} />{errors.campaign && <small role="alert">{errors.campaign}</small>}</div>
        <div className="app-field full"><SearchPicker label={s.text('حساب إعلانات تيك توك', 'TikTok ad account')} value={accountId}
          options={accounts.map(account => ({ value: account.id, label: `${account.name} (${account.id})` }))} onChange={setAccountId}
          placeholder={s.text('اختر حساباً', 'Choose an account')} />{errors.account && <small role="alert">{errors.account}</small>}</div>
        <Field label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')} hint={s.text('الحد الأدنى 50 ر.س.', 'Minimum SAR 50.')} error={errors.budget}>
          <input required aria-label={s.text('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')} type="number" min="50" step="0.01" inputMode="decimal" value={budget} onChange={event => setBudget(event.target.value)} /></Field>
        <Field label={s.text('المنطقة', 'Region')}><ChoiceButtons label={s.text('المنطقة', 'Region')} value={location}
          options={LOCATIONS.map(item => ({ value: item.value, label: s.ar ? item.ar : item.en }))} onChange={setLocation} /></Field>
        <div className="app-field"><DateTimePicker label={s.text('البداية (بتوقيت الرياض)', 'Start (Riyadh time)')} value={start} onChange={setStart} from="00:00" to="23:45" step={15} />{errors.start && <small role="alert">{errors.start}</small>}</div>
        <div className="app-field"><DateTimePicker label={s.text('النهاية (بتوقيت الرياض)', 'End (Riyadh time)')} value={end} onChange={setEnd} from="00:00" to="23:45" step={15} />{errors.end && <small role="alert">{errors.end}</small>}</div>
        <Field label={s.text('معرّف حساب تيك توك المرتبط', 'Linked TikTok account id')} hint={s.text('الحساب الذي يظهر الإعلان باسمه (إعلانات Spark). لا تقبل حسابات الإعلانات الجديدة الهوية المخصصة.', 'The account the ad shows as (Spark Ads). Custom identities are not allowed on new ad accounts.')} error={errors.identity}>
          <input required dir="ltr" aria-label={s.text('معرّف حساب تيك توك المرتبط', 'Linked TikTok account id')} value={identity} onChange={event => setIdentity(event.target.value)} /></Field>
        <Field label={s.text('معرّف الفيديو', 'Video id')} hint={s.text('فيديو موجود في مكتبة حساب الإعلانات. رفع الفيديو من وصل غير متاح بعد.', "A video already in the ad account's library. Uploading from Wassel is not available yet.")} error={errors.video}>
          <input required dir="ltr" aria-label={s.text('معرّف الفيديو', 'Video id')} value={video} onChange={event => setVideo(event.target.value)} /></Field>
        <Field full label={s.text('نص الإعلان', 'Ad text')} hint={`${adText.trim().length}/100`} error={errors.text}>
          <textarea required aria-label={s.text('نص الإعلان', 'Ad text')} rows={3} value={adText} onChange={event => setAdText(event.target.value)} /></Field>
        <Field full label={s.text('زر الإجراء', 'Call to action')}><ChoiceButtons label={s.text('زر الإجراء', 'Call to action')} value={call}
          options={CALLS.map(item => ({ value: item.value, label: s.ar ? item.ar : item.en }))} onChange={setCall} /></Field>
        <Field full label={s.text('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')} error={errors.url}>
          <input required dir="ltr" aria-label={s.text('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')} type="url" value={url} onChange={event => setUrl(event.target.value)} /></Field>
      </div>
    </form>
  </Modal>;
}
