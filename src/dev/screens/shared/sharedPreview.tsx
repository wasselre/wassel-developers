import React from 'react';
import { createRoot } from 'react-dom/client';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { MoneyField, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ListControls } from '@/components/ui/standard/ListControls';
import { StandardFrame } from '@/components/ui/standard/StandardFrame';
import { standardDirection } from '@/components/ui/standard/language';
import { atTheTop } from '@/lib/atTheTop';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import '@/pages/Sales/sales.css';
import '@/dev/designStandardScreensPreview.css';

if (!import.meta.env.DEV) throw new Error('Design standard shared preview is development-only.');

/*
 * The standard pieces several screens share, inside a Sales/Finance workspace wrapper (.app-sales), for
 * scripts/product/rendered/shared.mjs. No store data and no network.
 *   ?view=fields            standard fields, list search and a legacy Sales input and select inside .app-sales
 *   ?view=frame             a StandardFrame form whose main button (on a phone, the fixed bottom bar) is disabled
 *   ?view=bar               a screen that draws its own fixed phone bar and 72 px spacer, as ManualClientPage does
 *   ?reason=none            the same main button without a disabled reason
 *   ?view=wide              Overlay size="wide": a reference view (project units) opened inside a task
 *   ?view=long              a full-screen window taller than a phone, with two steps; ?own=1: one that scrolls its own list
 *   ?view=stack             an old Modal opened from inside an Overlay, with suspend while it is open
 *   ?view=danger            an Overlay whose main action is danger, with a reason box that takes focus
 *   ?view=dates             DatePicker in past mode (past, and max = today) and DateTimePicker defaultTime="19:00"
 *   ?view=find              a find-a-record pop-up whose only control is a SearchPicker with autoOpen
 *   ?view=list              a DataList whose rows open nothing (plain rows, row actions only) beside one that opens
 *   ?lang=en                English
 */
const params = new URLSearchParams(window.location.search);
const view = (['fields', 'frame', 'bar', 'wide', 'long', 'stack', 'danger', 'dates', 'find', 'list'] as const).find((value) => value === params.get('view')) ?? 'fields';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const withReason = params.get('reason') !== 'none';
const isAr = language === 'ar';

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
useAppStore.setState({ language } as never);

const reason = isAr
  ? 'أكمل المبلغ وتاريخ الاستحقاق والجهة المستفيدة قبل الحفظ'
  : 'Fill in the amount, the due date and the payee before saving';

function FormFields() {
  const form = useStandardForm();
  const [values, setValues] = React.useState({ name: '', notes: '', payee: '', reference: '', due: '' });
  const [amount, setAmount] = React.useState<number | null>(null);
  const set = (key: keyof typeof values) => (value: string) => setValues((current) => ({ ...current, [key]: value }));
  return (
    <StandardForm form={form} onSubmit={() => undefined}>
      <TextField label={isAr ? 'اسم العميل' : 'Client name'} value={values.name} onChange={set('name')} />
      <MoneyField label={isAr ? 'المبلغ' : 'Amount'} value={amount} onChange={setAmount} />
      <TextField label={isAr ? 'الجهة المستفيدة' : 'Payee'} value={values.payee} onChange={set('payee')} />
      <TextField label={isAr ? 'المرجع' : 'Reference'} value={values.reference} onChange={set('reference')} />
      <TextField label={isAr ? 'تاريخ الاستحقاق' : 'Due date'} value={values.due} onChange={set('due')} />
      <TextField label={isAr ? 'ملاحظات' : 'Notes'} value={values.notes} onChange={set('notes')} textarea />
      <p data-last-content>{isAr ? 'آخر سطر في النموذج' : 'The last line of the form'}</p>
    </StandardForm>
  );
}

function saveButton(fullWidth: boolean) {
  return (
    <Button fullWidth={fullWidth} disabledReason={withReason ? reason : undefined} data-shared-save>
      {isAr ? 'حفظ القيد' : 'Save the entry'}
    </Button>
  );
}

function Fields() {
  const [search, setSearch] = React.useState('');
  const [legacy, setLegacy] = React.useState('');
  return (
    <div className="app-sales" data-view="fields">
      <FormFields />
      <ListControls
        views={[{ key: 'all', label: isAr ? 'الكل' : 'All', count: 0 }]}
        activeView="all"
        onViewChange={() => undefined}
        search={search}
        onSearchChange={setSearch}
        quickFilters={[]}
        activeFilters={[]}
        onActiveFiltersChange={() => undefined}
        resultCount={0}
        onClearFilters={() => setSearch('')}
      />
      <div className="app-toolbar">
        <input data-legacy-input aria-label={isAr ? 'بحث قديم' : 'Legacy search'} value={legacy} onChange={(event) => setLegacy(event.target.value)} />
        {/* design-allow no-browser-dropdown: the legacy Sales select whose unchanged 13 px look shared.mjs asserts */}
        <select data-legacy-select aria-label={isAr ? 'تصفية قديمة' : 'Legacy filter'}><option>{isAr ? 'الكل' : 'All'}</option></select>
      </div>
    </div>
  );
}

function Frame() {
  const narrow = window.matchMedia('(max-width: 767px)').matches;
  return (
    <div className="app-sales" data-view="frame">
      <StandardFrame
        menu={[
          { key: 'finance', label: isAr ? 'المالية' : 'Finance', href: '#finance' },
          { key: 'sales', label: isAr ? 'المبيعات' : 'Sales', href: '#sales' },
        ]}
        currentKey="finance"
        top={{ title: isAr ? 'تسجيل قيد' : 'Register an entry', action: saveButton(narrow) }}
      >
        <FormFields />
      </StandardFrame>
    </div>
  );
}

function OwnBar() {
  const narrow = window.matchMedia('(max-width: 767px)').matches;
  return (
    <div className="app-sales" data-view="bar">
      <h1>{isAr ? 'عميل جديد' : 'New client'}</h1>
      <FormFields />
      {!narrow && saveButton(false)}
      {narrow && (
        <>
          <div aria-hidden="true" className="h-[72px]" data-spacer />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{saveButton(true)}</div>
          </div>
        </>
      )}
    </div>
  );
}

const unitRows = Array.from({ length: 12 }, (_, index) => ({
  unit: `A-${101 + index}`,
  floor: 1 + Math.floor(index / 4),
  area: 120 + index * 7,
  price: 850000 + index * 25000,
  status: index % 3 === 0 ? (isAr ? 'محجوزة' : 'Reserved') : (isAr ? 'متاحة' : 'Available'),
}));

/** A live task (a visit form) that opens a project's units for reference without leaving it. */
function Wide() {
  const [open, setOpen] = React.useState(true);
  return (
    <section className="design-screens__destination" data-view="wide">
      <h1>{isAr ? 'تسجيل زيارة' : 'Record a visit'}</h1>
      <Button tone="secondary" onClick={() => setOpen(true)} data-open-wide>{isAr ? 'وحدات المشروع' : 'Project units'}</Button>
      <Overlay open={open} onClose={() => setOpen(false)} title={isAr ? 'وحدات مشروع أفق' : 'Ufuq project units'} size="wide"
        secondary={{ label: isAr ? 'رجوع إلى الزيارة' : 'Back to the visit', onClick: () => setOpen(false) }}>
        <div style={{ overflowX: 'auto' }}>
          <table data-units style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
            <thead><tr>{(isAr ? ['الوحدة', 'الدور', 'المساحة م²', 'السعر', 'الحالة'] : ['Unit', 'Floor', 'Area m²', 'Price', 'Status']).map((head) => <th key={head} style={{ textAlign: 'start', padding: 8 }}>{head}</th>)}</tr></thead>
            <tbody>{unitRows.map((row) => (
              <tr key={row.unit}><td style={{ padding: 8 }}><bdi>{row.unit}</bdi></td><td style={{ padding: 8 }}>{row.floor}</td><td style={{ padding: 8 }}>{row.area}</td><td style={{ padding: 8 }}>{row.price.toLocaleString('en')}</td><td style={{ padding: 8 }}>{row.status}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </Overlay>
    </section>
  );
}

/** A window whose content is taller than a phone: it scrolls to its last box, and its second step starts at the top. */
function Long() {
  const own = params.get('own') === '1';
  const [step, setStep] = React.useState(1);
  const [values, setValues] = React.useState<Record<number, string>>({});
  const rows = Array.from({ length: 14 }, (_, index) => index + 1);
  return (
    <section className="design-screens__destination" data-view="long">
      <h1>{isAr ? 'وسيط جديد' : 'New broker'}</h1>
      <Overlay open onClose={() => undefined} title={isAr ? 'وسيط جديد' : 'New broker'} phonePresentation="full-screen"
        primary={{ label: step === 1 ? (isAr ? 'التالي' : 'Next') : (isAr ? 'حفظ' : 'Save'), onClick: () => setStep(2) }}>
        {own
          ? <ul data-own-list style={{ flex: 1, minHeight: 0, margin: 0, padding: 0, overflowY: 'auto' }}>{rows.map((row) => <li key={row} style={{ padding: 16 }}>{isAr ? `صف ${row}` : `Row ${row}`}</li>)}</ul>
          : <div key={step} ref={atTheTop} data-step={step} className="flex flex-col gap-4">{rows.map((row) => <TextField key={row} label={isAr ? `الخانة ${row}` : `Box ${row}`} value={values[row] ?? ''} onChange={(value) => setValues((now) => ({ ...now, [row]: value }))} />)}</div>}
      </Overlay>
    </section>
  );
}

/** An Overlay that opens an old dialog (Modal, z-index 50) and steps aside while it is open. */
function Stack() {
  const [open, setOpen] = React.useState(true);
  const [oldOpen, setOldOpen] = React.useState(false);
  return (
    <section className="design-screens__destination" data-view="stack">
      <h1>{isAr ? 'تفاصيل المشروع' : 'Project details'}</h1>
      <Overlay open={open} onClose={() => setOpen(false)} title={isAr ? 'مشروع أفق' : 'Ufuq project'} suspend={oldOpen}>
        <p>{isAr ? 'المقارنة تفتح في نافذة قديمة فوق هذه النافذة.' : 'The comparison opens in an old dialog above this one.'}</p>
        <Button tone="secondary" onClick={() => setOldOpen(true)} data-open-old>{isAr ? 'مقارنة الوحدات' : 'Compare units'}</Button>
      </Overlay>
      <Modal open={oldOpen} onClose={() => setOldOpen(false)} title={isAr ? 'مقارنة 3 وحدات' : 'Compare 3 units'}>
        <p data-old-dialog>{isAr ? 'نافذة قديمة' : 'An old dialog'}</p>
      </Modal>
    </section>
  );
}

/** «إنهاء اليوم»: an irreversible step that needs a reason, so a danger main action in an Overlay. */
function Danger() {
  const [open, setOpen] = React.useState(true);
  const [reasonText, setReasonText] = React.useState('');
  const [done, setDone] = React.useState(false);
  const mark = (node: HTMLInputElement | HTMLTextAreaElement | null) => node?.setAttribute('data-overlay-initial-focus', '');
  return (
    <section className="design-screens__destination" data-view="danger">
      <h1>{isAr ? 'يوم الصيانة' : 'Maintenance day'}</h1>
      {done && <p data-ended>{isAr ? 'انتهى اليوم.' : 'The day was ended.'}</p>}
      <Overlay open={open} onClose={() => setOpen(false)} title={isAr ? 'إنهاء اليوم' : 'End the day'}
        primary={{
          label: isAr ? 'إنهاء اليوم' : 'End the day',
          tone: 'danger',
          disabledReason: reasonText.trim() ? undefined : (isAr ? 'اكتب سبب الإنهاء أولاً' : 'Write the reason first'),
          onClick: () => { setDone(true); setOpen(false); },
        }}
        secondary={{ label: isAr ? 'إلغاء' : 'Cancel', onClick: () => setOpen(false) }}>
        <p>{isAr ? 'لا يمكن التراجع عن إنهاء اليوم.' : 'Ending the day cannot be undone.'}</p>
        <TextField label={isAr ? 'سبب الإنهاء' : 'Reason'} value={reasonText} onChange={setReasonText} textarea inputRef={mark} />
      </Overlay>
    </section>
  );
}

function Dates() {
  const [paid, setPaid] = React.useState('');
  const [to, setTo] = React.useState('');
  const [visit, setVisit] = React.useState('');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
  return (
    <section className="design-screens__destination" data-view="dates">
      <h1>{isAr ? 'التواريخ' : 'Dates'}</h1>
      <div data-picker="paid"><DatePicker label={isAr ? 'تاريخ الدفع' : 'Paid on'} value={paid} onChange={setPaid} past /></div>
      <div data-picker="to"><DatePicker label={isAr ? 'إلى تاريخ' : 'To date'} value={to} onChange={setTo} max={today} /></div>
      <div data-picker="visit"><DateTimePicker label={isAr ? 'موعد الزيارة' : 'Visit time'} value={visit} onChange={setVisit} from="08:00" to="23:00" defaultTime="19:00" /></div>
      <p data-values>{[paid, to, visit].join('|')}</p>
    </section>
  );
}

const clients: SearchOption[] = Array.from({ length: 30 }, (_, index) => ({
  value: `client-${index}`,
  label: isAr ? `عميل تجريبي ${index + 1}` : `Sample client ${index + 1}`,
  description: isAr ? 'حي الملقا' : 'Al Malqa',
}));

/** A pop-up whose only job is to find one client: the list opens with focus in its search box. */
function Find() {
  const [open, setOpen] = React.useState(true);
  const [client, setClient] = React.useState('');
  return (
    <section className="design-screens__destination" data-view="find">
      <h1>{isAr ? 'ربط محادثة بعميل' : 'Link a chat to a client'}</h1>
      <p data-chosen>{client}</p>
      <Overlay open={open} onClose={() => setOpen(false)} title={isAr ? 'اختر العميل' : 'Choose the client'}>
        <SearchPicker label={isAr ? 'العميل' : 'Client'} options={clients} value={client} onChange={(value) => { setClient(value); setOpen(false); }} autoOpen noRecent />
      </Overlay>
    </section>
  );
}

const listColumns: DataColumn[] = [
  { key: 'name', label: isAr ? 'الدفعة' : 'Instalment', kind: 'text', primary: true, phone: 'title' },
  { key: 'amount', label: isAr ? 'المبلغ' : 'Amount', kind: 'money', phone: 'number' },
  { key: 'due', label: isAr ? 'الاستحقاق' : 'Due', kind: 'date', phone: 'fact' },
];
const listRows: DataRow[] = [1, 2, 3].map((index) => ({
  id: `due-${index}`,
  name: isAr ? `الدفعة ${index}` : `Instalment ${index}`,
  amount: 50000 * index,
  due: `2026-12-0${index}`,
}));

/** Collections: instalments open nothing (no page of their own) but carry a reminder; the clients list opens. */
function List() {
  const [reminded, setReminded] = React.useState<string[]>([]);
  const [opened, setOpened] = React.useState('');
  return (
    <section className="design-screens__destination" data-view="list">
      <h1>{isAr ? 'التحصيل' : 'Collections'}</h1>
      <div data-list="plain">
        <DataList rows={listRows} columns={listColumns}
          rowActions={(row) => [{ key: 'remind', label: isAr ? `تذكير ${row.name}` : `Remind ${row.name}`, text: isAr ? 'تذكير' : 'Remind', onClick: () => setReminded((current) => [...current, row.id]) }]} />
      </div>
      <p data-reminded>{reminded.join(',')}</p>
      <div data-list="opens">
        <DataList rows={listRows.slice(0, 2)} columns={listColumns} onOpen={(row) => setOpened(row.id)} />
      </div>
      <p data-opened>{opened}</p>
    </section>
  );
}

const views = { wide: Wide, long: Long, stack: Stack, danger: Danger, dates: Dates, find: Find, list: List } as const;

function Preview() {
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(language);
    document.documentElement.lang = language;
  }, []);
  return (
    <div className="design-screens" dir={standardDirection(language)} lang={language} data-ready="true">
      {view === 'frame' ? <Frame /> : (
        <main className="design-screens__main">
          {view === 'fields' ? <Fields /> : view === 'bar' ? <OwnBar /> : React.createElement(views[view])}
        </main>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
