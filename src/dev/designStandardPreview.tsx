import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Bell, Check, Pencil, Send, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { TimePicker } from '@/components/ui/standard/TimePicker';
import { UndoProvider, useUndo } from '@/components/ui/standard/UndoProvider';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useAppStore } from '@/stores/appStore';
import '@/components/ui/standard/tokens.css';
import { Batch3Sections, FormPagePreview, ListPagePreview } from './designStandardBatch3';
import { Batch4Sections, HomePagePreview, RecordPagePreview } from './designStandardBatch4';
import type { ScreenStatus } from '@/components/ui/standard/States';
import './designStandardPreview.css';

if (!import.meta.env.DEV) throw new Error('Design standard preview is development-only.');

// SearchPicker keeps recent choices only for a signed-in person, in that person's own namespace; the preview stands in
// for one so its «آخر ما اخترت» shows.
useAppStore.setState({ authUid: 'design-preview-person' });

const wait = (duration: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, duration); });
const previewNow = new Date('2026-11-16T13:30:00Z');
const visitSlots = async (_date: string) => {
  await wait(60);
  return [{ time: '16:00' }, { time: '16:30', taken: true }, { time: '17:00' }, { time: '17:30', taken: true }];
};
const projectNames: Record<string, [string, string]> = {
  oasis: ['Oasis Narjis', 'Narjis district'],
  sakan: ['Sakan Malqa 2', 'Malqa district'],
  hills: ['Jasmine Hills', 'Jasmine district'],
  rawabi: ['Rawabi Narjis', 'Narjis district'],
  ofuq: ['Ofoq Malqa', 'Malqa district'],
  gardens: ['Jasmine Gardens', 'Jasmine district'],
  durra: ['Durrat Narjis', 'Narjis district'],
  gate: ['Malqa Gate', 'Malqa district'],
  palm: ['Jasmine Palms', 'Jasmine district'],
};
const initialProjects: SearchOption[] = [
  { value: 'oasis', label: 'واحة النرجس', description: 'حي النرجس' },
  { value: 'sakan', label: 'سكن الملقا 2', description: 'حي الملقا' },
  { value: 'hills', label: 'تلال الياسمين', description: 'حي الياسمين' },
  { value: 'rawabi', label: 'روابي النرجس', description: 'حي النرجس' },
  { value: 'ofuq', label: 'أفق الملقا', description: 'حي الملقا' },
  { value: 'gardens', label: 'حدائق الياسمين', description: 'حي الياسمين' },
  { value: 'durra', label: 'درة النرجس', description: 'حي النرجس' },
  { value: 'gate', label: 'بوابة الملقا', description: 'حي الملقا' },
  { value: 'palm', label: 'نخيل الياسمين', description: 'حي الياسمين' },
];
const copy = {
  ar: {
    kicker: 'معيار وصل · الدفعتان 1 و2', heading: 'الأزرار والرسائل والمنتقيات', intro: 'قطع عربية موحّدة، واضحة الاستخدام وسهلة القراءة على الجوال والحاسب.',
    next: 'الخطوة التالية لسارة', review: 'راجع بياناتها ثم احفظها', savedNote: 'الاسم ورقم الجوال محفوظان في النموذج أدناه.', save: 'حفظ بيانات سارة',
    family: 'عائلة الأزرار', secondary: 'ثانوي', sendTwo: 'إرسال الوحدتين', quiet: 'هادئ', edit: 'تعديل الاسم', dangerNote: 'الخطر يظهر داخل تأكيد لا رجعة فيه فقط', delete: 'حذف نموذج الحجز',
    states: 'الحالات', busyNote: 'مشغول ولا يقبل ضغطة ثانية', sending: 'جارٍ إرسال الوحدتين', disabledNote: 'معطّل مع السبب', chooseUnit: 'اختر وحدة واحدة على الأقل', sendUnits: 'إرسال الوحدات',
    icons: 'أزرار الأيقونات', alerts: 'عرض التنبيهات', iconNote: 'لكل أيقونة اسم واضح لقارئ الشاشة.',
    undoTitle: 'إجراء يمكن التراجع عنه', interested: 'مهتم', appointment: 'موعد', stage: 'المرحلة الآن:', move: 'نقل سارة إلى موعد', moved: 'نقلنا سارة إلى: موعد', undoNote: 'يحدث النقل فوراً، ويبقى «تراجع» متاحاً 5 ثوانٍ.',
    failureTitle: 'الفشل فوق النموذج', failure: 'لم يُحفظ: لا يوجد اتصال. بياناتك ما زالت هنا.', showFailure: 'إظهار رسالة الفشل', name: 'الاسم', phone: 'رقم الجوال',
    overlayTitle: 'لوحة ونافذة', overlayNote: 'لوحة سفلية على الجوال، ونافذة في الوسط على الحاسب. لكل منهما زر رئيسي واحد.', open: 'فتح تفاصيل الزيارة', focusNote: 'يتوقف تمرير الصفحة، ويبقى التركيز داخل النافذة حتى إغلاقها.',
    visitDetails: 'تفاصيل زيارة سارة', saveVisit: 'حفظ تفاصيل الزيارة', cancel: 'إلغاء', visitCopy: 'زيارة واحة النرجس مع المستشار عبدالله.', visitTime: 'الاثنين 16 نوفمبر · 4:30 م', visitNote: 'تصل للمستشار ملاحظة بأن سارة تفضل الدور الثاني والواجهة الشمالية.',
    deleted: 'حُذف نموذج الحجز في هذا المثال.', confirmNote: 'حذف الملف لا رجعة فيه، لذلك يوضح ما سيضيع ويطلب كتابة اسمه.', reset: 'إعادة المثال', slow: 'إبطاء الحذف لاختبار القفل', deleteTitle: 'حذف نموذج الحجز نهائياً', consequence: 'سيُحذف الملف وتوقيعه من ملف سارة، ويعود حجز الوحدة إلى «ناقص ورقة». لا يمكن استرجاعهما.', deleteLabel: 'حذف الملف نهائياً', typeName: 'نموذج الحجز',
    date: 'تاريخ الزيارة', dateNote: 'اختيارات سريعة، سبعة أيام، ثم شهر كامل عند الحاجة.', time: 'وقت الزيارة', timeNote: 'الوقت المحجوز ظاهر ومشطوب ولا يمكن اختياره.', dateTime: 'موعد زيارة سارة', dateTimeNote: 'اليوم ثم الوقت في تدفق واحد، والموعد كامل قبل التأكيد.',
    choices: 'أزرار الاختيار', purchase: 'طريقة الشراء', days: 'أيام المتابعة', project: 'المشروع', search: 'اسم المشروع أو الحي', searchNote: 'الاختيار الحالي ظاهر، والبحث يفهم اختلافات الحروف العربية.', category: 'نوع الموعد', second: 'الدور الثاني', editable: 'ملاحظة قابلة للتعديل',
  },
  en: {
    kicker: 'Wassel standard · batches 1 and 2', heading: 'Buttons, messages and pickers', intro: 'Consistent, readable pieces for phones and computers.',
    next: 'Sara’s next step', review: 'Review and save her details', savedNote: 'Her name and phone number are kept in the form below.', save: 'Save Sara’s details',
    family: 'Button family', secondary: 'Secondary', sendTwo: 'Send both units', quiet: 'Quiet', edit: 'Edit name', dangerNote: 'Danger appears only inside an irreversible confirmation', delete: 'Delete booking form',
    states: 'States', busyNote: 'Busy and cannot be clicked twice', sending: 'Sending both units', disabledNote: 'Disabled with a reason', chooseUnit: 'Choose at least one unit', sendUnits: 'Send units',
    icons: 'Icon buttons', alerts: 'Show alerts', iconNote: 'Every icon has a clear screen-reader name.',
    undoTitle: 'An action that can be undone', interested: 'Interested', appointment: 'Appointment', stage: 'Current stage:', move: 'Move Sara to appointment', moved: 'Moved Sara to: appointment', undoNote: 'The move happens immediately, with Undo available for 5 seconds.',
    failureTitle: 'Failure above the form', failure: 'Not saved: no connection. Your data is still here.', showFailure: 'Show failure message', name: 'Name', phone: 'Phone number',
    overlayTitle: 'Sheet and dialog', overlayNote: 'A bottom sheet on phones and a centred dialog on computers, with one main button.', open: 'Open visit details', focusNote: 'Page scrolling stops and focus stays inside until it closes.',
    visitDetails: 'Sara’s visit details', saveVisit: 'Save visit details', cancel: 'Cancel', visitCopy: 'A visit to Oasis Narjis with advisor Abdullah.', visitTime: 'Monday 16 November · 4:30 PM', visitNote: 'The advisor is told that Sara prefers the second floor and north-facing frontage.',
    deleted: 'The booking form was deleted in this example.', confirmNote: 'Deleting the file cannot be undone, so the consequence and typed name are required.', reset: 'Reset example', slow: 'Slow deletion to test close blocking', deleteTitle: 'Permanently delete booking form', consequence: 'The file and its signature will be removed from Sara’s record, and the unit reservation will return to “missing document”. They cannot be recovered.', deleteLabel: 'Permanently delete file', typeName: 'Booking form',
    date: 'Visit date', dateNote: 'Quick choices, seven days, then a full month when needed.', time: 'Visit time', timeNote: 'Taken times are crossed out and cannot be chosen.', dateTime: 'Sara’s visit appointment', dateTimeNote: 'Date then time in one flow, with the complete appointment before confirmation.',
    choices: 'Choice buttons', purchase: 'Payment method', days: 'Follow-up days', project: 'Project', search: 'Project name or district', searchNote: 'The current choice stays visible and search understands Arabic letter variants.', category: 'Appointment type', second: 'Second floor', editable: 'Editable note',
  },
} as const;
const arabicProjects = new Map(initialProjects.map((option) => [option.value, option]));

const screenStatuses: ScreenStatus[] = ['loading', 'empty', 'failed', 'no-access', 'ready'];

/** The preview moves between states with history entries, so back (F5) can be seen working. */
function usePreviewLocation() {
  const [search, setSearch] = useState(window.location.search);
  useEffect(() => {
    const update = () => setSearch(window.location.search);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  return search;
}

function Preview() {
  const search = usePreviewLocation();
  const requestedState = new URLSearchParams(search).get('state') ?? 'phone';
  const requestedStatus = new URLSearchParams(search).get('status') as ScreenStatus | null;
  const english = new URLSearchParams(window.location.search).get('lang') === 'en';
  const setLanguage = useAppStore((state) => state.setLanguage);
  const language = useAppStore((state) => state.language);
  const t = copy[language === 'en' ? 'en' : 'ar'];
  const state = ['computer', 'computer-overlay', 'computer-list', 'computer-form'].includes(requestedState) ? 'computer' : 'phone';
  const undoState = requestedState === 'undo';
  const overlayState = requestedState === 'phone-overlay' || requestedState === 'computer-overlay';
  const [saveCount, setSaveCount] = useState(0);
  const [failure, setFailure] = useState<{ attempt: number } | null>({ attempt: 1 });
  const [stage, setStage] = useState(undoState ? 'appointment' : 'interested');
  const [overlayOpen, setOverlayOpen] = useState(overlayState);
  const [confirmKind, setConfirmKind] = useState<'standalone' | 'nested' | null>(null);
  const [slowDelete, setSlowDelete] = useState(false);
  const [fileDeleted, setFileDeleted] = useState(false);
  const [date, setDate] = useState('2026-11-16');
  const [time, setTime] = useState('17:00');
  const [visit, setVisit] = useState('2026-11-17T17:00');
  const [purchase, setPurchase] = useState('bank');
  const [days, setDays] = useState(['sunday', 'tuesday']);
  const [project, setProject] = useState('oasis');
  const [projects, setProjects] = useState(initialProjects);
  const retryCount = useRef(0);
  const confirmAttempts = useRef(0);
  const nameField = useRef<HTMLInputElement>(null);
  const { run: moveStage } = useUndoableAction();
  const { show } = useUndo();

  useEffect(() => { setLanguage(english ? 'en' : 'ar'); }, [english, setLanguage]);
  useEffect(() => {
    if (!undoState) return;
    show({ message: t.moved, duration: 30000, undo: async () => { await wait(150); setStage('interested'); } });
  }, [show, t.moved, undoState]);

  const translatedProjects = projects.map((option) => {
    const englishText = projectNames[option.value];
    const arabic = arabicProjects.get(option.value);
    return language === 'en' && englishText
      ? { ...option, label: englishText[0], description: englishText[1] }
      : arabic ?? option;
  });
  const addProject = (name: string) => {
    const option = { value: `new-${projects.length}`, label: name };
    setProjects((current) => [...current, option]);
    return option;
  };
  const undoMove = async () => { await wait(150); setStage('interested'); };
  const confirmation = (kind: 'standalone' | 'nested') => (
    <ConfirmAction
      open={confirmKind === kind}
      onClose={() => setConfirmKind(null)}
      title={t.deleteTitle}
      consequence={t.consequence}
      actionLabel={t.deleteLabel}
      typeToConfirm={kind === 'standalone' ? t.typeName : undefined}
      onConfirm={async () => {
        await wait(slowDelete ? 1200 : 250);
        confirmAttempts.current += 1;
        if (confirmAttempts.current === 1) throw new Error('The first preview attempt fails.');
        setFileDeleted(true);
      }}
    />
  );

  if (requestedState === 'phone-list' || requestedState === 'computer-list') {
    return <ListPagePreview phone={requestedState === 'phone-list'} />;
  }
  if (requestedState === 'phone-form' || requestedState === 'computer-form') {
    return <FormPagePreview phone={requestedState === 'phone-form'} />;
  }
  if (requestedState === 'phone-home' || requestedState === 'computer-home') {
    const status = requestedStatus && screenStatuses.includes(requestedStatus) ? requestedStatus : 'ready';
    return <HomePagePreview key={`${requestedState}-${status}`} phone={requestedState === 'phone-home'} status={status} />;
  }
  if (requestedState === 'phone-record' || requestedState === 'computer-record') {
    const status = requestedStatus && screenStatuses.includes(requestedStatus) ? requestedStatus : 'ready';
    return <RecordPagePreview key={`${requestedState}-${status}`} phone={requestedState === 'phone-record'} status={status} />;
  }

  return (
    <main className={`design-preview design-preview--${state}`} dir={language === 'en' ? 'ltr' : 'rtl'} lang={language}>
      <header className="design-preview__header">
        <p className="design-preview__kicker">{t.kicker}</p><h1>{t.heading}</h1><p>{t.intro}</p>
      </header>
      <section className="design-preview__card design-preview__task" aria-labelledby="next-task">
        <div><p className="design-preview__meta">{t.next}</p><h2 id="next-task">{t.review}</h2><p>{t.savedNote}</p></div>
        <div className="design-preview__task-action">
          <Button tone={overlayOpen ? 'secondary' : 'main'} fullWidth savable icon={<Check />} data-save-count={saveCount} onClick={async () => { await wait(250); setSaveCount((count) => count + 1); }}>{t.save}</Button>
        </div>
      </section>
      <div className="design-preview__grid">
        <section className="design-preview__card" aria-labelledby="button-family">
          <h2 id="button-family">{t.family}</h2>
          <div className="design-preview__examples">
            <div><span className="design-preview__label">{t.secondary}</span><Button tone="secondary" icon={<Send />}>{t.sendTwo}</Button></div>
            <div><span className="design-preview__label">{t.quiet}</span><Button tone="quiet" icon={<Pencil />}>{t.edit}</Button></div>
            <div><span className="design-preview__label">{t.dangerNote}</span><Button tone="quiet" icon={<Trash2 />} onClick={() => setConfirmKind('standalone')}>{t.delete}</Button></div>
          </div>
        </section>
        <section className="design-preview__card" aria-labelledby="button-states">
          <h2 id="button-states">{t.states}</h2>
          <div className="design-preview__examples">
            <div><span className="design-preview__label">{t.busyNote}</span><Button tone="secondary" busy>{t.sending}</Button></div>
            <div><span className="design-preview__label">{t.disabledNote}</span><Button tone="secondary" disabledReason={t.chooseUnit}>{t.sendUnits}</Button></div>
          </div>
        </section>
        <section className="design-preview__card" aria-labelledby="icon-buttons">
          <h2 id="icon-buttons">{t.icons}</h2>
          <div className="design-preview__icon-row">
            <IconButton label={t.alerts} icon={<Bell />} /><IconButton label={t.edit} icon={<Pencil />} /><IconButton label={t.delete} icon={<Trash2 />} onClick={() => setConfirmKind('standalone')} />
          </div><p className="design-preview__meta">{t.iconNote}</p>
        </section>
        <section className="design-preview__card" aria-labelledby="undo-example">
          <h2 id="undo-example">{t.undoTitle}</h2><p>{t.stage} <strong>{stage === 'appointment' ? t.appointment : t.interested}</strong></p>
          <Button tone="secondary" onClick={() => { void moveStage({ action: () => setStage('appointment'), message: t.moved, undo: undoMove }); }}>{t.move}</Button><p className="design-preview__meta">{t.undoNote}</p>
        </section>
        <section className="design-preview__card design-preview__form-card" aria-labelledby="failure-example">
          <h2 id="failure-example">{t.failureTitle}</h2>
          {failure && <FailureBanner message={t.failure} attempt={failure.attempt} returnFocusRef={nameField} onRetry={async () => { await wait(300); retryCount.current += 1; if (retryCount.current === 1) throw new Error('retry'); }} onClose={() => setFailure(null)} />}
          <Button tone="quiet" onClick={() => { retryCount.current = 0; setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1 })); }}>{t.showFailure}</Button>
          <form className="design-preview__form" onSubmit={(event) => event.preventDefault()}>
            <div className="design-preview__field"><label htmlFor="preview-name">{t.name}</label><input ref={nameField} id="preview-name" defaultValue={language === 'en' ? 'Sara Alqahtani' : 'سارة القحطاني'} /></div>
            <div className="design-preview__field"><label htmlFor="preview-phone">{t.phone}</label><input id="preview-phone" type="tel" dir="ltr" defaultValue="050 000 1234" /></div>
          </form>
        </section>
        <section className="design-preview__card" aria-labelledby="overlay-example">
          <h2 id="overlay-example">{t.overlayTitle}</h2><p>{t.overlayNote}</p><Button tone="secondary" onClick={() => setOverlayOpen(true)}>{t.open}</Button><p className="design-preview__meta">{t.focusNote}</p>
        </section>
        <section className="design-preview__card" aria-labelledby="confirm-example">
          <h2 id="confirm-example">ConfirmAction</h2><p>{fileDeleted ? t.deleted : t.confirmNote}</p>
          <label><input type="checkbox" checked={slowDelete} onChange={(event) => setSlowDelete(event.target.checked)} /> {t.slow}</label>
          <Button tone="quiet" icon={<Trash2 />} onClick={() => { if (fileDeleted) setFileDeleted(false); else setConfirmKind('standalone'); }}>{fileDeleted ? t.reset : t.delete}</Button>
        </section>
        <section className="design-preview__card" aria-labelledby="date-example">
          <h2 id="date-example">DatePicker</h2><DatePicker label={t.date} value={date} onChange={setDate} min="2026-11-01" max="2027-01-31" showHijri clearable now={previewNow} /><p className="design-preview__meta">{t.dateNote}</p>
        </section>
        <section className="design-preview__card" aria-labelledby="time-example">
          <h2 id="time-example">TimePicker</h2><TimePicker label={t.time} date={date} value={time} onChange={setTime} from="15:30" to="18:00" slots={visitSlots} now={previewNow} /><p className="design-preview__meta">{t.timeNote}</p>
        </section>
        <section className="design-preview__card" aria-labelledby="date-time-example">
          <h2 id="date-time-example">DateTimePicker</h2><DateTimePicker label={t.dateTime} value={visit} onChange={setVisit} min="2026-11-01" max="2027-01-31" showHijri from="15:30" to="18:00" slots={visitSlots} now={previewNow} /><p className="design-preview__meta">{t.dateTimeNote}</p>
        </section>
        <section className="design-preview__card" aria-labelledby="choice-example">
          <h2 id="choice-example">{t.choices}</h2>
          <div className="design-preview__choice-group"><h3>{t.purchase}</h3><ChoiceButtons label={t.purchase} options={language === 'en' ? [{ value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank financing' }, { value: 'installments', label: 'Installments' }] : [{ value: 'cash', label: 'كاش' }, { value: 'bank', label: 'تمويل بنكي' }, { value: 'installments', label: 'تقسيط' }]} value={purchase} onChange={setPurchase} /></div>
          <div className="design-preview__choice-group"><h3>{t.days}</h3><ChoiceButtons multiple label={t.days} options={language === 'en' ? [{ value: 'sunday', label: 'Sunday' }, { value: 'monday', label: 'Monday' }, { value: 'tuesday', label: 'Tuesday' }, { value: 'wednesday', label: 'Wednesday' }] : [{ value: 'sunday', label: 'الأحد' }, { value: 'monday', label: 'الاثنين' }, { value: 'tuesday', label: 'الثلاثاء' }, { value: 'wednesday', label: 'الأربعاء' }]} value={days} onChange={setDays} /></div>
        </section>
        <section className="design-preview__card" aria-labelledby="search-picker-example">
          <h2 id="search-picker-example">SearchPicker</h2><SearchPicker label={t.project} options={translatedProjects} value={project} onChange={setProject} recentKey="design-preview-projects" searchPlaceholder={t.search} onCreate={addProject} /><p className="design-preview__meta">{t.searchNote}</p>
        </section>
        <Batch3Sections />
        <Batch4Sections />
      </div>
      <Overlay open={overlayOpen} onClose={() => setOverlayOpen(false)} title={t.visitDetails} primary={{ label: t.saveVisit, onClick: async () => { await wait(150); setOverlayOpen(false); } }} secondary={{ label: t.cancel, onClick: () => setOverlayOpen(false) }}>
        <div className="design-preview__overlay-copy">
          <p>{t.visitCopy}</p><p><bdi>{t.visitTime}</bdi></p><p>{t.visitNote}</p>
          <DatePicker label={t.date} value={date} onChange={setDate} min="2026-11-01" max="2027-01-31" clearable now={previewNow} />
          <SearchPicker label={t.project} options={translatedProjects} value={project} onChange={setProject} recentKey="design-preview-overlay-projects" searchPlaceholder={t.search} onCreate={addProject} />
          <div contentEditable role="textbox" aria-label={t.editable} suppressContentEditableWarning>{t.editable}</div>
          <Button tone="quiet" icon={<Trash2 />} onClick={() => setConfirmKind('nested')}>{t.delete}</Button>
        </div>
        {confirmation('nested')}
      </Overlay>
      {confirmation('standalone')}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<UndoProvider><Preview /></UndoProvider>);
