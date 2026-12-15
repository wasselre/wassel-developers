/**
 * The Market section's short forms, each in an Overlay: a competitor, one of its projects, and «سجّل ما رأيته» (an
 * observation with its source and link). Every check is the database's; a refusal is said in the form.
 */
import { useMemo, useState } from 'react';
import { ExternalLink, Plus } from 'lucide-react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FormRow, MoneyField, TextField } from '@/components/ui/standard/Field';
import { MultiSelectField, SelectField } from '@/components/ui/standard/SelectField';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { toDateValue } from '@/components/ui/standard/dates';
import {
  CHANNELS, COMPETITOR_KINDS, OBSERVATION_KINDS, STAGES, marketApi, refusal, say,
  type Channel, type Competitor, type CompetitorKind, type CompetitorProject, type ObservationKind, type OurProject, type ProjectStage,
} from '@/lib/marketWatch';
import { ClientChoice, useNewRowClient, useSources, useText } from './shared';

const list = (text: string) => text.split(/[,،\n]/).map((x) => x.trim()).filter(Boolean);
export const PLATFORMS: [string, string][] = [
  ['instagram', 'Instagram'], ['x', 'X'], ['tiktok', 'TikTok'], ['snapchat', 'Snapchat'], ['linkedin', 'LinkedIn'],
  ['youtube', 'YouTube'], ['facebook', 'Facebook'], ['other', '—'],
];

/** Add a competitor, or change one. */
export function CompetitorDialog({ open, competitor, onClose, onSaved }: {
  open: boolean;
  competitor?: Competitor | null;
  onClose: () => void;
  onSaved: (saved: Competitor) => void;
}) {
  const { ar, t } = useText();
  const client = useNewRowClient();
  const [nameAr, setNameAr] = useState(competitor?.name_ar ?? '');
  const [nameEn, setNameEn] = useState(competitor?.name_en ?? '');
  const [kind, setKind] = useState<CompetitorKind>(competitor?.kind ?? 'developer');
  const [website, setWebsite] = useState(competitor?.website ?? '');
  const [accounts, setAccounts] = useState(competitor?.accounts?.length ? competitor.accounts : [{ platform: 'instagram', url: '' }]);
  const [cities, setCities] = useState((competitor?.cities ?? []).join('، '));
  const [licence, setLicence] = useState(competitor?.licence ?? '');
  const [note, setNote] = useState(competitor?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    if (!nameAr.trim() && !nameEn.trim()) { setError(t('اكتب اسم المنافس.', 'Write the competitor’s name.')); return; }
    setBusy(true); setError('');
    try {
      const saved = await marketApi.saveCompetitor({
        id: competitor?.id ?? null, client_id: competitor ? undefined : client.value || null,
        name_ar: nameAr, name_en: nameEn, kind, website, accounts: accounts.filter((a) => a.url.trim()),
        cities: list(cities), licence, note,
      });
      onSaved(saved);
    } catch (e) {
      setError(refusal(e, ar, ['تعذّر حفظ المنافس. حاول مرة أخرى.', 'The competitor could not be saved. Try again.']));
    } finally { setBusy(false); }
  }

  return (
    <Overlay open={open} onClose={onClose} title={competitor ? t('تعديل المنافس', 'Edit competitor') : t('إضافة منافس', 'Add competitor')}
      primary={{ label: t('حفظ', 'Save'), onClick: save, busy }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      {!competitor && <ClientChoice state={client} />}
      <FormRow>
        <TextField label={t('الاسم بالعربية', 'Name in Arabic')} value={nameAr} onChange={setNameAr} dir="rtl" maxLength={120} />
        <TextField label={t('الاسم بالإنجليزية', 'Name in English')} value={nameEn} onChange={setNameEn} dir="ltr" maxLength={120} optional />
      </FormRow>
      <ChoiceButtons label={t('نوع الشركة', 'Kind of company')} value={kind} onChange={(v) => setKind(v as CompetitorKind)}
        options={(Object.keys(COMPETITOR_KINDS) as CompetitorKind[]).map((k) => ({ value: k, label: say(COMPETITOR_KINDS[k], ar) }))} />
      <FormRow>
        <TextField label={t('الموقع', 'Website')} value={website} onChange={setWebsite} dir="ltr" type="url" optional placeholder="https://" />
        <TextField label={t('المدن', 'Cities')} value={cities} onChange={setCities} optional hint={t('افصل بينها بفاصلة.', 'Separate them with commas.')} />
      </FormRow>
      {accounts.map((account, index) => (
        <FormRow key={index}>
          <SelectField label={t('المنصة', 'Platform')} value={account.platform}
            options={PLATFORMS.map(([value, label]) => ({ value, label: value === 'other' ? t('أخرى', 'Other') : label }))}
            onChange={(platform) => setAccounts(accounts.map((a, i) => (i === index ? { ...a, platform } : a)))} />
          <TextField label={t('رابط الحساب العام', 'Public account link')} value={account.url} dir="ltr" type="url" optional placeholder="https://"
            onChange={(url) => setAccounts(accounts.map((a, i) => (i === index ? { ...a, url } : a)))} />
        </FormRow>
      ))}
      <div><Button tone="quiet" icon={<Plus size={16} aria-hidden />} onClick={() => setAccounts([...accounts, { platform: 'x', url: '' }])}>{t('حساب آخر', 'Another account')}</Button></div>
      <TextField label={t('رقم ترخيص فال للشركة', 'Company FAL licence number')} value={licence} onChange={setLicence} dir="ltr" maxLength={40} optional
        hint={t('ترخيص الشركة كما يظهر في إعلاناتها، لا ترخيص شخص.', 'The company’s licence as its ads show it, never a person’s.')} />
      <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} textarea rows={3} maxLength={2000} optional />
      <p className="mk-note">{t('سجّل الشركة فقط: لا أسماء موظفيها ولا أرقام هواتفهم.', 'Record the company only: not its staff’s names or phone numbers.')}</p>
      {error && <p className="mk-error" role="alert">{error}</p>}
    </Overlay>
  );
}

/** Add a competitor's project, or change one; which of our projects it competes with. */
export function ProjectDialog({ open, competitorId, project, ourProjects, onClose, onSaved }: {
  open: boolean;
  competitorId: string;
  project?: CompetitorProject | null;
  ourProjects: OurProject[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { ar, t } = useText();
  const [name, setName] = useState(project?.name ?? '');
  const [city, setCity] = useState(project?.city ?? '');
  const [district, setDistrict] = useState(project?.district ?? '');
  const [units, setUnits] = useState((project?.unit_types ?? []).join('، '));
  const [stage, setStage] = useState<string>(project?.stage ?? '');
  const [licence, setLicence] = useState(project?.licence ?? '');
  const [url, setUrl] = useState(project?.url ?? '');
  const [ours, setOurs] = useState<string[]>(project?.our_projects.map((o) => o.id) ?? []);
  const [note, setNote] = useState(project?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    if (!name.trim()) { setError(t('اكتب اسم المشروع.', 'Write the project’s name.')); return; }
    setBusy(true); setError('');
    try {
      await marketApi.saveProject({
        id: project?.id ?? null, competitor_id: competitorId, name, city, district, unit_types: list(units),
        stage: stage || null, licence, url, our_project_ids: ours, note,
      });
      onSaved();
    } catch (e) {
      setError(refusal(e, ar, ['تعذّر حفظ المشروع. حاول مرة أخرى.', 'The project could not be saved. Try again.']));
    } finally { setBusy(false); }
  }

  return (
    <Overlay open={open} onClose={onClose} title={project ? t('تعديل مشروع المنافس', 'Edit competitor project') : t('إضافة مشروع للمنافس', 'Add competitor project')}
      primary={{ label: t('حفظ', 'Save'), onClick: save, busy }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <TextField label={t('اسم المشروع', 'Project name')} value={name} onChange={setName} maxLength={120} />
      <FormRow>
        <TextField label={t('المدينة', 'City')} value={city} onChange={setCity} maxLength={80} optional />
        <TextField label={t('الحي', 'District')} value={district} onChange={setDistrict} maxLength={80} optional
          hint={t('يقارنه الوكيل بمشاريعنا في الحي نفسه.', 'The agent compares it with our projects in the same district.')} />
      </FormRow>
      <ChoiceButtons label={t('المرحلة', 'Stage')} value={stage} onChange={setStage}
        options={[{ value: '', label: t('غير معروفة', 'Not known') }, ...(Object.keys(STAGES) as ProjectStage[]).map((k) => ({ value: k, label: say(STAGES[k], ar) }))]} />
      <FormRow>
        <TextField label={t('أنواع الوحدات', 'Unit types')} value={units} onChange={setUnits} optional hint={t('مثل: شقق، فلل. افصل بفاصلة.', 'Such as flats, villas. Separate with commas.')} />
        <TextField label={t('رقم ترخيص وافي', 'Wafi licence number')} value={licence} onChange={setLicence} dir="ltr" maxLength={40} optional />
      </FormRow>
      <TextField label={t('رابط صفحة المشروع', 'Project page link')} value={url} onChange={setUrl} dir="ltr" type="url" optional placeholder="https://" />
      {ourProjects.length > 0
        ? <MultiSelectField label={t('مشاريعنا التي ينافسها', 'Competes with our projects')} value={ours} onChange={setOurs}
            options={ourProjects.map((o) => ({ value: o.id, label: o.name }))} />
        : <p className="mk-note">{t('لا مشاريع لهذا العميل بعد للمقارنة بها.', 'This client has no projects to compare with yet.')}</p>}
      <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} textarea rows={3} maxLength={2000} optional />
      {error && <p className="mk-error" role="alert">{error}</p>}
    </Overlay>
  );
}

/** Kinds that the source must cover, so the source list offers only the places where that thing can be seen. */
const COVERS: Record<ObservationKind, string> = { price: 'price', ad: 'ad', offer: 'offer', message: 'message', launch: 'launch', other: '' };
const AD_CHANNELS: Channel[] = ['meta', 'google', 'tiktok', 'snapchat', 'x', 'linkedin', 'youtube', 'billboard', 'sms', 'other'];
const PLACE_CHANNELS: Channel[] = ['website', 'listing', 'exhibition', 'sales_office', 'meta', 'x', 'tiktok', 'snapchat', 'linkedin', 'youtube', 'other'];

/** «سجّل ما رأيته»: one thing a competitor did, the day it was seen, where, and the link to it. */
export function ObservationDialog({ open, competitorId, projects, canAddProject = false, initialKind = 'price', onClose, onSaved }: {
  open: boolean;
  competitorId: string;
  projects: CompetitorProject[];
  /** Whoever may keep the competitor's file adds a project seen for the first time from here, by its name. */
  canAddProject?: boolean;
  initialKind?: ObservationKind;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { ar, t } = useText();
  const { sources, failed: sourcesFailed, retry } = useSources();
  const today = toDateValue(new Date());
  const [kind, setKind] = useState<ObservationKind>(initialKind);
  const [projectId, setProjectId] = useState('');
  const [seenOn, setSeenOn] = useState(today);
  const [channel, setChannel] = useState<string>('');
  const [priceFrom, setPriceFrom] = useState<number | null>(null);
  const [priceTo, setPriceTo] = useState<number | null>(null);
  const [perMetre, setPerMetre] = useState<number | null>(null);
  const [unitType, setUnitType] = useState('');
  const [message, setMessage] = useState('');
  const [offer, setOffer] = useState('');
  const [adLicence, setAdLicence] = useState('');
  const [adLastSeen, setAdLastSeen] = useState('');
  const [sourceKey, setSourceKey] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const usable = useMemo(() => (sources ?? []).filter((s) => s.in_use && (!COVERS[kind] || s.covers.includes(COVERS[kind]))), [sources, kind]);
  const source = usable.find((s) => s.key === sourceKey) ?? null;
  const linkNeeded = source ? source.key !== 'field_visit' : true;
  const [added, setAdded] = useState<{ id: string; name: string }[]>([]);
  const live = [...added, ...projects.filter((p) => !p.archived_at)];
  async function addProject(name: string) {
    const made = await marketApi.saveProject({ competitor_id: competitorId, name: name.trim() });
    setAdded((list) => [{ id: made.id, name: made.name }, ...list]);
    return { value: made.id, label: made.name };
  }

  async function save() {
    if (!source) { setError(t('اختر المصدر الذي رأيته فيه.', 'Choose where you saw it.')); return; }
    if (linkNeeded && !sourceUrl.trim()) { setError(t('أضف رابط المكان الذي رأيته فيه.', 'Add the link to where you saw it.')); return; }
    setBusy(true); setError('');
    try {
      await marketApi.addObservation({
        competitor_id: competitorId, kind, project_id: projectId || null, observed_on: seenOn, channel: channel || null,
        price_from: priceFrom, price_to: priceTo, price_per_metre: perMetre, unit_type: unitType, message, offer,
        ad_licence: adLicence, ad_last_seen: adLastSeen || null, source_key: source.key, source_url: sourceUrl, note,
      });
      onSaved();
    } catch (e) {
      setError(refusal(e, ar, ['تعذّر حفظ ما سجّلته. حاول مرة أخرى.', 'What you recorded could not be saved. Try again.']));
    } finally { setBusy(false); }
  }

  const showPrice = kind === 'price' || kind === 'ad' || kind === 'offer' || kind === 'launch';
  const messageLabel = kind === 'ad' ? t('نص الإعلان', 'The ad’s words') : kind === 'message' ? t('الرسالة', 'The message') : t('ما قيل أو كُتب', 'What was said or written');
  return (
    <Overlay open={open} onClose={onClose} title={t('سجّل ما رأيته', 'Record what you saw')}
      primary={{ label: t('حفظ', 'Save'), onClick: save, busy, disabledReason: sources ? undefined : t('جارٍ تحميل المصادر…', 'Loading the sources…') }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <ChoiceButtons label={t('ماذا رأيت؟', 'What did you see?')} value={kind} onChange={(v) => { setKind(v as ObservationKind); setSourceKey(''); }}
        options={(Object.keys(OBSERVATION_KINDS) as ObservationKind[]).map((k) => ({ value: k, label: say(OBSERVATION_KINDS[k], ar) }))} />
      <FormRow>
        <SearchPicker label={t('المشروع', 'Project')} value={projectId} onChange={(v) => setProjectId(v)} noRecent
          options={[{ value: '', label: t('عن الشركة كلها، لا عن مشروع بعينه', 'The company in general') }, ...live.map((p) => ({ value: p.id, label: p.name }))]}
          onCreate={canAddProject ? addProject : undefined} />
        <DatePicker label={t('يوم الرصد', 'Day seen')} value={seenOn} onChange={setSeenOn} max={today} past />
      </FormRow>
      {showPrice && (
        <>
          <FormRow>
            <MoneyField label={t('السعر يبدأ من', 'Price from')} value={priceFrom} onChange={setPriceFrom} optional={kind !== 'price'} />
            <MoneyField label={t('السعر حتى', 'Price up to')} value={priceTo} onChange={setPriceTo} optional />
          </FormRow>
          <FormRow>
            <MoneyField label={t('سعر المتر', 'Price per m²')} value={perMetre} onChange={setPerMetre} optional />
            <TextField label={t('نوع الوحدة', 'Unit type')} value={unitType} onChange={setUnitType} maxLength={60} optional placeholder={t('مثل: شقة 3 غرف', 'Such as 3-bedroom flat')} />
          </FormRow>
        </>
      )}
      {(kind === 'ad' || kind === 'message' || kind === 'launch' || kind === 'other') && (
        <TextField label={messageLabel} value={message} onChange={setMessage} textarea rows={3} maxLength={2000} optional={kind === 'launch' || kind === 'other'} />
      )}
      {(kind === 'offer' || kind === 'ad') && (
        <TextField label={t('العرض', 'The offer')} value={offer} onChange={setOffer} textarea rows={2} maxLength={1000} optional={kind === 'ad'}
          placeholder={t('مثل: إعفاء من ضريبة التصرفات، دفعة أولى 5%', 'Such as transfer tax covered, 5% down payment')} />
      )}
      {kind === 'ad' && (
        <FormRow>
          <TextField label={t('رقم ترخيص الإعلان', 'Ad licence number')} value={adLicence} onChange={setAdLicence} dir="ltr" maxLength={40} optional />
          <DatePicker label={t('آخر يوم رأيته فيه', 'Last day seen')} value={adLastSeen} onChange={setAdLastSeen} min={seenOn} max={today} past optional clearable />
        </FormRow>
      )}
      <SelectField label={t('أين رأيته', 'Where it was seen')} value={channel} onChange={setChannel}
        options={[{ value: '', label: t('لم يُحدَّد', 'Not said') }, ...(kind === 'ad' ? AD_CHANNELS : PLACE_CHANNELS).map((c) => ({ value: c, label: say(CHANNELS[c], ar) }))]} />
      {sourcesFailed
        ? <p className="mk-error" role="alert">{t('تعذّر تحميل المصادر.', 'The sources could not be loaded.')} <Button tone="quiet" onClick={retry}>{t('أعد المحاولة', 'Try again')}</Button></p>
        : <SelectField label={t('المصدر', 'Source')} value={sourceKey} onChange={setSourceKey}
            options={[{ value: '', label: t('اختر المصدر', 'Choose the source') }, ...usable.map((s) => ({ value: s.key, label: ar ? s.name_ar : s.name_en }))]} />}
      {source && (
        <p className="mk-source-how">
          {ar ? source.how_ar : source.how_en}{' '}
          {source.url && <a className="standard-link mk-out" href={source.url} target="_blank" rel="noreferrer noopener">{t('افتح المصدر', 'Open the source')} <ExternalLink size={14} aria-hidden /></a>}
        </p>
      )}
      <TextField label={t('رابط ما رأيته', 'Link to what you saw')} value={sourceUrl} onChange={setSourceUrl}
        dir="ltr" type="url" placeholder="https://" optional={!linkNeeded}
        hint={linkNeeded ? t('الرابط يثبت ما سُجّل، ويُطلب لكل مصدر على الإنترنت.', 'The link proves what was recorded; every online source needs one.') : undefined} />
      <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} textarea rows={2} maxLength={2000} optional />
      <p className="mk-note">{t('سجّل ما يفعله المنافس فقط، دون أسماء أشخاص أو أرقامهم، ودون حكم عليه.', 'Record what the competitor does only: no one’s name or number, and no judgement of it.')}</p>
      {error && <p className="mk-error" role="alert">{error}</p>}
    </Overlay>
  );
}
