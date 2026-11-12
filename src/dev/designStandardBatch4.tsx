import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { lateWords } from '@/components/ui/standard/dates';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { FileList } from '@/components/ui/standard/FileList';
import { FilesChecklist, type ChecklistItem } from '@/components/ui/standard/FilesChecklist';
import type { StandardFile } from '@/components/ui/standard/files';
import type { FrameLink } from '@/components/ui/standard/frameLinks';
import { icons } from '@/components/ui/standard/icons';
import { useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { RecordContactBar, type RecordContactBarProps } from '@/components/ui/standard/RecordContactBar';
import { StageBar } from '@/components/ui/standard/StageBar';
import { StandardFrame } from '@/components/ui/standard/StandardFrame';
import { LoadingShapes, ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { openKeepingPlace, useBackWithState, useKeptState } from '@/components/ui/standard/useBackWithState';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import './designStandardBatch4.css';

const copy = {
  ar: {
    files: 'الملفات', papers: 'أوراق الحجز', papersContext: 'سارة القحطاني · B-204', otherFiles: 'ملفات أخرى', filesNote: 'اضغط أي ملف لعرضه فوق الصفحة.', fileListLabel: 'ملفات سارة',
    id: 'صورة الهوية', idNote: 'قبلها عبدالله · 6 نوفمبر', salary: 'تعريف بالراتب', salaryNote: 'بانتظار المراجعة', bank: 'كشف حساب 3 أشهر', required: 'مطلوب لإكمال الحجز', form: 'نموذج الحجز موقّع', justUploaded: 'رُفع الآن · بانتظار المراجعة',
    quote: 'عرض سعر B-204.pdf', plan: 'مخطط B-204.svg', receipt: 'إيصال العربون.jpg', contract: 'عقد الحجز.docx',
    loadingTitle: 'أشكال التحميل', loadingNote: 'تظهر بعد 300 م.ث بترتيب المحتوى، ولا دوّامة فوق صفحة فارغة.', list: 'قائمة', cards: 'بطاقات', record: 'سجل', formShape: 'نموذج',
    home: 'الرئيسية', sales: 'المبيعات', marketing: 'التسويق', projects: 'المشاريع', legal: 'القانونية', mine: 'عملي', clients: 'العملاء', whatsapp: 'واتساب', appointments: 'مواعيد', more: 'المزيد',
    today: 'اليوم', todayDate: 'الاثنين 16 نوفمبر', search: 'بحث', alerts: 'التنبيهات', counters: 'ملخص اليوم',
    late: 'متأخر', dueToday: 'اليوم', visits: 'مواعيد', waiting: 'بانتظار الرد', lateList: 'متأخر الآن', todayList: 'مهام اليوم', all: 'الكل', showing: 'المعروض',
    reasons: ['ينتظر ردنا منذ الصباح على سؤاله عن المواقف.', 'الزيارة اليوم 4:30 م ولم تُؤكَّد بعد.', 'طلب وحدتين في الملقا بميزانية 1.3 مليون ريال.'],
    call: 'اتصل الآن', confirm: 'تأكيد الموعد', send: 'إرسال الوحدتين', reply: 'رد على الرسالة',
    emptyMessage: 'ستظهر مهامك هنا عندما يصلك عميل جديد أو يحين موعد.', addClient: 'إضافة عميل', loadingToday: 'جارٍ تحميل مهام اليوم',
    failedToday: 'تعذّر تحميل مهام اليوم: لا يوجد اتصال. ما اخترته محفوظ.', manager: 'ماجد (المدير)', noAccess: 'لا تملك صلاحية مهام فريق المبيعات',
    sara: 'سارة القحطاني', saraContext: 'مع عبدالله منذ 3 نوفمبر · من إعلان إنستقرام', nextStep: 'الخطوة التالية', lateBy: 'ساعتين', nextAction: 'اتصل بها لحجز موعد زيارة', nextWhy: 'سألت أمس عن دفعة أولى أقل من 10%.',
    afterCall: 'بعد المكالمة، بضغطة واحدة:', booked: 'حجزت موعداً', noAnswer: 'لم ترد', later: 'تريد لاحقاً', notInterested: 'غير مهتمة', logged: (what: string) => `سجّلنا: ${what}`,
    wants: 'تبحث عن', wantsText: 'شقة 3 غرف في النرجس أو الملقا، الدور الثاني، بميزانية بين 1.2 و1.5 مليون ريال. طريقة الشراء لم تُحدد بعد.',
    sent: 'خيارات أرسلناها', oasis: 'واحة النرجس · B-204', sakan: 'سكن الملقا 2 · A-11', hills: 'تلال الياسمين · C-07', interested: 'مهتمة', sentChip: 'أُرسل', notSuitable: 'لم يناسبها',
    fullFile: 'الملف الكامل', activity: 'آخر النشاط', activity1: 'رسالة واتساب: سألت عن الدفعة الأولى', activity1Time: 'أمس 9:12 م', activity2: 'زيارة واحة النرجس مع عبدالله', activity2Time: 'الخميس 12 نوفمبر', activity3: 'أُرسل عرض سعر B-204', activity3Time: 'الأربعاء 11 نوفمبر',
    calling: 'بدأنا الاتصال بسارة في هذا المثال.', visit: 'موعد زيارة سارة', visitText: 'زيارة واحة النرجس يوم الثلاثاء 17 نوفمبر · 4:30 م مع عبدالله.', confirmVisit: 'تأكيد الموعد', tools: 'أدوات العميل', contact: 'التواصل',
  },
  en: {
    files: 'Files', papers: 'Booking papers', papersContext: 'Sara Alqahtani · B-204', otherFiles: 'Other files', filesNote: 'Press any file to view it over the page.', fileListLabel: 'Sara’s files',
    id: 'ID photo', idNote: 'Accepted by Abdullah · 6 November', salary: 'Salary letter', salaryNote: 'Awaiting review', bank: '3-month bank statement', required: 'Needed to complete the booking', form: 'Signed booking form', justUploaded: 'Uploaded now · awaiting review',
    quote: 'Quote B-204.pdf', plan: 'Plan B-204.svg', receipt: 'Deposit receipt.jpg', contract: 'Booking contract.docx',
    loadingTitle: 'Loading shapes', loadingNote: 'They appear after 300 ms in the content’s layout, never a spinner over a blank page.', list: 'List', cards: 'Cards', record: 'Record', formShape: 'Form',
    home: 'Home', sales: 'Sales', marketing: 'Marketing', projects: 'Projects', legal: 'Legal', mine: 'My work', clients: 'Clients', whatsapp: 'WhatsApp', appointments: 'Appointments', more: 'More',
    today: 'Today', todayDate: 'Monday 16 November', search: 'Search', alerts: 'Alerts', counters: 'Today’s summary',
    late: 'Late', dueToday: 'Today', visits: 'Appointments', waiting: 'Awaiting reply', lateList: 'Late now', todayList: 'Today’s tasks', all: 'All', showing: 'Showing',
    reasons: ['Waiting since this morning for our answer about parking.', 'The visit is today at 4:30 PM and is not confirmed yet.', 'Asked for two units in Malqa with a budget of SAR 1.3m.'],
    call: 'Call now', confirm: 'Confirm appointment', send: 'Send both units', reply: 'Reply to message',
    emptyMessage: 'Your tasks will appear here when a new client arrives or an appointment is due.', addClient: 'Add client', loadingToday: 'Loading today’s tasks',
    failedToday: 'Today’s tasks did not load: no connection. Your choices are kept.', manager: 'Majed (manager)', noAccess: 'You do not have access to the sales team’s tasks',
    sara: 'Sara Alqahtani', saraContext: 'With Abdullah since 3 November · from an Instagram ad', nextStep: 'Next step', lateBy: '2 hours', nextAction: 'Call her to book a visit', nextWhy: 'Yesterday she asked about a first payment under 10%.',
    afterCall: 'After the call, in one tap:', booked: 'Booked a visit', noAnswer: 'No answer', later: 'Wants later', notInterested: 'Not interested', logged: (what: string) => `Logged: ${what}`,
    wants: 'Looking for', wantsText: 'A 3-bedroom flat in Narjis or Malqa, second floor, with a budget between SAR 1.2m and 1.5m. Payment method not decided yet.',
    sent: 'Options we sent', oasis: 'Oasis Narjis · B-204', sakan: 'Sakan Malqa 2 · A-11', hills: 'Jasmine Hills · C-07', interested: 'Interested', sentChip: 'Sent', notSuitable: 'Not suitable',
    fullFile: 'Full record', activity: 'Latest activity', activity1: 'WhatsApp: asked about the first payment', activity1Time: 'Yesterday 9:12 PM', activity2: 'Visit to Oasis Narjis with Abdullah', activity2Time: 'Thursday 12 November', activity3: 'Quote B-204 sent', activity3Time: 'Wednesday 11 November',
    calling: 'We started calling Sara in this example.', visit: 'Sara’s visit', visitText: 'A visit to Oasis Narjis on Tuesday 17 November · 4:30 PM with Abdullah.', confirmVisit: 'Confirm appointment', tools: 'Client tools', contact: 'Contact',
  },
} as const;

type Copy = (typeof copy)[StandardLanguage];

const wait = (duration: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, duration); });

function previewHref(state: string) {
  const params = new URLSearchParams(window.location.search);
  params.set('state', state);
  params.delete('status');
  return `?${params.toString()}`;
}

const planSvg = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#F8F5E9"/><rect x="20" y="20" width="280" height="160" fill="none" stroke="#6B4226" stroke-width="4"/><path d="M160 20v160M20 100h140" stroke="#6B4226" stroke-width="3"/></svg>')}`;

/** Simulates the caller's upload so the pieces can be seen moving through their states. */
function useSimulatedUploads(t: Copy) {
  const [papers, setPapers] = useState<ChecklistItem[]>([
    { key: 'id', label: t.id, state: 'accepted', note: t.idNote },
    { key: 'salary', label: t.salary, state: 'uploaded', note: t.salaryNote },
    { key: 'bank', label: t.bank, state: 'missing', note: t.required },
    { key: 'form', label: t.form, state: 'missing', note: t.required },
  ]);
  const [files, setFiles] = useState<StandardFile[]>([
    { id: 'quote', name: t.quote, type: 'application/pdf', size: 420 * 1024, status: 'done' },
    { id: 'plan', name: t.plan, type: 'image/svg+xml', size: 1.1 * 1024 * 1024, url: planSvg, status: 'done' },
    { id: 'contract', name: t.contract, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 880 * 1024, url: planSvg, status: 'done' },
    { id: 'receipt', name: t.receipt, type: 'image/jpeg', size: 1.6 * 1024 * 1024, status: 'failed' },
  ]);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearInterval(timer)), []);

  const run = (step: (progress: number) => void, done: () => void) => {
    let progress = 0;
    const timer = window.setInterval(() => {
      progress = Math.min(1, progress + 0.2);
      if (progress >= 1) {
        window.clearInterval(timer);
        done();
      } else step(progress);
    }, 150);
    timers.current.push(timer);
  };

  const addPaper = (key: string) => {
    setPapers((current) => current.map((item) => item.key === key ? { ...item, progress: 0 } : item));
    run(
      (progress) => setPapers((current) => current.map((item) => item.key === key ? { ...item, progress } : item)),
      () => setPapers((current) => current.map((item) => item.key === key ? { ...item, progress: undefined, state: 'uploaded', note: t.justUploaded } : item)),
    );
  };

  const upload = (id: string) => {
    setFiles((current) => current.map((file) => file.id === id ? { ...file, status: 'uploading', progress: 0 } : file));
    run(
      (progress) => setFiles((current) => current.map((file) => file.id === id ? { ...file, progress } : file)),
      () => setFiles((current) => current.map((file) => file.id === id ? { ...file, status: 'done', progress: undefined, url: file.url ?? planSvg } : file)),
    );
  };

  const addFiles = (picked: File[]) => {
    const added = picked.map((file, index) => ({
      id: `added-${Date.now()}-${index}`,
      name: file.name,
      type: file.type,
      size: file.size,
      url: URL.createObjectURL(file),
      status: 'uploading' as const,
      progress: 0,
    }));
    setFiles((current) => [...current, ...added]);
    added.forEach((file) => upload(file.id));
  };

  const remove = (id: string) => setFiles((current) => current.filter((file) => file.id !== id));
  const restore = (file: StandardFile) => setFiles((current) => (current.some((item) => item.id === file.id) ? current : [...current, file]));
  return { papers, addPaper, files, upload, addFiles, remove, restore };
}

function FilesCard({ t }: { t: Copy }) {
  const uploads = useSimulatedUploads(t);
  return (
    <>
      <FilesChecklist title={t.papers} context={t.papersContext} items={uploads.papers} onAdd={(key) => uploads.addPaper(key)} onRetry={(key) => uploads.addPaper(key)} />
      <h3>{t.otherFiles}</h3>
      <FileList label={t.fileListLabel} files={uploads.files} onRetry={uploads.upload} onRemove={uploads.remove} onRestore={uploads.restore} />
      <FileAdder onAdd={uploads.addFiles} hint={`${t.filesNote}`} />
    </>
  );
}

export function Batch4Sections() {
  const language = useStandardLanguage();
  const t = copy[language];
  return (
    <>
      <section className="design-preview__card design-preview__wide" aria-labelledby="standard-files">
        <h2 id="standard-files">{t.files}</h2>
        <FilesCard t={t} />
      </section>
      <section className="design-preview__card design-preview__wide" aria-labelledby="standard-loading">
        <h2 id="standard-loading">{t.loadingTitle}</h2>
        <p className="design-preview__meta">{t.loadingNote}</p>
        <div className="design-standard-loading-grid">
          {([['list', t.list], ['cards', t.cards], ['record', t.record], ['form', t.formShape]] as const).map(([variant, label]) => (
            <div key={variant}><h3>{label}</h3><LoadingShapes variant={variant} rows={2} label={label} /></div>
          ))}
        </div>
      </section>
    </>
  );
}

function menus(t: Copy, phone: boolean) {
  const home = previewHref(phone ? 'phone-home' : 'computer-home');
  const menu: FrameLink[] = [
    { key: 'home', label: t.home, href: home, icon: icons.home },
    { key: 'sales', label: t.sales, href: '#sales', icon: icons.sales },
    { key: 'marketing', label: t.marketing, href: '#marketing', icon: icons.marketing },
    { key: 'projects', label: t.projects, href: '#projects', icon: icons.projects },
    { key: 'legal', label: t.legal, href: '#legal', icon: icons.legal },
  ];
  const phoneMenu: FrameLink[] = [
    { key: 'home', label: t.mine, href: home, icon: icons.home },
    { key: 'clients', label: t.clients, href: '#clients', icon: icons.sales },
    { key: 'whatsapp', label: t.whatsapp, href: '#whatsapp', icon: icons.whatsapp },
    { key: 'appointments', label: t.appointments, href: '#appointments', icon: icons.appointment },
    { key: 'more', label: t.more, href: '#more', icon: icons.more },
  ];
  return { menu, phoneMenu };
}

type Counter = 'all' | 'late' | 'today' | 'visits' | 'waiting';

interface TodayItem {
  id: string;
  name: string;
  step: string;
  why: string;
  action: string;
  late?: number;
  kind: Exclude<Counter, 'all' | 'late'>;
}

function todayItems(language: StandardLanguage, t: Copy): TodayItem[] {
  const names = language === 'ar'
    ? ['سارة القحطاني', 'خالد العتيبي', 'نورة الشهري', 'فهد الدوسري', 'ريم الحربي', 'عبدالعزيز المطيري', 'لمى الزهراني', 'سلطان القرني', 'هيا العنزي', 'ماجد السبيعي', 'جود الغامدي', 'تركي الشمري']
    : ['Sara Alqahtani', 'Khalid Alotaibi', 'Noura Alshehri', 'Fahad Aldosari', 'Reem Alharbi', 'Abdulaziz Almutairi', 'Lama Alzahrani', 'Sultan Alqarni', 'Haya Alanazi', 'Majed Alsubaie', 'Jood Alghamdi', 'Turki Alshammari'];
  const kinds: TodayItem['kind'][] = ['today', 'visits', 'waiting'];
  return names.map((name, index) => {
    const kind = kinds[index % 3]!;
    const late = index < 3 ? (index + 1) * 2 * 3_600_000 : undefined;
    const action = index === 0 ? t.call : kind === 'visits' ? t.confirm : kind === 'waiting' ? t.reply : t.send;
    return {
      id: `item-${index}`,
      name,
      step: index === 0 ? t.nextAction : action,
      why: index === 0 ? t.nextWhy : kind === 'waiting' ? t.reasons[0] : kind === 'visits' ? t.reasons[1] : t.reasons[2],
      action,
      late,
      kind,
    };
  });
}

export function HomePagePreview({ phone, status: initialStatus }: { phone: boolean; status: ScreenStatus }) {
  const language = useStandardLanguage();
  const t = copy[language];
  const { menu, phoneMenu } = menus(t, phone);
  const [status, setStatus] = useState<ScreenStatus>(initialStatus);
  const [counter, setCounter] = useKeptState<Counter>('today-counter', 'all');
  const [message, setMessage] = useState('');
  useBackWithState({ fallbackHref: previewHref(phone ? 'phone-home' : 'computer-home'), ready: status === 'ready' });
  const items = todayItems(language, t);
  const counts: Array<{ key: Exclude<Counter, 'all'>; label: string; count: number }> = [
    { key: 'late', label: t.late, count: items.filter((item) => item.late).length },
    { key: 'today', label: t.dueToday, count: items.filter((item) => item.kind === 'today').length },
    { key: 'visits', label: t.visits, count: items.filter((item) => item.kind === 'visits').length },
    { key: 'waiting', label: t.waiting, count: items.filter((item) => item.kind === 'waiting').length },
  ];
  const shown = items.filter((item) => counter === 'all' || (counter === 'late' ? Boolean(item.late) : item.kind === counter));
  const late = shown.filter((item) => item.late);
  const rest = shown.filter((item) => !item.late);
  const recordHref = previewHref(phone ? 'phone-record' : 'computer-record');
  let first = true;

  const card = (item: TodayItem) => {
    const main = first;
    first = false;
    return (
      <li key={item.id} className={`design-standard-today__item${item.late ? ' design-standard-today__item--late' : ''}`}>
        <div className="design-standard-today__text">
          <a
            className="design-standard-today__name"
            href={recordHref}
            onClick={(event) => { event.preventDefault(); openKeepingPlace(recordHref); }}
          >
            {item.name}
          </a>
          <p className="design-standard-today__step">{item.step}</p>
          <p className="design-standard-today__why">{item.why}</p>
          {item.late && <StatusChip tone="danger"><Num>{lateWords(item.late, language)}</Num></StatusChip>}
        </div>
        <Button tone={main ? 'main' : 'secondary'} onClick={() => setMessage(`${item.action} · ${item.name}`)}>{item.action}</Button>
      </li>
    );
  };

  return (
    <StandardFrame
      menu={menu}
      phoneMenu={phoneMenu}
      currentKey="home"
      top={{ title: t.today, subtitle: t.todayDate, breadcrumb: [{ label: t.home, href: previewHref(phone ? 'phone-home' : 'computer-home') }, { label: t.today }] }}
      phoneTop={{ actions: [{ key: 'search', label: t.search, icon: <icons.search />, onClick: () => undefined }, { key: 'alerts', label: t.alerts, icon: <icons.time />, onClick: () => undefined }] }}
    >
      <ScreenState
        status={status}
        loading={{ variant: 'list', label: t.loadingToday }}
        empty={{ message: t.emptyMessage, action: { label: t.addClient, icon: <icons.plus />, onClick: () => setMessage(t.addClient) } }}
        failed={{ message: t.failedToday, onRetry: async () => { await wait(200); setStatus('ready'); } }}
        noAccess={{ grantedBy: t.manager, message: t.noAccess, onRequest: () => wait(200) }}
      >
        <section aria-label={t.counters} className="design-standard-today__counters">
          {counts.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`design-standard-counter${item.key === 'late' ? ' design-standard-counter--late' : ''}`}
              aria-pressed={counter === item.key}
              onClick={() => setCounter(counter === item.key ? 'all' : item.key)}
            >
              <Num className="design-standard-counter__number">{item.count}</Num>
              <span className="design-standard-counter__label">{item.label}</span>
            </button>
          ))}
        </section>
        <p className="design-standard-today__showing" role="status">
          {t.showing}: {counter === 'all' ? t.all : counts.find((item) => item.key === counter)?.label} · <Num>{shown.length}</Num>
        </p>
        {late.length > 0 && (
          <section aria-labelledby="today-late">
            <h2 id="today-late" className="design-standard-today__heading">{t.lateList}</h2>
            <ul className="design-standard-today__list">{late.map(card)}</ul>
          </section>
        )}
        {rest.length > 0 && (
          <section aria-labelledby="today-rest">
            <h2 id="today-rest" className="design-standard-today__heading">{t.todayList}</h2>
            <ul className="design-standard-today__list">{rest.map(card)}</ul>
          </section>
        )}
      </ScreenState>
      {message && <p className="design-standard-page__message" role="status">{message}</p>}
    </StandardFrame>
  );
}

function ActivityList({ t }: { t: Copy }) {
  return (
    <ul className="design-standard-record__activity">
      {[[t.activity1, t.activity1Time], [t.activity2, t.activity2Time], [t.activity3, t.activity3Time]].map(([what, when]) => (
        <li key={what}><span>{what}</span><span className="design-standard-record__when">{when}</span></li>
      ))}
    </ul>
  );
}

export function RecordPagePreview({ phone }: { phone: boolean }) {
  const language = useStandardLanguage();
  const t = copy[language];
  const { menu, phoneMenu } = menus(t, phone);
  const { back } = useBackWithState({ fallbackHref: previewHref(phone ? 'phone-home' : 'computer-home') });
  const [message, setMessage] = useState('');
  const [visitOpen, setVisitOpen] = useState(false);
  const [logged, setLogged] = useState('');
  const { run } = useUndoableAction();
  const activityRef = useRef<HTMLElement>(null);
  const filesRef = useRef<HTMLElement>(null);
  const homeHref = previewHref(phone ? 'phone-home' : 'computer-home');

  const log = (what: string) => {
    void run({ action: () => setLogged(what), message: t.logged(what), undo: () => setLogged('') });
  };
  const contact: Omit<RecordContactBarProps, 'placement'> = {
    call: { href: 'tel:+966500001234', onClick: (event) => { event.preventDefault(); setMessage(t.calling); } },
    whatsapp: { href: 'https://wa.me/966500001234', onClick: (event) => { event.preventDefault(); setMessage(t.whatsapp); } },
    appointment: { onClick: () => setVisitOpen(true), opensDialog: true },
    activity: { onClick: () => activityRef.current?.scrollIntoView({ block: 'start' }) },
    file: { onClick: () => filesRef.current?.scrollIntoView({ block: 'start' }) },
  };

  const body = (
    <>
      {phone ? (
        <section className="design-standard-record__identity">
          <span className="design-standard-record__avatar" aria-hidden="true">{t.sara.slice(0, 1)}</span>
          <div><h1>{t.sara}</h1><p>{t.saraContext}</p></div>
        </section>
      ) : null}
      <StageBar stage="appointment" />
      <section className="design-standard-record__card design-standard-record__next" aria-labelledby="record-next">
        <div className="design-standard-record__row">
          <span className="design-standard-record__kicker">{t.nextStep}</span>
          <StatusChip tone="danger"><Num>{lateWords(2 * 3_600_000, language)}</Num></StatusChip>
        </div>
        <h2 id="record-next">{t.nextAction}</h2>
        <p className="design-standard-record__why">{t.nextWhy}</p>
        <Button fullWidth={phone} icon={<icons.phone />} onClick={() => setMessage(t.calling)}>{t.call}</Button>
        <p className="design-standard-record__kicker">{t.afterCall}</p>
        <div className="design-standard-record__results">
          {[t.booked, t.noAnswer, t.later, t.notInterested].map((what) => (
            <Button key={what} tone="secondary" aria-pressed={logged === what} onClick={() => (what === t.booked ? setVisitOpen(true) : log(what))}>{what}</Button>
          ))}
        </div>
      </section>
      <section className="design-standard-record__card" aria-labelledby="record-wants">
        <h2 id="record-wants" className="design-standard-record__kicker">{t.wants}</h2>
        <p className="design-standard-record__sentence">{t.wantsText}</p>
      </section>
      <section className="design-standard-record__card" aria-labelledby="record-sent">
        <h2 id="record-sent" className="design-standard-record__kicker">{t.sent} · <Num>3</Num></h2>
        <ul className="design-standard-record__options">
          <li><span>{t.oasis}</span><StatusChip tone="success">{t.interested}</StatusChip></li>
          <li><span>{t.sakan}</span><StatusChip tone="sand">{t.sentChip}</StatusChip></li>
          <li><span>{t.hills}</span><StatusChip tone="quiet">{t.notSuitable}</StatusChip></li>
        </ul>
      </section>
      <section ref={filesRef} className="design-standard-record__card" aria-labelledby="record-files">
        <h2 id="record-files" className="design-standard-record__kicker">{t.files}</h2>
        <FilesCard t={t} />
      </section>
      {phone && (
        <section ref={activityRef} className="design-standard-record__card" aria-labelledby="record-activity">
          <h2 id="record-activity" className="design-standard-record__kicker">{t.activity}</h2>
          <ActivityList t={t} />
        </section>
      )}
      <a className="design-standard-record__full" href="#full-record">{t.fullFile}</a>
      {message && <p className="design-standard-page__message" role="status">{message}</p>}
    </>
  );

  return (
    <StandardFrame
      menu={menu}
      phoneMenu={phoneMenu}
      currentKey={phone ? 'clients' : 'sales'}
      top={{
        title: t.sara,
        subtitle: t.saraContext,
        breadcrumb: [{ label: t.home, href: homeHref }, { label: t.today, href: homeHref }, { label: t.sara }],
      }}
      phoneTitle={false}
      phoneTop={{
        back: { label: t.today, onClick: back },
        actions: [{ key: 'tools', label: t.tools, icon: <icons.more />, onClick: () => undefined }],
      }}
      contactBar={phone ? contact : undefined}
    >
      {phone ? <div className="design-standard-record">{body}</div> : (
        <div className="design-standard-record design-standard-record--computer">
          <div className="design-standard-record__main">{body}</div>
          <aside className="design-standard-record__side" aria-label={t.contact}>
            <RecordContactBar {...contact} placement="column" />
            <section ref={activityRef} className="design-standard-record__card" aria-labelledby="record-activity">
              <h2 id="record-activity" className="design-standard-record__kicker">{t.activity}</h2>
              <ActivityList t={t} />
            </section>
          </aside>
        </div>
      )}
      <Overlay
        open={visitOpen}
        onClose={() => setVisitOpen(false)}
        title={t.visit}
        primary={{ label: t.confirmVisit, onClick: async () => { await wait(150); setVisitOpen(false); log(t.booked); } }}
      >
        <p>{t.visitText}</p>
      </Overlay>
    </StandardFrame>
  );
}
