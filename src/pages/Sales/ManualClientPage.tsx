import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useReturnTarget } from '@/lib/navigation/useReturnTarget';
import { useAppStore } from '@/stores/appStore';
import { useFieldPermissionResolver, usePermission } from '@/hooks/usePermission';
import { bookingSinglePreference } from '@/lib/clientPrefs/bookingSimpleFields';
import { saveConflictText } from '@/lib/parties/errors';
import { normalizePhone, splitPhone } from '@/lib/phone';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, MoneyField, PhoneField, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { latinDigits } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { PageTop } from '@/components/ui/standard/PageTop';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useDraft } from '@/components/ui/standard/useDraft';
import { Overlay } from '@/components/ui/standard/Overlay';
import { ShellPageRegistration, useShellCarriesNavigation } from '@/components/layout/shellTrail';
import { UnsavedLinkGuard } from '@/pages/Records/unsavedLinkGuard';
import { salesRpc } from '@/lib/appSales/client';
import { phoneFieldSlugs, resolveClientLink } from '@/lib/haberchat/normalize';
import { blocking, fullPhone, registered, useNumberAnswer, useOwnerChoices } from '@/lib/appSales/colleagueClient';
import { COLLEAGUE_TEXT, ColleagueClientNote } from './components/ColleagueClientNote';
import { HeardAboutQuestion, heardAboutMissing, saveNamedCampaign, useHeardAboutField, useSourceRule } from './components/HeardAboutQuestion';
import { LinkedNumberNote } from './components/LinkedPersonNote';
import { HEARD_ABOUT_FIELD } from '@/lib/clientSource';
import QuickVisitModal from '@/pages/Followups/components/QuickVisitModal';

/**
 * «عميل جديد»: the few boxes the first step needs (L4.1) — name, phone, the main project and how to start — and, if
 * the client said them, the budget, the bedrooms and a short note (on a phone under «إضافة تفاصيل»). They are saved as
 * the client's preferences, as the follow-up page saves them. Routing assigns the task. What is typed is kept as a draft (L4.4) until the client is saved.
 */

const TEXT = {
  ar: {
    title: 'عميل جديد',
    clients: 'العملاء',
    name: 'اسم العميل',
    nameError: 'اكتب اسم العميل',
    phone: 'رقم الهاتف',
    linkedDraft: 'يعرض النموذج مسودة سابقة، لا بيانات الطلب الذي فتحته.',
    useLinked: 'استخدم بيانات الطلب',
    phoneError: 'اكتب رقم هاتف من 8 أرقام على الأقل',
    project: 'المشروع الرئيسي',
    projectSearch: 'اسم المشروع',
    unresolved: 'غير محدد',
    request: 'ما يبحث عنه العميل',
    addDetails: 'إضافة تفاصيل: الميزانية والغرف',
    budget: 'الحد الأقصى للميزانية',
    bedrooms: 'عدد غرف النوم المطلوب',
    bedroomsError: (min: number, max: number) => `اكتب عدداً من ${min} إلى ${max}`,
    note: 'ملاحظة قصيرة',
    action: 'الإجراء الأول',
    actions: { call: 'اتصال أول', whatsapp: 'الرد عبر واتساب', scheduled_call: 'اتصال في موعد محدد', none: 'سجل فقط — بدون مهمة' },
    when: 'موعد الاتصال — الرياض',
    whenError: 'اختر موعد الاتصال',
    whenPast: 'اختر موعداً قادماً',
    whenConfirm: 'تأكيد موعد الاتصال',
    help: 'اختر البداية المناسبة لهذا العميل.',
    save: 'إنشاء العميل',
    queued: 'حُفظ محلياً؛ ينتظر المزامنة',
    noAccess: 'لا تملك صلاحية إنشاء عميل.',
    loading: 'جارٍ فتح نموذج العميل',
    failed: 'لم نتمكن من فتح نموذج العميل. أعد المحاولة بعد قليل.',
    unsavedTitle: 'تغييرات غير محفوظة',
    unsavedMessage: 'لم يُنشأ العميل بعد. هل تريد إنشاءه قبل الخروج؟',
    saveAndExit: 'إنشاء العميل والخروج',
    discardAndExit: 'تجاهل والخروج',
    ownerIs: 'سيكون المسؤول:',
    firstCall: 'المكالمة الأولى:',
    ownerMe: 'أنا',
    ownerLater: 'يُحدَّد حين تُوزَّع أول مهمة',
    ownerCreator: 'العميل الذي تضيفه يبقى لك (إعدادات المبيعات ← التوزيع).',
    ownerRouted: 'يوزّع النظام العميل حسب المشروع والطاقة.',
    owner: 'المسؤول',
    ownerSearch: 'اسم الموظف',
    ownerChosen: 'اخترت المسؤول بنفسك، ولن يغيّره التوزيع.',
    keepRouting: 'اترك التوزيع يختار',
  },
  en: {
    title: 'New client',
    clients: 'Clients',
    name: 'Client name',
    nameError: "Enter the client's name",
    phone: 'Phone number',
    linkedDraft: 'The form shows an earlier draft, not the details of the request you opened.',
    useLinked: "Use the request's details",
    phoneError: 'Enter a phone number of at least 8 digits',
    project: 'Main project interest',
    projectSearch: 'Project name',
    unresolved: 'Unresolved',
    request: 'What the client is looking for',
    addDetails: 'Add details: budget and bedrooms',
    budget: 'Maximum budget',
    bedrooms: 'Desired bedrooms',
    bedroomsError: (min: number, max: number) => `Enter a number from ${min} to ${max}`,
    note: 'Short note',
    action: 'Initial action',
    actions: { call: 'Initial call', whatsapp: 'Answer in WhatsApp', scheduled_call: 'Scheduled call', none: 'Record only — no task' },
    when: 'Call time — Riyadh',
    whenError: 'Choose the call time',
    whenPast: 'Choose a time that has not passed',
    whenConfirm: 'Confirm the call time',
    help: 'Choose the right starting action.',
    save: 'Create client',
    queued: 'Saved locally; awaiting sync',
    noAccess: 'Client creation access required.',
    loading: 'Opening the client form',
    failed: 'We could not open the client form. Try again in a moment.',
    unsavedTitle: 'Unsaved changes',
    unsavedMessage: 'The client is not created yet. Create it before leaving?',
    saveAndExit: 'Create client & exit',
    discardAndExit: 'Discard & exit',
    ownerIs: 'Owner will be:',
    firstCall: 'First call:',
    ownerMe: 'Me',
    ownerLater: 'Set when the first task is routed',
    ownerCreator: 'A client you add stays yours (Sales settings → routing).',
    ownerRouted: 'Routing picks the owner from the project and capacity.',
    owner: 'Owner',
    ownerSearch: 'Employee name',
    ownerChosen: 'You chose the owner. Routing will not change it.',
    keepRouting: 'Let routing choose',
  },
} as const;

const ACTIONS = ['call', 'whatsapp', 'scheduled_call', 'none'] as const;
/** The «غير محدد» choice; saved as no project. */
const UNRESOLVED = '__unresolved';
/** Up to seven choices are buttons; more open a search picker (P4.1, P4.2). */
const MAX_BUTTONS = 7;

export interface ManualClientDraft {
  name: string;
  phone: string;
  project: string;
  action: string;
  when: string;
  /** Optional, and missing from a draft kept before 13 Dec 2026. */
  budget?: number | null;
  bedrooms?: string;
  note?: string;
  /** «كيف عرفت عنا؟»; empty when it was not asked. */
  heardAbout?: string;
  /** The campaign the client named for an exhibition, billboard or ad answer, when the company asks for it. */
  campaign?: string;
}

const EMPTY: ManualClientDraft = { name: '', phone: '', project: '', action: 'call', when: '', budget: null, bedrooms: '', note: '', heardAbout: '' };
const NOTE_LENGTH = 200;

/** The digits typed after the country code, the trunk 0 included, as the old form counted them. */
function typedDigits(phone: string) {
  return splitPhone(phone).rest.replace(/\D/g, '').length;
}

/** A call time (Riyadh wall clock, "YYYY-MM-DDTHH:MM") at or before now. */
function callTimeHasPassed(when: string, now = Date.now()) {
  const at = Date.parse(`${when}+03:00`);
  return Number.isNaN(at) || at <= now;
}

interface OwnerPreview {
  rule: 'creator' | 'routing' | 'later'; user_id: string | null; is_me: boolean; me_can_own: boolean; name_ar: string | null; name_en: string | null;
  /** Who makes the first call (a new-lead duty may make it rather than the owner). Older servers omit it. */
  first_call_user_id?: string | null; first_call_is_me?: boolean; first_call_name_ar?: string | null; first_call_name_en?: string | null;
}

/** Who will own the client being added (app_sales_new_client_owner, migration 20261116990000); null while unknown. */
function useOwnerPreview(project: string, action: string): OwnerPreview | null {
  const [preview, setPreview] = useState<OwnerPreview | null>(null);
  useEffect(() => {
    let live = true;
    salesRpc<OwnerPreview>('app_sales_new_client_owner', { p_project: project || null, p_action: action })
      .then((p) => { if (live) setPreview(p && typeof p === 'object' && 'rule' in p ? p : null); })
      .catch(() => { if (live) setPreview(null); });
    return () => { live = false; };
  }, [project, action]);
  return preview;
}

export default function ManualClientPage() {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const addToast = useAppStore((s) => s.addToast);
  const initialized = useAppStore((s) => s.initialized);
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const narrow = useNarrowScreen();
  const { pathname } = useLocation();
  const shellNavigation = useShellCarriesNavigation(pathname);
  const model = models.find((m) => m.name === 'clients');
  const canCreate = usePermission(model?.id ?? '', 'create');
  const fieldPermission = useFieldPermissionResolver(model?.id ?? '');
  /** A preference box shows only when the company has the field and this person may fill it. */
  const preferenceField = (slug: string) => {
    const field = model?.schema.sections.flatMap((section) => section.fields).find((item) => item.name === slug);
    return field && fieldPermission(field) === 'editable' ? field : undefined;
  };
  const budgetField = preferenceField('budget');
  const bedroomsField = preferenceField('preferred_bedrooms');
  const noteField = preferenceField('preference_notes');
  const heardAboutField = useHeardAboutField(model);
  const bedroomsMin = bedroomsField?.range_min ?? 1;
  const bedroomsMax = bedroomsField?.range_max ?? 10;
  const navigate = useNavigate();
  const backTarget = useReturnTarget('clients');
  const id = useMemo(() => crypto.randomUUID(), []);
  const projects = useMemo(
    () => models.filter((m) => m.name === 'all_projects').flatMap((m) => records[m.id] ?? []),
    [models, records],
  );
  // A link that names the client (Brokers' «إضافة العميل»: ?name=&phone=) fills those boxes, only when the form has
  // no draft of its own: a draft the person typed always wins (L4.4).
  const [searchParams] = useSearchParams();
  const linked = useMemo<ManualClientDraft>(() => ({
    ...EMPTY,
    name: (searchParams.get('name') ?? '').trim().slice(0, 200),
    phone: (searchParams.get('phone') ?? '').trim().slice(0, 40),
  }), [searchParams]);
  const [draft, setDraft, clearDraft] = useDraft<ManualClientDraft>('sales-manual-client', linked);
  // An earlier draft won over the link when the form opened: say so once, and offer the request's details.
  const [draftWon, setDraftWon] = useState(() => Boolean(linked.name || linked.phone)
    && (draft.name !== linked.name || draft.phone !== linked.phone));
  const form = useStandardForm();
  // L4.1: on a phone these boxes open on «إضافة تفاصيل», or at once when the draft already holds one of them.
  const [detailsOpen, setDetailsOpen] = useState(() => Boolean(draft.budget || draft.bedrooms || draft.note));
  const [saving, setSaving] = useState(false);
  // After a save: where to go once «تم الحفظ» has shown, and the values to keep on screen meanwhile.
  const [saved, setSaved] = useState<{ to: string; values: ManualClientDraft } | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [whenError, setWhenError] = useState<string>();
  // «كيف عرفت عنا؟» is required when the company says so in Sales settings (clients.source_rule).
  const sourceRule = useSourceRule();
  const [heardError, setHeardError] = useState(false);
  const values = saved?.values ?? draft;
  const currentUserId = useAppStore((s) => s.currentUserId);
  const owner = useOwnerPreview(values.project, values.action);
  // A manager chooses the owner, the system's choice filled in (owner, 13 Dec 2026). Nobody else may: the server refuses.
  const ownerChoices = useOwnerChoices();
  const [chosenOwner, setChosenOwner] = useState('');
  // The number has a client already (a colleague's, one with no owner, a retired one or this person's own): one client
  // per number, so none is created here.
  const numberAnswer = useNumberAnswer(values.phone, !saved);
  const taken = registered(numberAnswer);
  const atColleague = blocking(taken);
  const ownClientId = useMemo(
    () => (taken?.state === 'yours' && model ? resolveClientLink(fullPhone(values.phone) ?? '', records[model.id] ?? [], phoneFieldSlugs(model)) : null),
    [taken, model, records, values.phone],
  );
  const [visitOpen, setVisitOpen] = useState(false);
  const update = <K extends keyof ManualClientDraft>(key: K, value: ManualClientDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  /** True when the client was saved (or queued); false when the form or the save stopped it. */
  const save = async (): Promise<boolean> => {
    if (saving || saved || taken) return false;
    // A restored draft can hold a call time that has passed since: it counts as missing (P2.6).
    const scheduled = draft.action === 'scheduled_call';
    const whenPast = scheduled && Boolean(draft.when) && callTimeHasPassed(draft.when);
    const whenMissing = scheduled && (!draft.when || whenPast);
    setWhenError(!whenMissing ? undefined : whenPast ? t.whenPast : t.whenError);
    // G8: every box shows its error at once and the first is focused.
    const heardMissing = heardAboutMissing(sourceRule, heardAboutField, draft.heardAbout);
    setHeardError(heardMissing);
    if (!form.check() || whenMissing || heardMissing || !model) return false;
    setSaving(true);
    try {
      const at = new Date().toISOString();
      const typed = draft;
      const result = await saveRecord({ id, model_id: model.id, created_at: at, updated_at: at, data: {
        client_name: typed.name.trim(),
        phone_number: normalizePhone(typed.phone) ?? typed.phone,
        creation_source: 'manual',
        ...(chosenOwner ? { client_owner: chosenOwner } : {}),
        main_project_id: typed.project || null,
        // Only what was filled is saved, in the shape the follow-up page gives these preferences.
        ...(budgetField && typed.budget ? { budget: bookingSinglePreference('budget', typed.budget) } : {}),
        ...(bedroomsField && typed.bedrooms ? { preferred_bedrooms: bookingSinglePreference('preferred_bedrooms', typed.bedrooms) } : {}),
        ...(noteField && typed.note?.trim() ? { preference_notes: typed.note.trim() } : {}),
        // What the client said, apart from how they were added (creation_source).
        ...(heardAboutField && typed.heardAbout ? { [HEARD_ABOUT_FIELD]: typed.heardAbout } : {}),
        initial_action: typed.action,
        // Only a scheduled call has its own time; any other first action is due now.
        initial_action_at: typed.action === 'scheduled_call' && typed.when ? new Date(typed.when + '+03:00').toISOString() : null,
      } }, { expectedVersion: null });
      if (result.status === 'conflict') {
        setFailure((current) => ({ message: saveConflictText(result, isAr), attempt: (current?.attempt ?? 0) + 1 }));
        return false;
      }
      setFailure(null);
      void saveNamedCampaign(id, typed.heardAbout, typed.campaign);
      // A queued save is not visible anywhere yet, so it is said (P5.5); a saved one shows on the button (P5.1).
      if (result.status === 'queued') addToast(t.queued, 'success');
      const visible = (useAppStore.getState().records[model.id] ?? []).some((r) => r.id === id);
      setSaved({ to: visible ? `/model/clients/${id}` : '/sales-workspace/work-queue', values: typed });
      clearDraft();
      return true;
    } finally {
      setSaving(false);
    }
  };

  const status: ScreenStatus = !initialized ? 'loading'
    : !model ? 'failed'
      : !canCreate ? 'no-access'
        : 'ready';
  // DHI-BW-2: while a name or phone is typed and not saved, leaving by any in-app link (the side menu, the bar's back
  // or breadcrumb, the page's own breadcrumb) asks first, as the record form does (DF-BW-3).
  // A name or phone filled in from the address (?name=, ?phone=) and left as it came is not typing (DHIF optional).
  const typedSomething = (Boolean(draft.name.trim()) && draft.name !== linked.name)
    || (typedDigits(draft.phone) > 0 && draft.phone !== linked.phone)
    || Boolean(draft.budget || draft.bedrooms || draft.note?.trim() || draft.heardAbout);
  const dirty = typedSomething && !saved && status === 'ready';
  const [pendingExit, setPendingExit] = useState<{ run: () => void } | null>(null);
  // Set once a «إنشاء العميل والخروج» left the page, so the saved button's own move to the client does not follow.
  const exited = useRef(false);
  const tryExit = (go: () => void) => {
    if (dirty) setPendingExit({ run: go });
    else go();
  };
  const saveAndExit = async () => {
    const exit = pendingExit;
    // A refused or incomplete save closes the question, so its reason on the page can be read and fixed.
    setPendingExit(null);
    if (!await save()) return;
    exited.current = true;
    exit?.run();
  };
  const discardAndExit = () => {
    const exit = pendingExit;
    setPendingExit(null);
    clearDraft();
    exit?.run();
  };
  const goBack = () => tryExit(() => navigate(backTarget));

  const projectChoices = [
    { value: UNRESOLVED, label: t.unresolved },
    ...projects.map((r) => ({ value: r.id, label: String(r.data.project_name ?? r.id) })),
  ];
  const projectValue = values.project || UNRESOLVED;
  const chooseProject = (value: string) => update('project', value === UNRESOLVED ? '' : value);

  const ownerOptions = ownerChoices.map((choice) => ({ value: choice.user_id, label: (isAr ? choice.name_ar : choice.name_en) || choice.name_en }));

  const saveButton = (
    <Button
      fullWidth={narrow}
      busy={saving}
      disabledReason={taken ? COLLEAGUE_TEXT[language].registered : undefined}
      result={saved ? 'saved' : undefined}
      onResultEnd={() => { if (saved && !exited.current) navigate(saved.to); }}
      onClick={() => { void save(); }}
    >
      {t.save}
    </Button>
  );

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4" dir={standardDirection(language)}>
      {/* The bar's back and breadcrumb leave through the same question (they are not plain links to the guard). */}
      <ShellPageRegistration page={{ path: pathname, back: { href: backTarget, go: goBack }, leave: tryExit }} />
      <UnsavedLinkGuard active={dirty} ask={tryExit} />
      <Overlay
        open={pendingExit !== null}
        onClose={() => setPendingExit(null)}
        title={t.unsavedTitle}
        primary={{ label: t.saveAndExit, busy: saving, onClick: saveAndExit }}
        secondary={{ label: t.discardAndExit, onClick: discardAndExit }}
      >
        <p className="standard-field__hint">{t.unsavedMessage}</p>
      </Overlay>
      {/* One back and one breadcrumb: the app's top bar carries them on /model/clients/new (Sales · Clients · New client
          on a computer, back named for where it goes on a phone), so the form draws neither (DB-UI-3). Shown alone (a
          design preview), it keeps its own breadcrumb. This form is never embedded. */}
      <PageTop
        title={t.title}
        phone={narrow}
        breadcrumb={shellNavigation ? undefined : [{ label: t.clients, href: backTarget, onClick: goBack }, { label: t.title }]}
      />
      <ScreenState
        status={status}
        loading={{ variant: 'form', label: t.loading }}
        failed={{ message: t.failed, onRetry: () => { window.location.reload(); } }}
        noAccess={{ message: t.noAccess }}
      >
        <div className="flex flex-col gap-4">
          {failure && (
            <FailureBanner
              message={failure.message}
              attempt={failure.attempt}
              onRetry={async () => { if (!await save()) throw new Error(failure.message); }}
              onClose={() => setFailure(null)}
            />
          )}
          {draftWon && !saved && (
            <div className="standard-field flex flex-wrap items-center gap-3 rounded-xl border border-brand-sand bg-white p-3" role="status">
              <p className="flex-1 text-base font-medium text-brand-shade">{t.linkedDraft}</p>
              <Button tone="secondary" onClick={() => { setDraft((current) => ({ ...current, name: linked.name || current.name, phone: linked.phone || current.phone })); setDraftWon(false); }}>
                {t.useLinked}
              </Button>
            </div>
          )}
          <StandardForm form={form} className="flex flex-col gap-6" onSubmit={() => { void save(); }}>
            <FormRow>
              <TextField
                label={t.name}
                value={values.name}
                onChange={(value) => update('name', value)}
                validate={(value) => (value.trim() ? undefined : t.nameError)}
                autoComplete="name"
                disabled={Boolean(saved)}
                required
              />
              <PhoneField
                label={t.phone}
                value={values.phone}
                onChange={(value) => update('phone', value)}
                validate={(value) => (typedDigits(value) >= 8 ? undefined : t.phoneError)}
                disabled={Boolean(saved)}
                required
              />
            </FormRow>
            {!taken && numberAnswer?.linked && <LinkedNumberNote people={numberAnswer.linked_to ?? []} />}
            {taken && (
              <ColleagueClientNote
                client={taken}
                action={taken.state === 'yours' ? ownClientId && (
                  <Button tone="secondary" onClick={() => tryExit(() => navigate(`/model/clients/${ownClientId}`))}>{COLLEAGUE_TEXT[language].open}</Button>
                ) : taken.state !== 'retired' && (
                  <Button tone="secondary" onClick={() => setVisitOpen(true)}>
                    {taken.state === 'colleague' ? COLLEAGUE_TEXT[language].notifyOwner : COLLEAGUE_TEXT[language].notifyManager}
                  </Button>
                )}
              />
            )}
            {projectChoices.length > MAX_BUTTONS ? (
              <SearchPicker
                label={t.project}
                options={projectChoices}
                value={projectValue}
                onChange={chooseProject}
                recentKey="sales-manual-client-project"
                searchPlaceholder={t.projectSearch}
                disabled={Boolean(saved)}
              />
            ) : (
              <div className="standard-field flex flex-col gap-2">
                <span className="text-base font-bold text-brand-shade">{t.project}</span>
                <ChoiceButtons label={t.project} options={projectChoices.map((c) => ({ ...c, disabled: Boolean(saved) }))} value={projectValue} onChange={chooseProject} />
              </div>
            )}
            <HeardAboutQuestion clientsModel={model} value={values.heardAbout ?? ''} onChange={(value) => { update('heardAbout', value); setHeardError(false); }} disabled={Boolean(saved)}
              rule={sourceRule} showError={heardError} campaign={values.campaign ?? ''} onCampaign={(value) => update('campaign', value)} projectId={values.project || null} />
            {(budgetField || bedroomsField || noteField) && (narrow && !detailsOpen ? (
              <div>
                <Button tone="secondary" icon={<icons.plus />} aria-expanded={false} onClick={() => setDetailsOpen(true)}>{t.addDetails}</Button>
              </div>
            ) : (
              <div role="group" aria-label={t.request} className="flex flex-col gap-3" data-client-request="">
                <FormRow>
                  {budgetField && (
                    <MoneyField label={t.budget} value={values.budget ?? null} onChange={(value) => update('budget', value)} disabled={Boolean(saved)} optional />
                  )}
                  {bedroomsField && (
                    <TextField
                      label={t.bedrooms}
                      value={values.bedrooms ?? ''}
                      onChange={(value) => update('bedrooms', latinDigits(value).replace(/\D/g, '').slice(0, 2))}
                      validate={(value) => (!value || (Number(value) >= bedroomsMin && Number(value) <= bedroomsMax) ? undefined : t.bedroomsError(bedroomsMin, bedroomsMax))}
                      inputMode="numeric"
                      disabled={Boolean(saved)}
                      optional
                    />
                  )}
                </FormRow>
                {noteField && (
                  <TextField label={t.note} value={values.note ?? ''} onChange={(value) => update('note', value)} maxLength={NOTE_LENGTH} dir="auto" disabled={Boolean(saved)} optional />
                )}
              </div>
            ))}
            {/* UI-SI-13: in the standard field's font (Tajawal), not the English page's Arial, with the standard hint. */}
            <div className="standard-field flex flex-col gap-2">
              <span className="text-base font-bold text-brand-shade">{t.action}</span>
              <ChoiceButtons
                label={t.action}
                options={ACTIONS.map((value) => ({ value, label: t.actions[value], disabled: Boolean(saved) }))}
                value={values.action}
                onChange={(value) => {
                  // Leaving «اتصال في موعد محدد» drops its time, so a hidden time is never saved or kept in the draft.
                  setDraft((current) => ({ ...current, action: value, when: value === 'scheduled_call' ? current.when : '' }));
                  if (value !== 'scheduled_call') setWhenError(undefined);
                }}
              />
              <p className="standard-field__hint">{t.help}</p>
            </div>
            {ownerOptions.length > 0 && !taken && (
              <div className="flex flex-col gap-2" data-owner-choice="">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[200px] max-w-[460px] flex-1">
                    <SearchPicker
                      label={t.owner}
                      options={ownerOptions}
                      value={chosenOwner || owner?.user_id || ''}
                      // The system may choose someone who is not in the list any more: their name still shows.
                      valueLabel={!chosenOwner && owner?.user_id ? (isAr ? owner.name_ar : owner.name_en) ?? undefined : undefined}
                      onChange={setChosenOwner}
                      noRecent
                      placeholder={t.ownerLater}
                      searchPlaceholder={t.ownerSearch}
                      disabled={Boolean(saved)}
                    />
                  </div>
                  {chosenOwner && !saved && <Button tone="secondary" onClick={() => setChosenOwner('')}>{t.keepRouting}</Button>}
                </div>
                <p className="standard-field__hint" role="status">
                  {chosenOwner ? t.ownerChosen : owner?.rule === 'creator' ? t.ownerCreator : t.ownerRouted}
                </p>
              </div>
            )}
            {owner && !taken && (ownerOptions.length === 0 || (!chosenOwner && owner.rule !== 'creator' && owner.first_call_user_id)) && (
              <div className="standard-field flex flex-col gap-2" role="status" aria-live="polite">
                {ownerOptions.length === 0 && (
                  <p className="text-base text-brand-shade">
                    <b>{t.ownerIs}</b>{' '}
                    {owner.is_me ? t.ownerMe : owner.user_id ? (isAr ? owner.name_ar : owner.name_en) ?? t.ownerLater : t.ownerLater}
                  </p>
                )}
                {owner.rule !== 'creator' && !chosenOwner && owner.first_call_user_id && (
                  <p className="text-base text-brand-shade">
                    <b>{t.firstCall}</b>{' '}
                    {owner.first_call_is_me ? t.ownerMe : (isAr ? owner.first_call_name_ar : owner.first_call_name_en) ?? t.ownerLater}
                  </p>
                )}
                {ownerOptions.length === 0 && <p className="standard-field__hint">{owner.rule === 'creator' ? t.ownerCreator : t.ownerRouted}</p>}
              </div>
            )}
            {values.action === 'scheduled_call' && (
              <div className="flex flex-col gap-1">
                <DateTimePicker
                  label={t.when}
                  value={values.when}
                  onChange={(value) => { update('when', value); if (value) setWhenError(undefined); }}
                  from="08:00"
                  to="23:00"
                  confirmLabel={t.whenConfirm}
                  disabled={Boolean(saved)}
                />
                {whenError && <p className="standard-field__error" role="alert">{whenError}</p>}
              </div>
            )}
            {!narrow && <div>{saveButton}</div>}
          </StandardForm>
        </div>
      </ScreenState>
      {visitOpen && atColleague && (
        <QuickVisitModal
          colleague={{ client: atColleague, phone: fullPhone(values.phone) ?? values.phone, project: values.project || undefined }}
          clientId={null}
          clientName={null}
          phone={null}
          salesRep={currentUserId}
          followupId={null}
          onClose={() => setVisitOpen(false)}
          // The client was registered all along: nothing is left to create here.
          onSaved={() => { exited.current = true; clearDraft(); navigate(backTarget); }}
        />
      )}
      {narrow && status === 'ready' && (
        <>
          {/* Keeps the last box clear of the fixed save bar (L4.3, P1.7). */}
          <div aria-hidden="true" className="h-[72px]" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{saveButton}</div>
          </div>
        </>
      )}
    </div>
  );
}
