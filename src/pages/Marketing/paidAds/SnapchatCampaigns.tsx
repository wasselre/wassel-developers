import { PlatformBilling } from './PlatformBilling';
import FeeNotice from './FeeNotice';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import {
  AdRouteRequestError, snapchatAdsApi, type AdAccount, type SnapchatAdsApi, type SnapchatAdsView, type SnapchatAvailableAccount,
  type SnapchatCreativeChoices,
} from '@/lib/adRoutes/client';
import { adRouteErrorText } from '@/lib/adRoutes/errors';
import { ErrorNotice, useStudio } from '../StudioWorkspace';
import { Field, Modal } from '../StudioForms';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ListNotice, PlatformHead } from './CampaignListParts';
import { AccountLines, accountLabel, noCampaignsLine, NoCampaignsReason, PausedCampaignsTable, turnOnReason } from './PausedCampaigns';
import { httpsOk, riyadhWallTime } from './TikTokCampaigns';

/** WEB_VIEW calls to action from Snap's creative-type mapping (read 2026-11-17); the server accepts these only. */
const CALLS: { value: string; ar: string; en: string }[] = [
  { value: 'VIEW', ar: 'اعرض', en: 'View' },
  { value: 'MORE', ar: 'المزيد', en: 'More' },
  { value: 'BOOK_NOW', ar: 'احجز الآن', en: 'Book now' },
  { value: 'REQUEST_QUOTE', ar: 'اطلب عرض سعر', en: 'Request a quote' },
];
const usable = (account: AdAccount) => account.connected && (account.currency === 'SAR' || account.test_account);

export default function SnapchatCampaigns({ api = snapchatAdsApi }: { api?: SnapchatAdsApi }) {
  const s = useStudio();
  const enabled = serviceOn('/api/snapchat-ads');
  const canPush = useHas('marketing', 'campaigns.push');
  const canConnect = useHas('marketing', 'marketing.connections_manage');
  const [data, setData] = useState<SnapchatAdsView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      setData(await api.view());
      setError(null);
    } catch (cause) { setError(cause); }
  }, [api, enabled]);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);

  async function sync(externalId: string) {
    setBusy(`sync:${externalId}`);
    setError(null);
    setNotice('');
    try {
      const result = await api.sync(externalId);
      setNotice(result.days ? s.text('حُدّثت أرقام سناب شات لآخر 30 يوماً.', "Snapchat's numbers for the last 30 days were updated.")
        : s.text('لا توجد أرقام من سناب شات لهذه الحملة بعد.', 'Snapchat has no numbers for this campaign yet.'));
      await load();
    } catch (cause) { setError(cause); }
    finally { setBusy(''); }
  }

  const availableCampaigns = useMemo(() => s.data.campaigns.filter(campaign => !s.project || campaign.project_id === s.project), [s.data.campaigns, s.project]);
  if (!enabled) return null;
  const ready = (data?.accounts ?? []).filter(usable);
  return <section className="pa-local cl-block" aria-labelledby="snapchat-campaigns-title">
    <PlatformHead platform="snapchat" titleId="snapchat-campaigns-title" title={s.text('حملاتك على سناب شات', 'Your Snapchat campaigns')} line={data && !data.campaigns.length ? noCampaignsLine('snapchat', s.ar) : undefined}
      help={s.text('تُنشأ الحملة ومجموعة الإعلانات والإعلان متوقفة على حساب إعلانات سناب شات الخاص بك. لا يبدأ أي إنفاق.', 'The campaign, ad squad and ad are created paused on your own Snapchat ad account. No spending starts.')}>
        {canConnect && data?.login_connected && <button className="app-btn" disabled={Boolean(busy)} onClick={() => setAdding(true)}>{s.text('إضافة حساب إعلانات', 'Add an ad account')}</button>}
        {canPush && data?.campaigns_enabled && ready.length > 0 && <button className="app-btn" disabled={Boolean(busy)} onClick={() => setCreating(true)}>{s.text('حملة سناب شات جديدة', 'New Snapchat campaign')}</button>}
    </PlatformHead>
    {!data?.turn_on.available && <ListNotice id="snapchat-turn-on-reason">{turnOnReason('snapchat', s.ar)}</ListNotice>}
    <ErrorNotice error={error ? adRouteErrorText(error, s.ar, 'snapchat') : null} />
    {Boolean(error) && !(error instanceof AdRouteRequestError && error.status === 403) && <button className="app-btn" onClick={() => void load()}>{s.text('إعادة المحاولة', 'Retry')}</button>}
    {notice && <ListNotice plain role="status">{notice}</ListNotice>}
    {!data && !error && <div className="app-loading" role="status">{s.text('جارٍ تحميل حملات سناب شات…', 'Loading Snapchat campaigns…')}</div>}
    {data && <>
      {!data.login_connected && <p className="app-muted">{s.text('اربط سناب شات أولاً من ', 'Connect Snapchat first in ')}<Link to={s.href('/m/connections')}>{s.text('الحسابات المتصلة', 'Connections')}</Link>{s.text('، ثم أضف حساب الإعلانات هنا.', ', then add the ad account here.')}</p>}
      <AccountLines accounts={data.accounts} platform="snapchat" />
      {data.login_connected && data.accounts.length === 0 && <p className="app-muted">{canConnect
        ? s.text('لم يُضف حساب إعلانات سناب شات بعد. أضف حسابك لإنشاء الحملات عليه.', 'No Snapchat ad account has been added yet. Add yours to create campaigns on it.')
        : s.text('لم يُضف حساب إعلانات سناب شات بعد. يضيفه من يملك صلاحية إدارة الحسابات المتصلة.', 'No Snapchat ad account has been added yet. Someone who manages connected accounts can add one.')}</p>}
      {data.accounts.length > 0 && ready.length === 0 && <p className="app-muted">{s.text('إنشاء حملة يحتاج حساب إعلانات متصلاً بالريال السعودي، أو حساباً تجريبياً لا يعرض إعلانات.', 'Creating a campaign needs a connected ad account in Saudi riyals, or a test account that never serves ads.')}</p>}
      <PlatformBilling platform="snapchat" accounts={data.accounts} api={api} onChanged={()=>void load()}/>
      {data.accounts.some(account=>account.payer==='wassel')&&<FeeNotice route="snapchat" main={false}/>}
      <PausedCampaignsTable available={data.turn_on.available} onChanged={()=>void load()} api={api} platform="snapchat" campaigns={data.campaigns} accounts={data.accounts} busy={busy}
        canSync={data.campaigns_enabled} onSync={id => void sync(id)} />
    </>}
    {adding && <AddAccount api={api} onClose={() => setAdding(false)} onAdded={async name => {
      setAdding(false);
      setNotice(s.text(`أُضيف حساب الإعلانات «${name}».`, `The ad account “${name}” was added.`));
      await load();
    }} />}
    {creating && <SnapchatCampaignForm campaigns={availableCampaigns} accounts={ready} api={api} onClose={() => setCreating(false)} onCreated={async message => {
      setCreating(false);
      setNotice(message);
      await load();
    }} />}
  </section>;
}

function AddAccount({ api, onClose, onAdded }: { api: Pick<SnapchatAdsApi, 'available' | 'addAccount'>; onClose: () => void; onAdded: (name: string) => Promise<void> }) {
  const s = useStudio();
  const [accounts, setAccounts] = useState<SnapchatAvailableAccount[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let live = true;
    api.available().then(result => { if (live) setAccounts(result.accounts); }).catch(cause => { if (live) setError(cause); });
    return () => { live = false; };
  }, [api]);
  async function add(account: SnapchatAvailableAccount) {
    setBusy(account.id);
    setError(null);
    try {
      const added = await api.addAccount(account.id);
      await onAdded(added.name);
    } catch (cause) { setError(cause); }
    finally { setBusy(''); }
  }
  return <Modal title={s.text('إضافة حساب إعلانات سناب شات', 'Add a Snapchat ad account')} onClose={onClose} footer={<button className="app-btn" onClick={onClose}>{s.text('إغلاق', 'Close')}</button>}>
    <p>{s.text('هذه حسابات الإعلانات التي يصل إليها حساب سناب شات المتصل. الحساب التجريبي لا يعرض إعلانات أبداً.', 'These are the ad accounts your connected Snapchat login reaches. A test account never serves ads.')}</p>
    <ErrorNotice error={error ? adRouteErrorText(error, s.ar, 'snapchat') : null} />
    {!accounts && !error && <div className="app-loading" role="status">{s.text('جارٍ قراءة الحسابات من سناب شات…', 'Reading accounts from Snapchat…')}</div>}
    {accounts && accounts.length === 0 && <p className="app-muted">{s.text('لا يصل حساب سناب شات المتصل إلى أي حساب إعلانات.', 'The connected Snapchat login reaches no ad account.')}</p>}
    {accounts && accounts.length > 0 && <ul className="app-list">{accounts.map(account => <li key={account.id}>
      <strong><bdi>{accountLabel(account, accounts)}</bdi></strong>{account.organization_name && <>{' · '}<bdi>{account.organization_name}</bdi></>}
      {' · '}<bdi dir="ltr">{account.currency ?? '—'}</bdi>{' '}
      {account.added ? <span className="app-muted">{s.text('مضاف', 'Added')}</span>
        : <button className="app-btn" disabled={Boolean(busy)} onClick={() => void add(account)}>{busy === account.id ? s.text('جارٍ الإضافة…', 'Adding…') : s.text('إضافة', 'Add')}</button>}
    </li>)}</ul>}
  </Modal>;
}

type Key = 'campaign' | 'account' | 'budget' | 'start' | 'end' | 'bid' | 'media' | 'headline' | 'profile' | 'url';

function SnapchatCampaignForm({ campaigns, accounts, api, onClose, onCreated }: {
  campaigns: WorkspaceData['campaigns'];
  accounts: AdAccount[];
  api: Pick<SnapchatAdsApi, 'create' | 'creative'>;
  onClose: () => void;
  onCreated: (message: string) => Promise<void>;
}) {
  const s = useStudio();
  const [campaignId, setCampaignId] = useState('');
  const [accountId, setAccountId] = useState(accounts.length === 1 ? accounts[0]!.id : '');
  const [budget, setBudget] = useState('');
  const [bid, setBid] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [media, setMedia] = useState('');
  const [headline, setHeadline] = useState('');
  const [profile, setProfile] = useState('');
  const [call, setCall] = useState(CALLS[0]!.value);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const account = accounts.find(item => item.id === accountId);
  const [choices, setChoices] = useState<SnapchatCreativeChoices | null>(null);
  const [choicesError, setChoicesError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    setChoices(null);
    setChoicesError(null);
    setMedia('');
    setProfile('');
    if (!accountId) return;
    api.creative(accountId).then(result => {
      if (!live) return;
      setChoices(result);
      // One choice is chosen for the person.
      if (result.media.length === 1) setMedia(result.media[0]!.id);
      if (result.profiles.length === 1) setProfile(result.profiles[0]!.id);
    }).catch(cause => { if (live) setChoicesError(cause); });
    return () => { live = false; };
  }, [api, accountId, reload]);
  const currency = account?.currency ?? 'SAR';
  const unit = s.ar && currency === 'SAR' ? 'ر.س' : currency;

  async function submit() {
    setError(null);
    const startTime = riyadhWallTime(start), endTime = riyadhWallTime(end);
    const amount = Number(budget), bidAmount = Number(bid);
    const next: Partial<Record<Key, string>> = {};
    if (!campaigns.some(campaign => campaign.id === campaignId)) next.campaign = s.text('اختر حملة وصل.', 'Choose a Wassel campaign.');
    if (!account) next.account = s.text('اختر حساب إعلانات سناب شات.', 'Choose a Snapchat ad account.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(budget) || amount < 20) next.budget = s.text('أدخل 20 أو أكثر، بحد أقصى منزلتين عشريتين.', 'Enter 20 or more, with at most two decimal places.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(bid) || bidAmount < 0.01 || bidAmount > 500) next.bid = s.text('أدخل حداً بين 0.01 و500.', 'Enter a limit between 0.01 and 500.');
    if (!startTime) next.start = s.text('أدخل وقت بداية صحيحاً.', 'Enter a valid start time.');
    if (!endTime) next.end = s.text('أدخل وقت نهاية صحيحاً.', 'Enter a valid end time.');
    else if (startTime && startTime >= endTime) next.end = s.text('يجب أن تكون النهاية بعد البداية.', 'The end must follow the start.');
    if (!choices?.media.some(item => item.id === media)) next.media = s.text('اختر فيديو من وسائط حساب الإعلانات.', "Choose a video from the ad account's media.");
    if (!headline.trim() || headline.trim().length > 34) next.headline = s.text('أدخل عنواناً حتى 34 حرفاً.', 'Enter a headline of up to 34 characters.');
    if (!choices?.profiles.some(item => item.id === profile)) next.profile = s.text('اختر الملف العام الذي يظهر الإعلان باسمه.', 'Choose the Public Profile the ad shows as.');
    if (!httpsOk(url)) next.url = s.text('أدخل رابط HTTPS عاماً لصفحة الهبوط.', 'Enter a public HTTPS landing-page URL.');
    setErrors(next);
    if (Object.keys(next).length || !startTime || !endTime) return;
    setBusy(true);
    try {
      const result = await api.create({
        campaign_id: campaignId, ad_account_id: accountId, lifetime_budget: amount, start_date_time: startTime, end_date_time: endTime,
        bid: bidAmount, top_snap_media_id: media, headline: headline.trim(), profile_id: profile, call_to_action: call, url,
      });
      await onCreated(result.state === 'confirmed'
        ? s.text('أُنشئت حملة سناب شات متوقفة. لم يبدأ أي إنفاق.', 'The Snapchat campaign was created paused. No spending has started.')
        : result.state === 'failed'
          ? s.text('رفضت سناب شات جزءاً من الحملة. ما أُنشئ منها متوقف؛ راجع الحالة في الجدول.', 'Snapchat refused part of the campaign. What was created is paused; see its status in the table.')
          : s.text('لم تتأكد سناب شات من كل الأجزاء. لن ترسل وصل طلباً مكرراً؛ راجع الحالة في الجدول.', 'Snapchat did not confirm every part. Wassel will not send a duplicate; see its status in the table.'));
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  return <Modal wide title={s.text('حملة سناب شات جديدة', 'New Snapchat campaign')} onClose={onClose} footer={<>
    <button className="app-btn" onClick={onClose}>{s.text('إلغاء', 'Cancel')}</button>
    {!campaigns.length && <NoCampaignsReason />}
    <button type="submit" form="snapchat-campaign-form" className="app-btn primary" disabled={busy || !campaigns.length}>{busy ? s.text('جارٍ الإنشاء…', 'Creating…') : s.text('أنشئها متوقفة', 'Create paused')}</button>
  </>}>
    <p className="app-notice">{s.text('تُنشأ الحملة ومجموعة الإعلانات والإعلان متوقفة، لجمهور في السعودية من عمر 18 فأكثر. لا يبدأ أي إنفاق، والتشغيل غير متاح بعد.', 'The campaign, ad squad and ad are created paused, for people in Saudi Arabia aged 18 and over. No spending starts, and turning on is not available yet.')}</p>
    {account?.test_account && <p className="app-notice">{s.text(`حساب تجريبي: لا يعرض إعلانات أبداً، والمبالغ بعملته (${currency}).`, `Test account: it never serves ads, and amounts are in its currency (${currency}).`)}</p>}
    <ErrorNotice error={error ? adRouteErrorText(error, s.ar, 'snapchat') : null} />
    <form noValidate id="snapchat-campaign-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="app-fields">
        <div className="app-field full"><SearchPicker label={s.text('حملة وصل', 'Wassel campaign')} value={campaignId}
          options={campaigns.map(campaign => ({ value: campaign.id, label: campaign.name }))} onChange={setCampaignId}
          placeholder={s.text('اختر حملة', 'Choose a campaign')} />{errors.campaign && <small role="alert">{errors.campaign}</small>}</div>
        <div className="app-field full"><SearchPicker label={s.text('حساب إعلانات سناب شات', 'Snapchat ad account')} value={accountId}
          options={accounts.map(item => ({ value: item.id, label: accountLabel(item, accounts) }))} onChange={setAccountId}
          placeholder={s.text('اختر حساباً', 'Choose an account')} />{errors.account && <small role="alert">{errors.account}</small>}</div>
        <Field label={s.text(`الميزانية الكاملة (${unit})`, `Lifetime budget (${unit})`)} hint={s.text('الحد الأدنى 20.', 'Minimum 20.')} error={errors.budget}>
          <input required aria-label={s.text('الميزانية الكاملة', 'Lifetime budget')} type="number" min="20" step="0.01" inputMode="decimal" value={budget} onChange={event => setBudget(event.target.value)} /></Field>
        <Field label={s.text(`أعلى مزايدة (${unit})`, `Maximum bid (${unit})`)} hint={s.text('حد المزايدة الذي ترسله وصل إلى سناب شات، من 0.01 إلى 500.', 'The bid limit Wassel sends to Snapchat, from 0.01 to 500.')} error={errors.bid}>
          <input required aria-label={s.text('أعلى مزايدة', 'Maximum bid')} type="number" min="0.01" max="500" step="0.01" inputMode="decimal" value={bid} onChange={event => setBid(event.target.value)} /></Field>
        <div className="app-field"><DateTimePicker label={s.text('البداية (بتوقيت الرياض)', 'Start (Riyadh time)')} value={start} onChange={setStart} from="00:00" to="23:45" step={15} />{errors.start && <small role="alert">{errors.start}</small>}</div>
        <div className="app-field"><DateTimePicker label={s.text('النهاية (بتوقيت الرياض)', 'End (Riyadh time)')} value={end} onChange={setEnd} from="00:00" to="23:45" step={15} />{errors.end && <small role="alert">{errors.end}</small>}</div>
        <SnapPickers accountChosen={Boolean(accountId)} choices={choices} error={choicesError} onReload={() => setReload(value => value + 1)}
          media={media} setMedia={setMedia} profile={profile} setProfile={setProfile} errors={errors} />
        <Field full label={s.text('العنوان', 'Headline')} hint={`${headline.trim().length}/34`} error={errors.headline}>
          <input required aria-label={s.text('العنوان', 'Headline')} value={headline} onChange={event => setHeadline(event.target.value)} /></Field>
        <Field full label={s.text('زر الإجراء', 'Call to action')}><ChoiceButtons label={s.text('زر الإجراء', 'Call to action')} value={call}
          options={CALLS.map(item => ({ value: item.value, label: s.ar ? item.ar : item.en }))} onChange={setCall} /></Field>
        <Field full label={s.text('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')} error={errors.url}>
          <input required dir="ltr" aria-label={s.text('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')} type="url" value={url} onChange={event => setUrl(event.target.value)} /></Field>
      </div>
    </form>
  </Modal>;
}

function SnapPickers({ accountChosen, choices, error, onReload, media, setMedia, profile, setProfile, errors }: {
  accountChosen: boolean;
  choices: SnapchatCreativeChoices | null;
  error: unknown;
  onReload: () => void;
  media: string;
  setMedia: (value: string) => void;
  profile: string;
  setProfile: (value: string) => void;
  errors: Partial<Record<Key, string>>;
}) {
  const s = useStudio();
  const reload = <button type="button" className="app-btn" onClick={onReload}>{s.text('إعادة التحميل', 'Reload')}</button>;
  if (!accountChosen) return <p className="app-field full app-muted">{s.text('اختر حساب الإعلانات لعرض فيديوهاته وملفاته العامة.', 'Choose the ad account to see its videos and Public Profiles.')}</p>;
  if (error) return <div className="app-field full"><ErrorNotice error={adRouteErrorText(error, s.ar, 'snapchat')} />{reload}</div>;
  if (!choices) return <div className="app-field full app-loading" role="status">{s.text('جارٍ قراءة الفيديوهات والملفات العامة من سناب شات…', 'Reading videos and Public Profiles from Snapchat…')}</div>;
  return <>
    <div className="app-field full">{choices.media.length
      ? <SearchPicker label={s.text('الفيديو', 'Video')} value={media} options={choices.media.map(item => ({ value: item.id, label: item.name }))}
        onChange={setMedia} placeholder={s.text('اختر فيديو', 'Choose a video')} />
      : <p className="app-notice">{s.text('لا يوجد فيديو جاهز في وسائط حساب الإعلانات. ارفع فيديو عمودياً في Snap Ads Manager أولاً، ثم أعد التحميل. ', "The ad account's media has no ready video. Upload a vertical video in Snap Ads Manager first, then reload. ")}{reload}</p>}
      {errors.media && <small role="alert">{errors.media}</small>}</div>
    <div className="app-field full">{choices.profiles.length
      ? <SearchPicker label={s.text('الملف العام الذي يظهر الإعلان باسمه', 'Public Profile the ad shows as')} value={profile}
        options={choices.profiles.map(item => ({ value: item.id, label: item.display_name }))} onChange={setProfile} placeholder={s.text('اختر ملفاً', 'Choose a profile')} />
      : <p className="app-notice">{choices.profiles_readable
        ? s.text('لا يوجد ملف عام في مؤسسة حساب الإعلانات. أنشئ ملفاً عاماً في Snap Business Manager أولاً، ثم أعد التحميل. ', "The ad account's organization has no Public Profile. Create one in Snap Business Manager first, then reload. ")
        : s.text('لم تسمح سناب شات بقراءة الملفات العامة بعد (قد تحتاج موافقتها أولاً). لا يمكن إنشاء الإعلان دون ملف عام. ', 'Snapchat has not allowed reading Public Profiles yet (its approval may be needed first). The ad cannot be created without one. ')}{reload}</p>}
      {errors.profile && <small role="alert">{errors.profile}</small>}</div>
  </>;
}
