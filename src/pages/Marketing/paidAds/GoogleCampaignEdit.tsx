import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import {
  GOOGLE_SEARCH_LIMITS, GoogleRequestError, type GoogleActionResult, type GoogleAdsApi, type GoogleCampaign,
  type GoogleCampaignChange, type GoogleCampaignEditView, type GoogleKeywordRow, type GoogleMatchType,
} from '@/lib/googleAds/client';
import { googleAdsErrorText } from '@/lib/googleAds/errors';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Tabs } from '@/components/ui/standard/Tabs';
import { formatDate, formatDateTime } from '@/components/ui/standard/dates';
import { ErrorNotice, useStudio } from '../StudioWorkspace';
import { Field, Modal } from '../StudioForms';
import { formats } from '../StudioMetaNumbers';

type EditApi = Pick<GoogleAdsApi, 'editView' | 'changeBudget' | 'addKeywords' | 'keywordStatus' | 'removeKeyword' | 'editAd'>;
type Studio = ReturnType<typeof useStudio>;

function textLines(value: string): string[] {
  return value.split('\n').map(line => line.trim()).filter(Boolean);
}

function keywordKey(matchType: string, text: string): string {
  return `${matchType}:${text.toLocaleLowerCase('en').replace(/\s+/g, ' ')}`;
}

function matchLabel(s: Studio, matchType: string): string {
  return matchType === 'EXACT' ? s.text('مطابقة تامة', 'Exact') : matchType === 'PHRASE' ? s.text('مطابقة العبارة', 'Phrase') : s.text('مطابقة واسعة', 'Broad');
}

/** Riyadh has no daylight saving: its wall time is UTC + 3 hours. */
function riyadhDateTime(iso: string, ar: boolean): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '—';
  const wall = new Date(at + 3 * 3_600_000).toISOString();
  return formatDateTime(wall.slice(0, 10), wall.slice(11, 16), new Date(), ar ? 'ar' : 'en');
}

/** Google's review of the ad, in plain words. */
function adReview(s: Studio, ad: GoogleCampaignEditView['ad']): { label: string; tone: 'success' | 'sand' | 'danger' } {
  if (ad.approval_status === 'DISAPPROVED') return { label: s.text('رفضته Google', 'Disapproved by Google'), tone: 'danger' };
  if (ad.review_status === 'REVIEW_IN_PROGRESS' || ad.review_status === 'UNDER_APPEAL') return { label: s.text('قيد مراجعة Google', 'Google is reviewing it'), tone: 'sand' };
  if (ad.approval_status === 'APPROVED') return { label: s.text('اعتمدته Google', 'Approved by Google'), tone: 'success' };
  if (ad.approval_status === 'APPROVED_LIMITED' || ad.approval_status === 'AREA_OF_INTEREST_ONLY') return { label: s.text('اعتمدته Google بقيود', 'Approved with limits'), tone: 'sand' };
  return { label: s.text('لم تراجعه Google بعد', 'Not reviewed by Google yet'), tone: 'sand' };
}

function changeSummary(s: Studio, change: GoogleCampaignChange, money: (value: number) => string): string {
  const requested = change.requested ?? {};
  const before = change.before ?? {};
  if (change.action === 'budget') {
    const from = typeof before.amount_sar === 'number' ? money(before.amount_sar) : null;
    const to = typeof requested.lifetime_budget === 'number' ? money(requested.lifetime_budget) : '—';
    return from ? s.text(`الميزانية: ${from} ← ${to}`, `Budget: ${from} → ${to}`) : s.text(`الميزانية: ${to}`, `Budget: ${to}`);
  }
  if (change.action === 'keyword_add') {
    const words = Array.isArray(requested.keywords) ? requested.keywords.map(item => (item as { text?: unknown }).text).filter((text): text is string => typeof text === 'string') : [];
    return s.text(`إضافة كلمات: ${words.join('، ')}`, `Added keywords: ${words.join(', ')}`);
  }
  const word = typeof before.text === 'string' ? before.text : typeof requested.criterion_id === 'string' ? requested.criterion_id : '';
  if (change.action === 'keyword_pause') return s.text(`إيقاف الكلمة: ${word}`, `Paused keyword: ${word}`);
  if (change.action === 'keyword_enable') return s.text(`تشغيل الكلمة: ${word}`, `Turned on keyword: ${word}`);
  if (change.action === 'keyword_remove') return s.text(`حذف الكلمة: ${word}`, `Removed keyword: ${word}`);
  return s.text('تعديل نص الإعلان', 'Edited the ad text');
}

function changeStatus(s: Studio, status: GoogleCampaignChange['status']): { label: string; tone: 'success' | 'sand' | 'danger' } {
  if (status === 'confirmed') return { label: s.text('أكدته Google', 'Confirmed by Google'), tone: 'success' };
  if (status === 'rejected') return { label: s.text('لم يُنفذ', 'Not done'), tone: 'danger' };
  if (status === 'attempted') return { label: s.text('ينتظر Google', 'Waiting for Google'), tone: 'sand' };
  return { label: s.text('غير مؤكد', 'Unconfirmed'), tone: 'sand' };
}

/**
 * Edit a Google Search campaign this app created: its total budget, its keywords and its responsive search ad. Every
 * part is read live from Google when this opens and again after each change; nothing here turns the campaign on.
 */
export function GoogleCampaignEdit({ api, campaign, canBudget, canPush, onClose, onChanged }: {
  api: EditApi;
  campaign: GoogleCampaign;
  canBudget: boolean;
  canPush: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const s = useStudio();
  const f = formats(s.ar, 'SAR');
  const [view, setView] = useState<GoogleCampaignEditView | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [tab, setTab] = useState(canBudget ? 'budget' : 'keywords');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<readonly [ar: string, en: string] | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try { setView(await api.editView(campaign.external_id)); }
    catch (cause) { setLoadError(cause); }
  }, [api, campaign.external_id]);
  useEffect(() => { void load(); }, [load]);

  /** Sends one change, then reads the campaign again from Google so the screen shows what Google has. */
  async function apply(key: string, work: () => Promise<GoogleActionResult>, done: readonly [ar: string, en: string]): Promise<boolean> {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const result = await work();
      if (result.state && result.state !== 'confirmed') throw new GoogleRequestError(409, 'change_unconfirmed');
      setNotice(done);
      await Promise.all([load(), onChanged()]);
      return true;
    } catch (cause) {
      setError(cause);
      if (cause instanceof GoogleRequestError && ['change_unconfirmed', 'keyword_not_found', 'ad_not_found', 'keyword_exists'].includes(cause.code)) await load();
      return false;
    } finally { setBusy(''); }
  }

  return <Modal wide busy={Boolean(busy)} title={s.text('تعديل حملة Google', 'Edit Google campaign')} onClose={onClose}
    footer={<button className="app-btn" onClick={onClose} disabled={Boolean(busy)}>{s.text('إغلاق', 'Close')}</button>}>
    <p><strong><bdi>{campaign.name}</bdi></strong></p>
    <p className="app-muted">{s.text('تُقرأ الميزانية والكلمات والإعلان من Google مباشرة. لا يشغّل أي تعديل هنا الحملة ولا يوقفها.', 'The budget, keywords and ad are read live from Google. No change here turns the campaign on or off.')}</p>
    {notice && <div className="app-notice" role="status">{s.text(notice[0], notice[1])}</div>}
    <ErrorNotice error={error ? googleAdsErrorText(error, s.ar) : null} onClose={() => setError(null)} />
    {loadError ? <>
      <ErrorNotice error={googleAdsErrorText(loadError, s.ar)} />
      <button className="app-btn" onClick={() => void load()}><RefreshCw size={14} />{s.text('إعادة المحاولة', 'Retry')}</button>
    </> : !view ? <div className="app-loading" role="status">{s.text('جارٍ القراءة من Google…', 'Reading from Google…')}</div>
      : <Tabs label={s.text('أجزاء الحملة', 'Campaign parts')} selectedKey={tab} onChange={setTab} items={[
        { key: 'budget', label: s.text('الميزانية', 'Budget'), content: <BudgetPart s={s} f={f} view={view} campaign={campaign} canBudget={canBudget} busy={busy}
          onSave={amount => apply('budget', () => api.changeBudget(campaign.external_id, amount), ['أكدت Google الميزانية الجديدة.', 'Google confirmed the new budget.'])} /> },
        { key: 'keywords', label: s.text('الكلمات المفتاحية', 'Keywords'), count: view.keywords.length, content: <KeywordsPart s={s} view={view} canPush={canPush} busy={busy}
          onAdd={keywords => apply('keywords', () => api.addKeywords(campaign.external_id, keywords), ['أكدت Google إضافة الكلمات.', 'Google confirmed the new keywords.'])}
          onStatus={(keyword, status) => apply(`keyword:${keyword.criterion_id}`, () => api.keywordStatus(campaign.external_id, keyword.criterion_id, status), status === 'PAUSED'
            ? ['أكدت Google إيقاف الكلمة.', 'Google confirmed the keyword is paused.'] : ['أكدت Google تشغيل الكلمة.', 'Google confirmed the keyword is on.'])}
          onRemove={keyword => apply(`keyword:${keyword.criterion_id}`, () => api.removeKeyword(campaign.external_id, keyword.criterion_id), ['أكدت Google حذف الكلمة.', 'Google confirmed the keyword was removed.'])} /> },
        { key: 'ad', label: s.text('الإعلان', 'Ad'), content: <AdPart s={s} view={view} canPush={canPush} busy={busy}
          onSave={copy => apply('ad', () => api.editAd(campaign.external_id, view.ad.ad_id, copy), ['أكدت Google النص الجديد. ستراجع Google الإعلان قبل أن يظهر.', 'Google confirmed the new text. Google reviews the ad before it can show.'])} /> },
      ]} />}
    {view && view.changes.length > 0 && <section className="google-edit-changes" aria-labelledby="google-edit-changes-title">
      <h3 id="google-edit-changes-title">{s.text('آخر التعديلات', 'Recent changes')}</h3>
      <ul className="google-edit-list">{view.changes.map(change => {
        const state = changeStatus(s, change.status);
        return <li key={change.id}>
          <span><bdi>{changeSummary(s, change, f.money)}</bdi></span>{' '}
          <StatusChip tone={state.tone}>{state.label}</StatusChip>{' '}
          <span className="app-muted"><bdi>{riyadhDateTime(change.created_at, s.ar)}</bdi></span>
          {change.status !== 'confirmed' && change.reason && <small className="app-muted google-edit-reason"><bdi>{change.reason}</bdi></small>}
        </li>;
      })}</ul>
    </section>}
  </Modal>;
}

function BudgetPart({ s, f, view, campaign, canBudget, busy, onSave }: {
  s: Studio; f: ReturnType<typeof formats>; view: GoogleCampaignEditView; campaign: GoogleCampaign; canBudget: boolean; busy: string;
  onSave: (amount: number) => Promise<boolean>;
}) {
  const [amount, setAmount] = useState('');
  const [invalid, setInvalid] = useState('');
  const holdOpen = campaign.hold?.status === 'open';
  const lastDay = formatDate(new Date(Date.parse(view.ends_at) + 3 * 3_600_000).toISOString().slice(0, 10), new Date(), s.ar ? 'ar' : 'en');
  async function submit() {
    const value = Number(amount);
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isFinite(value) || value <= 0) {
      setInvalid(s.text('أدخل ميزانية موجبة بحد أقصى منزلتين عشريتين.', 'Enter a positive budget with at most two decimal places.'));
      return;
    }
    setInvalid('');
    if (await onSave(value)) setAmount('');
  }
  return <div className="google-edit-part">
    <p>{s.text('الميزانية الكاملة في Google: ', 'Lifetime budget at Google: ')}<strong data-testid="google-edit-budget"><bdi>{f.money(view.budget.amount_sar)}</bdi></strong></p>
    <p className="app-muted">{s.text(`أقصى ما تصرفه Google على هذه الحملة كلها حتى آخر يوم فيها (${lastDay}). تغييرها لا يشغّل الحملة ولا يوقفها.`, `The most Google spends on this whole campaign, up to its last day (${lastDay}). Changing it doesn’t turn the campaign on or off.`)}</p>
    {!canBudget ? <p className="app-muted">{s.text('لا تملك صلاحية تغيير الميزانية.', 'You don’t have permission to change budgets.')}</p>
      : holdOpen ? <div className="app-notice"><AlertCircle size={17} /><span>{s.text('هذه الحملة تحجز ميزانيتها من محفظتك، فلا تتغير الميزانية ما دام الحجز مفتوحاً.', 'This campaign holds its budget from your wallet, so the budget can’t change while that hold is open.')}</span></div>
        : <form noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="app-fields">
            <Field label={s.text('الميزانية الكاملة الجديدة (ر.س)', 'New lifetime budget (SAR)')} error={invalid}>
              <input aria-label={s.text('الميزانية الكاملة الجديدة (ر.س)', 'New lifetime budget (SAR)')} type="number" min="0.01" step="0.01" inputMode="decimal"
                value={amount} onChange={event => setAmount(event.target.value)} />
            </Field>
          </div>
          <button type="submit" className="app-btn primary" disabled={Boolean(busy) || !amount}>{busy === 'budget' ? s.text('جارٍ التغيير…', 'Changing…') : s.text('غيّر الميزانية', 'Change budget')}</button>
        </form>}
  </div>;
}

function KeywordsPart({ s, view, canPush, busy, onAdd, onStatus, onRemove }: {
  s: Studio; view: GoogleCampaignEditView; canPush: boolean; busy: string;
  onAdd: (keywords: { text: string; match_type: GoogleMatchType }[]) => Promise<boolean>;
  onStatus: (keyword: GoogleKeywordRow, status: 'ENABLED' | 'PAUSED') => Promise<boolean>;
  onRemove: (keyword: GoogleKeywordRow) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [matchType, setMatchType] = useState<GoogleMatchType>('EXACT');
  const [invalid, setInvalid] = useState('');
  const [removing, setRemoving] = useState<GoogleKeywordRow | null>(null);
  const lines = textLines(text);
  const limit = GOOGLE_SEARCH_LIMITS.keywords;
  async function submit() {
    const existing = new Set(view.keywords.map(keyword => keywordKey(keyword.match_type, keyword.text)));
    const keys = lines.map(line => keywordKey(matchType, line));
    if (lines.length < 1 || lines.some(line => line.length > GOOGLE_SEARCH_LIMITS.keywordLength) || new Set(keys).size !== keys.length) {
      setInvalid(s.text('أدخل كلمات مختلفة، كل واحدة في سطر وبحد أقصى 80 حرفاً.', 'Enter different keywords, one per line, with at most 80 characters each.'));
      return;
    }
    if (keys.some(key => existing.has(key))) { setInvalid(s.text('بعض هذه الكلمات موجود في الحملة بنوع المطابقة نفسه.', 'Some of these keywords are already in the campaign with the same match type.')); return; }
    if (view.keywords.length + lines.length > limit) { setInvalid(s.text(`تحتفظ الحملة بـ ${limit} كلمة كحد أقصى.`, `A campaign keeps at most ${limit} keywords.`)); return; }
    setInvalid('');
    if (await onAdd(lines.map(line => ({ text: line, match_type: matchType })))) setText('');
  }
  return <div className="google-edit-part">
    <p className="app-muted">{s.text(`${view.keywords.length} من ${limit} كلمة. الكلمة الموقوفة لا تُظهر الإعلان؛ والحذف نهائي.`, `${view.keywords.length} of ${limit} keywords. A paused keyword doesn’t show the ad; removing one is final.`)}</p>
    <ul className="google-edit-list">{view.keywords.map(keyword => <li key={keyword.criterion_id}>
      <span className="google-edit-keyword"><bdi>{keyword.text}</bdi> <span className="app-muted">· {matchLabel(s, keyword.match_type)}</span></span>{' '}
      <StatusChip tone={keyword.status === 'ENABLED' ? 'success' : 'sand'}>{keyword.status === 'ENABLED' ? s.text('تعمل', 'On') : s.text('موقوفة', 'Paused')}</StatusChip>
      {canPush && <span className="pa-actions">
        <button className="app-btn" disabled={Boolean(busy)} onClick={() => void onStatus(keyword, keyword.status === 'ENABLED' ? 'PAUSED' : 'ENABLED')}>
          {keyword.status === 'ENABLED' ? s.text('إيقاف', 'Pause') : s.text('تشغيل', 'Turn on')}
        </button>
        <button className="app-btn" disabled={Boolean(busy) || view.keywords.length <= 1} title={view.keywords.length <= 1 ? s.text('تحتاج الحملة كلمة واحدة على الأقل.', 'The campaign needs at least one keyword.') : undefined}
          onClick={() => setRemoving(keyword)}>{s.text('حذف', 'Remove')}</button>
      </span>}
    </li>)}</ul>
    {canPush ? <form noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="app-fields">
        <Field full label={s.text('كلمات جديدة، واحدة في كل سطر', 'New keywords, one per line')} error={invalid} hint={`${lines.length}/${Math.max(0, limit - view.keywords.length)}`}>
          <textarea aria-label={s.text('كلمات جديدة، واحدة في كل سطر', 'New keywords, one per line')} rows={3} value={text} onChange={event => setText(event.target.value)} />
        </Field>
        <Field label={s.text('نوع المطابقة', 'Match type')} hint={s.text('التامة تطابق العبارة نفسها، والعبارة تحافظ على ترتيبها، والواسعة تسمح بصيغ مرتبطة.', 'Exact matches the same phrase, Phrase preserves its order, and Broad allows related wording.')}>
          <ChoiceButtons label={s.text('نوع المطابقة', 'Match type')} value={matchType} options={[
            { value: 'EXACT', label: s.text('مطابقة تامة', 'Exact') },
            { value: 'PHRASE', label: s.text('مطابقة العبارة', 'Phrase') },
            { value: 'BROAD', label: s.text('مطابقة واسعة', 'Broad') },
          ]} onChange={value => setMatchType(value as GoogleMatchType)} />
        </Field>
      </div>
      <button type="submit" className="app-btn primary" disabled={Boolean(busy) || !lines.length || view.keywords.length >= limit}>
        {busy === 'keywords' ? s.text('جارٍ الإضافة…', 'Adding…') : s.text('أضف الكلمات', 'Add keywords')}
      </button>
    </form> : <p className="app-muted">{s.text('لا تملك صلاحية تعديل الكلمات.', 'You don’t have permission to edit keywords.')}</p>}
    <ConfirmAction open={removing !== null} onClose={() => setRemoving(null)} title={s.text('حذف كلمة مفتاحية', 'Remove keyword')}
      consequence={removing ? s.text(`ستُحذف «${removing.text}» من الحملة في Google نهائياً. لإيقافها مؤقتاً استخدم «إيقاف».`, `“${removing.text}” will be removed from the campaign at Google for good. To stop it for now, use Pause instead.`) : ''}
      actionLabel={s.text('احذف الكلمة', 'Remove keyword')} onConfirm={async () => { if (removing) await onRemove(removing); }} />
  </div>;
}

function AdPart({ s, view, canPush, busy, onSave }: {
  s: Studio; view: GoogleCampaignEditView; canPush: boolean; busy: string;
  onSave: (copy: { headlines: string[]; descriptions: string[] }) => Promise<boolean>;
}) {
  const [headlines, setHeadlines] = useState(view.ad.headlines.join('\n'));
  const [descriptions, setDescriptions] = useState(view.ad.descriptions.join('\n'));
  const [errors, setErrors] = useState<{ headlines?: string; descriptions?: string }>({});
  useEffect(() => {
    setHeadlines(view.ad.headlines.join('\n'));
    setDescriptions(view.ad.descriptions.join('\n'));
  }, [view.ad.ad_id, view.ad.headlines, view.ad.descriptions]);
  const limits = GOOGLE_SEARCH_LIMITS;
  const headlineLines = textLines(headlines), descriptionLines = textLines(descriptions);
  const longestHeadline = Math.max(0, ...headlineLines.map(line => line.length));
  const longestDescription = Math.max(0, ...descriptionLines.map(line => line.length));
  const review = adReview(s, view.ad);
  async function submit() {
    const next: typeof errors = {};
    if (headlineLines.length < limits.headlinesMin || headlineLines.length > limits.headlinesMax || longestHeadline > limits.headlineLength || new Set(headlineLines).size !== headlineLines.length) {
      next.headlines = s.text('أدخل من 3 إلى 15 عنواناً مختلفاً، كل واحد في سطر وبحد أقصى 30 حرفاً.', 'Enter 3–15 distinct headlines, one per line, with at most 30 characters each.');
    }
    if (descriptionLines.length < limits.descriptionsMin || descriptionLines.length > limits.descriptionsMax || longestDescription > limits.descriptionLength || new Set(descriptionLines).size !== descriptionLines.length) {
      next.descriptions = s.text('أدخل من وصفين إلى 4 أوصاف مختلفة، كل واحد في سطر وبحد أقصى 90 حرفاً.', 'Enter 2–4 distinct descriptions, one per line, with at most 90 characters each.');
    }
    setErrors(next);
    if (Object.keys(next).length) return;
    await onSave({ headlines: headlineLines, descriptions: descriptionLines });
  }
  return <div className="google-edit-part">
    <p>{s.text('حالة المراجعة في Google: ', 'Google review: ')}<StatusChip tone={review.tone}>{review.label}</StatusChip></p>
    {view.ad.final_url && <p className="app-muted" style={{ overflowWrap: 'anywhere' }}>{s.text('صفحة الهبوط: ', 'Landing page: ')}<bdi dir="ltr">{view.ad.final_url}</bdi></p>}
    <div className="app-notice" data-testid="google-ad-review-note"><AlertCircle size={17} /><span>
      {s.text('تراجع Google الإعلان المعدَّل من جديد قبل أن يظهر. حتى تعتمد النص الجديد قد لا يظهر هذا الإعلان. تقول Google إن معظم المراجعات تنتهي خلال يوم عمل واحد.', 'Google reviews an edited ad again before it can show. Until Google approves the new text, this ad may not show. Google says most reviews finish within one business day.')}
    </span></div>
    {canPush ? <form noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="app-fields">
        <Field full label={s.text('العناوين، واحد في كل سطر', 'Headlines, one per line')} error={errors.headlines} hint={`${headlineLines.length}/${limits.headlinesMax} · ${longestHeadline}/${limits.headlineLength}`}>
          <textarea aria-label={s.text('العناوين، واحد في كل سطر', 'Headlines, one per line')} rows={6} value={headlines} onChange={event => setHeadlines(event.target.value)} />
        </Field>
        <Field full label={s.text('الأوصاف، واحد في كل سطر', 'Descriptions, one per line')} error={errors.descriptions} hint={`${descriptionLines.length}/${limits.descriptionsMax} · ${longestDescription}/${limits.descriptionLength}`}>
          <textarea aria-label={s.text('الأوصاف، واحد في كل سطر', 'Descriptions, one per line')} rows={4} value={descriptions} onChange={event => setDescriptions(event.target.value)} />
        </Field>
      </div>
      <button type="submit" className="app-btn primary" disabled={Boolean(busy)}>{busy === 'ad' ? s.text('جارٍ الحفظ…', 'Saving…') : s.text('احفظ نص الإعلان', 'Save ad text')}</button>
    </form> : <>
      <p className="app-muted">{s.text('لا تملك صلاحية تعديل الإعلان.', 'You don’t have permission to edit the ad.')}</p>
      <ul className="google-edit-list">{[...view.ad.headlines, ...view.ad.descriptions].map(line => <li key={line}><bdi>{line}</bdi></li>)}</ul>
    </>}
  </div>;
}
