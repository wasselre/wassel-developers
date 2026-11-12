import { useMemo, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow, type DataStatus } from '@/components/ui/standard/DataList';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ChoiceCards, FormRow, MoneyField, PhoneField, phoneIsComplete, StandardForm, Switch, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { StageBar } from '@/components/ui/standard/StageBar';
import { Tabs } from '@/components/ui/standard/Tabs';
import { money, moneyShort, phone } from '@/components/ui/standard/format';
import { useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { useDraft } from '@/components/ui/standard/useDraft';
import { useListState } from '@/components/ui/standard/useListState';
import { numberToArabicWords } from '@/components/ui/standard/money';
import './designStandardBatch3.css';

const wait = (duration: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, duration); });

const copy = {
  ar: {
    forms: 'حقول النماذج', name: 'اسم العميل', nameHint: 'الاسم الذي يظهر في قائمة العملاء', nameError: 'أدخل الاسم كي نحفظ العميل', phone: 'رقم الجوال', phoneHint: 'يكتب الرقم بالصيغة', phoneError: 'أكمل رقم الجوال كي نتمكن من التواصل', budget: 'الميزانية', notes: 'ملاحظات المستشار', notesHint: 'ما الذي يهتم به العميل؟', purchase: 'طريقة الشراء', cash: 'كاش', cashNote: 'دفعة واحدة', bank: 'تمويل بنكي', bankNote: 'عن طريق البنك', installments: 'تقسيط', installmentsNote: 'دفعات مجدولة', reminder: 'تذكير بالموعد', reminderNote: 'إظهار التذكير قبل الموعد بساعة', confirm: 'راجعت البيانات', confirmNote: 'الاسم ورقم الجوال صحيحان', from: 'من', to: 'إلى',
    chips: 'الحالات والمراحل', late: 'لم يُرد', accepted: 'مقبول', waiting: 'بانتظار الرد', quiet: 'مؤرشف', quickLate: 'المتأخرون', currentStage: 'المرحلة الحالية', laterStage: 'ما بعد الحجز',
    controls: 'البحث وعوامل التصفية', all: 'كل العملاء', mine: 'عملائي اليوم', lateView: 'المتأخرون', advisor: 'المستشار', advisorChoice: 'اختر المستشار', abdullah: 'عبدالله', noura: 'نورة', emptyClients: 'سيظهر عملاؤك هنا عندما يُسند إليك أول عميل.', opening: 'فتحنا نموذج عميل جديد في هذا المثال.', search: 'ابحث في العملاء', searchPlaceholder: 'الاسم أو الرقم أو الجوال', hasVisit: 'لديه زيارة', booked: 'حجز',
    list: 'القائمة المتجاوبة', assign: 'إسناد للمستشار', assigned: 'حُدّث المستشار للصفوف المختارة.', open: 'فتح', opened: 'فُتحت بطاقة العميل في هذا المثال.',
    tabs: 'التبويبات', details: 'التفاصيل', activity: 'النشاط', files: 'الملفات', appointments: 'المواعيد', notesTab: 'الملاحظات', tabContent: 'محتوى قسم', tabLabel: 'أقسام العميل',
    numbers: 'الأرقام والمبالغ', fullMoney: 'المبلغ الكامل', shortMoney: 'المبلغ المختصر', formattedPhone: 'الجوال المنسق', words: 'المبلغ بالكلمات',
    clients: 'العملاء', addClient: 'إضافة عميل', totalClients: 'عميل', clientName: 'العميل', code: 'الرمز', visits: 'الزيارات', appointment: 'الموعد', status: 'الحالة', interested: 'مهتم', newStage: 'جديد', visitStage: 'زيارة', bookingStage: 'حجز', noAnswer: 'لم يُرد', lateReason: 'تأخر تأكيد الموعد', blockedReason: 'موعد المتابعة تجاوز وقته',
    formTitle: 'إضافة عميل', formIntro: 'البيانات اللازمة للخطوة التالية فقط، وتبقى مسودة على هذا الجهاز.', saveClient: 'حفظ العميل', saved: 'حُفظت بيانات العميل في هذا المثال.', reviewReason: 'أكد مراجعة البيانات قبل الحفظ',
  },
  en: {
    forms: 'Form fields', name: 'Client name', nameHint: 'The name shown in the client list', nameError: 'Enter a name so the client can be saved', phone: 'Phone number', phoneHint: 'Enter the number as', phoneError: 'Complete the phone number so we can make contact', budget: 'Budget', notes: 'Advisor notes', notesHint: 'What matters to this client?', purchase: 'Payment method', cash: 'Cash', cashNote: 'One payment', bank: 'Bank financing', bankNote: 'Through a bank', installments: 'Installments', installmentsNote: 'Scheduled payments', reminder: 'Appointment reminder', reminderNote: 'Show a reminder one hour before the visit', confirm: 'I reviewed the details', confirmNote: 'The name and phone number are correct', from: 'From', to: 'To',
    chips: 'Status and stages', late: 'No answer', accepted: 'Accepted', waiting: 'Awaiting reply', quiet: 'Archived', quickLate: 'Late', currentStage: 'Current stage', laterStage: 'Beyond booking',
    controls: 'Search and filters', all: 'All clients', mine: 'My clients today', lateView: 'Late', advisor: 'Advisor', advisorChoice: 'Choose the advisor', abdullah: 'Abdullah', noura: 'Noura', emptyClients: 'Your clients will appear here when the first one is assigned to you.', opening: 'A new client form opened in this example.', search: 'Search clients', searchPlaceholder: 'Name, code or phone', hasVisit: 'Has a visit', booked: 'Booked',
    list: 'Responsive list', assign: 'Assign advisor', assigned: 'The advisor was updated for the selected rows.', open: 'Open', opened: 'The client card was opened in this example.',
    tabs: 'Tabs', details: 'Details', activity: 'Activity', files: 'Files', appointments: 'Appointments', notesTab: 'Notes', tabContent: 'Section content', tabLabel: 'Client sections',
    numbers: 'Numbers and money', fullMoney: 'Full amount', shortMoney: 'Short amount', formattedPhone: 'Formatted phone', words: 'Amount in words',
    clients: 'Clients', addClient: 'Add client', totalClients: 'clients', clientName: 'Client', code: 'Code', visits: 'Visits', appointment: 'Appointment', status: 'Status', interested: 'Interested', newStage: 'New', visitStage: 'Visit', bookingStage: 'Booking', noAnswer: 'No answer', lateReason: 'Appointment confirmation is late', blockedReason: 'The follow-up time has passed',
    formTitle: 'Add client', formIntro: 'Only what the next step needs, kept as a draft on this device.', saveClient: 'Save client', saved: 'The client details were saved in this example.', reviewReason: 'Confirm that you reviewed the details before saving',
  },
} as const;

interface ClientRow extends DataRow {
  name: string;
  code: string;
  phone: string;
  budget: number;
  visits: number;
  date: string;
  status: DataStatus;
  stage: 'new' | 'interested' | 'appointment' | 'visit' | 'booking';
  mine: boolean;
  lateReason?: string;
  advisor: 'abdullah' | 'noura';
}

function makeClients(language: StandardLanguage): ClientRow[] {
  const t = copy[language];
  const stageLabels = { new: t.newStage, interested: t.interested, appointment: t.appointment, visit: t.visitStage, booking: t.bookingStage };
  const stages = Object.keys(stageLabels) as ClientRow['stage'][];
  return Array.from({ length: 56 }, (_, index) => {
    const stage = index === 0 ? 'appointment' : stages[index % stages.length]!;
    const lateReason = index === 0 ? t.lateReason : index === 1 ? t.blockedReason : undefined;
    return {
      id: `client-${index + 1}`,
      name: index === 0 ? 'سارة القحطاني' : index === 1 ? 'خالد العتيبي' : language === 'ar' ? `عميل ${index + 1}` : `Client ${index + 1}`,
      code: `C-${1000 + index}`,
      phone: `+9665${String(index).padStart(8, '0')}`,
      budget: index === 0 ? 1340000 : 850000 + (index % 8) * 70000,
      visits: index % 4,
      date: `2026-11-${String(16 + index % 10).padStart(2, '0')}`,
      status: { label: lateReason ? t.noAnswer : stageLabels[stage], tone: lateReason ? 'danger' : stage === 'booking' ? 'success' : stage === 'new' ? 'quiet' : 'sand', late: lateReason ? (index + 1) * 3_600_000 : undefined },
      stage,
      mine: index % 2 === 0,
      advisor: index % 3 === 0 ? 'noura' : 'abdullah',
      lateReason,
    };
  });
}

function clientColumns(language: StandardLanguage): DataColumn<ClientRow>[] {
  const t = copy[language];
  return [
    { key: 'name', label: t.clientName, kind: 'text', primary: true, phone: 'title' },
    { key: 'code', label: t.code, kind: 'text', phone: 'fact' },
    { key: 'budget', label: t.budget, kind: 'money', phone: 'number' },
    { key: 'visits', label: t.visits, kind: 'number', phone: 'fact' },
    { key: 'date', label: t.appointment, kind: 'date', phone: 'fact' },
    { key: 'status', label: t.status, kind: 'status', phone: 'chip' },
  ];
}

function useClients() {
  const language = useStandardLanguage();
  const rows = useMemo(() => makeClients(language), [language]);
  const columns = useMemo(() => clientColumns(language), [language]);
  return { language, t: copy[language], rows, columns };
}

/**
 * The list's view, search, filters and the advisor from the "more filters" sheet all live in the URL (useListState),
 * so back to the list brings the advisor back too (BW-13).
 */
function useClientList(rows: ClientRow[], urlKey: string) {
  const list = useListState(urlKey, { view: 'all', extras: ['advisor'] });
  const advisor = list.extras.advisor ?? '';
  const setAdvisor = (value: string) => list.setExtra('advisor', value);
  const filtered = useMemo(() => {
    const query = list.search.trim().toLocaleLowerCase();
    return rows.filter((row) => {
      if (list.view === 'mine' && !row.mine) return false;
      if (list.view === 'late' && !row.lateReason) return false;
      if (list.filters.includes('visit') && row.stage !== 'visit' && row.stage !== 'appointment') return false;
      if (list.filters.includes('booked') && row.stage !== 'booking') return false;
      if (advisor && row.advisor !== advisor) return false;
      if (query && !`${row.name} ${row.code} ${row.phone}`.toLocaleLowerCase().includes(query)) return false;
      return true;
    });
  }, [advisor, list.filters, list.search, list.view, rows]);
  return {
    ...list,
    advisor,
    setAdvisor,
    filtered,
    isFiltered: list.filtered,
  };
}

function Controls({ rows, state }: {
  rows: ClientRow[];
  state: ReturnType<typeof useClientList>;
}) {
  const { t } = useClients();
  const advisorLabel = state.advisor === 'noura' ? t.noura : t.abdullah;
  return (
    <ListControls
      views={[
        { key: 'all', label: t.all, count: rows.length },
        { key: 'mine', label: t.mine, count: rows.filter((row) => row.mine).length },
        { key: 'late', label: t.lateView, count: rows.filter((row) => row.lateReason).length },
      ]}
      activeView={state.view}
      onViewChange={state.setView}
      search={state.search}
      onSearchChange={state.setSearch}
      searchLabel={t.search}
      searchPlaceholder={t.searchPlaceholder}
      quickFilters={[{ key: 'visit', label: t.hasVisit }, { key: 'booked', label: t.booked }]}
      activeFilters={state.filters}
      onActiveFiltersChange={state.setFilters}
      extraFilters={state.advisor ? [{ key: 'advisor', label: `${t.advisor}: ${advisorLabel}`, onRemove: () => state.setAdvisor('') }] : []}
      moreFilters={(
        <ChoiceButtons
          label={t.advisorChoice}
          options={[{ value: 'abdullah', label: t.abdullah }, { value: 'noura', label: t.noura }]}
          value={state.advisor}
          onChange={state.setAdvisor}
        />
      )}
      resultCount={state.filtered.length}
      onClearFilters={state.clear}
    />
  );
}

export function Batch3Sections() {
  const { language, t, rows, columns } = useClients();
  const [name, setName] = useState(language === 'ar' ? 'سارة القحطاني' : 'Sara Alqahtani');
  const [phoneValue, setPhoneValue] = useState('+966500001234');
  const [budget, setBudget] = useState<number | null>(1200000);
  const [budgetTo, setBudgetTo] = useState<number | null>(1500000);
  const [notes, setNotes] = useState(language === 'ar' ? 'تفضل الدور الثاني.' : 'Prefers the second floor.');
  const [purchase, setPurchase] = useState('bank');
  const [reminder, setReminder] = useState(true);
  const [confirmed, setConfirmed] = useState(true);
  const [filterOn, setFilterOn] = useState(true);
  const [tab, setTab] = useState('details');
  const [message, setMessage] = useState('');
  const sampleRows = useMemo(() => rows.slice(0, 6), [rows]);
  const listState = useClientList(sampleRows, 'preview-list');
  const phoneHint = <>{t.phoneHint} <bdi dir="ltr">050 000 1234</bdi></>;
  const purchaseOptions = [
    { value: 'cash', label: t.cash, description: t.cashNote },
    { value: 'bank', label: t.bank, description: t.bankNote },
    { value: 'installments', label: t.installments, description: t.installmentsNote },
  ];
  const tabItems = [t.details, t.activity, t.files, t.appointments, t.notesTab].map((label, index) => ({
    key: ['details', 'activity', 'files', 'appointments', 'notes'][index]!,
    label,
    count: index + 1,
    content: <p>{t.tabContent}: {label}</p>,
  }));
  return (
    <>
      <section className="design-preview__card design-preview__wide" aria-labelledby="standard-forms">
        <h2 id="standard-forms">{t.forms}</h2>
        <div className="design-standard-form-grid">
          <FormRow>
            <TextField label={t.name} value={name} onChange={setName} hint={t.nameHint} validate={(value) => value.trim() ? undefined : t.nameError} />
            <PhoneField label={t.phone} value={phoneValue} onChange={setPhoneValue} hint={phoneHint} validate={(value) => phoneIsComplete(value) ? undefined : t.phoneError} />
          </FormRow>
          <FormRow keepTogether>
            <MoneyField label={`${t.budget} · ${t.from}`} value={budget} onChange={setBudget} />
            <MoneyField label={`${t.budget} · ${t.to}`} value={budgetTo} onChange={setBudgetTo} />
          </FormRow>
          <TextField label={t.notes} value={notes} onChange={setNotes} hint={t.notesHint} textarea rows={3} />
          <ChoiceCards label={t.purchase} options={purchaseOptions} value={purchase} onChange={setPurchase} />
          <div className="design-standard-inline-settings">
            <Switch label={t.reminder} description={t.reminderNote} checked={reminder} onChange={setReminder} />
            <Tick label={t.confirm} description={t.confirmNote} checked={confirmed} onChange={setConfirmed} />
          </div>
        </div>
      </section>
      <section className="design-preview__card design-preview__wide" aria-labelledby="standard-chips">
        <h2 id="standard-chips">{t.chips}</h2>
        <div className="design-standard-chip-row">
          <StatusChip tone="danger" late={2 * 3_600_000}>{t.late}</StatusChip>
          <StatusChip tone="success">{t.accepted}</StatusChip>
          <StatusChip tone="sand">{t.waiting}</StatusChip>
          <StatusChip tone="quiet">{t.quiet}</StatusChip>
          <FilterChip pressed={filterOn} onChange={setFilterOn}>{t.quickLate}</FilterChip>
        </div>
        <h3>{t.currentStage}</h3><StageBar stage="appointment" />
        <h3>{t.laterStage}</h3><div className="design-standard-chip-row"><StageBar stage="financing" /><StageBar stage="transfer" /><StageBar stage="closed" /></div>
      </section>
      <section className="design-preview__card design-preview__wide" aria-labelledby="standard-controls">
        <h2 id="standard-controls">{t.controls}</h2>
        <Controls rows={sampleRows} state={listState} />
      </section>
      <section className="design-preview__card design-preview__wide" aria-labelledby="standard-list">
        <h2 id="standard-list">{t.list}</h2>
        <DataList
          rows={listState.filtered}
          columns={columns}
          filtered={listState.isFiltered}
          resetKey={listState.resetKey}
          empty={{ text: t.emptyClients }}
          lateReason={(row) => row.lateReason}
          onOpen={() => setMessage(t.opened)}
          selectionActions={[{ key: 'assign', label: t.assign, onClick: () => setMessage(t.assigned) }]}
        />
        {message && <p className="design-preview__meta" role="status">{message}</p>}
      </section>
      <section className="design-preview__card design-preview__wide" aria-labelledby="standard-tabs">
        <h2 id="standard-tabs">{t.tabs}</h2>
        <Tabs label={t.tabLabel} items={tabItems} selectedKey={tab} onChange={setTab} urlKey="preview-section" />
      </section>
      <section className="design-preview__card design-preview__wide" aria-labelledby="standard-numbers">
        <h2 id="standard-numbers">{t.numbers}</h2>
        <dl className="design-standard-numbers">
          <div><dt>{t.fullMoney}</dt><dd><Num>{money(1340000, language)}</Num></dd></div>
          <div><dt>{t.shortMoney}</dt><dd><Num>{moneyShort(1340000, language)}</Num></dd></div>
          <div><dt>{t.formattedPhone}</dt><dd><Num>{phone('+966500001234')}</Num></dd></div>
          <div><dt>{t.words}</dt><dd>{language === 'ar' ? numberToArabicWords(1340000) : 'one million three hundred forty thousand Saudi riyals'}</dd></div>
        </dl>
      </section>
    </>
  );
}

export function ListPagePreview({ phone: phoneLayout }: { phone: boolean }) {
  const { language, t, rows, columns } = useClients();
  const state = useClientList(rows, 'clients');
  const [message, setMessage] = useState('');
  return (
    <main className={`design-preview design-preview--${phoneLayout ? 'phone' : 'computer'} design-standard-page design-standard-list-page`} dir={language === 'en' ? 'ltr' : 'rtl'} lang={language}>
      <header className="design-standard-page__header">
        <div><p className="design-preview__kicker">{t.list}</p><h1>{t.clients} <Num className="design-standard-page__count">{rows.length}</Num></h1></div>
        <div className="design-standard-page__action">
          <Button fullWidth icon={<Plus />} onClick={() => setMessage(t.opening)}>{t.addClient}</Button>
        </div>
      </header>
      <Controls rows={rows} state={state} />
      <section className="design-standard-page__list" aria-label={t.clients}>
        <DataList
          rows={state.filtered}
          columns={columns}
          total={state.filtered.length}
          filtered={state.isFiltered}
          resetKey={state.resetKey}
          empty={{ text: t.emptyClients, action: { label: t.addClient, onClick: () => setMessage(t.opening) } }}
          lateReason={(row) => row.lateReason}
          onOpen={() => setMessage(t.opened)}
          selectionActions={[{ key: 'assign', label: t.assign, onClick: () => setMessage(t.assigned) }]}
        />
      </section>
      {message && <p className="design-standard-page__message" role="status">{message}</p>}
    </main>
  );
}

interface ClientDraft {
  name: string;
  phone: string;
  budget: number | null;
  notes: string;
  purchase: string;
  reminder: boolean;
  confirmed: boolean;
}

const initialDraft: ClientDraft = { name: '', phone: '', budget: null, notes: '', purchase: 'bank', reminder: true, confirmed: true };

export function FormPagePreview({ phone: phoneLayout }: { phone: boolean }) {
  const language = useStandardLanguage();
  const t = copy[language];
  const [draft, setDraft, clearDraft] = useDraft<ClientDraft>('design-preview-client-form', initialDraft);
  const [message, setMessage] = useState('');
  const form = useStandardForm();
  const phoneHint = <>{t.phoneHint} <bdi dir="ltr">050 000 1234</bdi></>;
  // G8: the save checks every box first; an invalid form shows its errors, focuses the first one and reports nothing.
  const save = () => {
    setMessage('');
    if (!form.check()) return undefined;
    return (async () => {
      await wait(200);
      clearDraft();
      setMessage(t.saved);
    })();
  };
  const update = <K extends keyof ClientDraft>(key: K, value: ClientDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  return (
    <main className={`design-preview design-preview--${phoneLayout ? 'phone' : 'computer'} design-standard-page design-standard-form-page`} dir={language === 'en' ? 'ltr' : 'rtl'} lang={language}>
      <header className="design-standard-page__header">
        <div><p className="design-preview__kicker">{t.forms}</p><h1>{t.formTitle}</h1><p>{t.formIntro}</p></div>
        <div className="design-standard-page__action">
          <Button
            fullWidth
            savable
            icon={<Save />}
            disabledReason={!draft.confirmed ? t.reviewReason : undefined}
            onClick={save}
          >
            {t.saveClient}
          </Button>
        </div>
      </header>
      <StandardForm form={form} className="design-standard-full-form" onSubmit={() => { void save(); }}>
        <FormRow>
          <TextField id="standard-form-name" label={t.name} value={draft.name} onChange={(value) => update('name', value)} hint={t.nameHint} validate={(value) => value.trim() ? undefined : t.nameError} required />
          <PhoneField label={t.phone} value={draft.phone} onChange={(value) => update('phone', value)} hint={phoneHint} validate={(value) => phoneIsComplete(value) ? undefined : t.phoneError} required />
        </FormRow>
        <MoneyField label={t.budget} value={draft.budget} onChange={(value) => update('budget', value)} />
        <ChoiceCards
          label={t.purchase}
          value={draft.purchase}
          onChange={(value) => update('purchase', value)}
          options={[{ value: 'cash', label: t.cash, description: t.cashNote }, { value: 'bank', label: t.bank, description: t.bankNote }, { value: 'installments', label: t.installments, description: t.installmentsNote }]}
        />
        <TextField label={t.notes} value={draft.notes} onChange={(value) => update('notes', value)} hint={t.notesHint} textarea rows={3} />
        <div className="design-standard-inline-settings">
          <Switch label={t.reminder} description={t.reminderNote} checked={draft.reminder} onChange={(value) => update('reminder', value)} />
          <Tick label={t.confirm} description={t.confirmNote} checked={draft.confirmed} onChange={(value) => update('confirmed', value)} />
        </div>
      </StandardForm>
      {message && <p className="design-standard-page__message" role="status">{message}</p>}
    </main>
  );
}
