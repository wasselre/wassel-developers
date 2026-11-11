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
import '@/components/ui/standard/tokens.css';
import './designStandardPreview.css';

if (!import.meta.env.DEV) throw new Error('Design standard preview is development-only.');

const wait = (duration: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, duration); });
const previewNow = new Date('2026-11-16T13:30:00Z');
const visitSlots = [
  { time: '16:00' },
  { time: '16:30', taken: true },
  { time: '17:00' },
  { time: '17:30' },
];
const purchaseOptions = [
  { value: 'cash', label: 'كاش' },
  { value: 'bank', label: 'تمويل بنكي' },
  { value: 'installments', label: 'تقسيط' },
];
const dayOptions = [
  { value: 'sunday', label: 'الأحد' },
  { value: 'monday', label: 'الاثنين' },
  { value: 'tuesday', label: 'الثلاثاء' },
  { value: 'wednesday', label: 'الأربعاء' },
];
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

function Preview() {
  const requestedState = new URLSearchParams(window.location.search).get('state') ?? 'phone';
  const state = requestedState === 'computer' || requestedState === 'computer-overlay' ? 'computer' : 'phone';
  const undoState = requestedState === 'undo';
  const overlayState = requestedState === 'phone-overlay' || requestedState === 'computer-overlay';
  const [saveCount, setSaveCount] = useState(0);
  const [failure, setFailure] = useState<{ attempt: number } | null>({ attempt: 1 });
  const [stage, setStage] = useState(undoState ? 'موعد' : 'مهتم');
  const [overlayOpen, setOverlayOpen] = useState(overlayState);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [fileDeleted, setFileDeleted] = useState(false);
  const [date, setDate] = useState('2026-11-16');
  const [time, setTime] = useState('16:00');
  const [visitDate, setVisitDate] = useState('2026-11-17');
  const [visitTime, setVisitTime] = useState('17:00');
  const [purchase, setPurchase] = useState('bank');
  const [days, setDays] = useState(['sunday', 'tuesday']);
  const [project, setProject] = useState('oasis');
  const [projects, setProjects] = useState(initialProjects);
  const retryCount = useRef(0);
  const confirmAttempts = useRef(0);
  const nameField = useRef<HTMLInputElement>(null);
  const { run: moveStage } = useUndoableAction();
  const { show } = useUndo();

  useEffect(() => {
    if (!undoState) return;
    show({
      message: 'نقلنا سارة إلى: موعد',
      duration: 30000,
      undo: async () => {
        await wait(150);
        setStage('مهتم');
      },
    });
  }, [show, undoState]);

  return (
    <main className={`design-preview design-preview--${state}`} dir="rtl">
      <header className="design-preview__header">
        <p className="design-preview__kicker">معيار وصل · الدفعتان 1 و2</p>
        <h1>الأزرار والرسائل والمنتقيات</h1>
        <p>قطع عربية موحّدة، واضحة الاستخدام وسهلة القراءة على الجوال والحاسب.</p>
      </header>

      <section className="design-preview__card design-preview__task" aria-labelledby="next-task">
        <div>
          <p className="design-preview__meta">الخطوة التالية لسارة</p>
          <h2 id="next-task">راجع بياناتها ثم احفظها</h2>
          <p>الاسم ورقم الجوال محفوظان في النموذج أدناه.</p>
        </div>
        <div className="design-preview__task-action">
          <Button
            tone={overlayOpen ? 'secondary' : 'main'}
            fullWidth
            savable
            icon={<Check />}
            data-save-count={saveCount}
            onClick={async () => {
              await wait(250);
              setSaveCount((count) => count + 1);
            }}
          >
            حفظ بيانات سارة
          </Button>
        </div>
      </section>

      <div className="design-preview__grid">
        <section className="design-preview__card" aria-labelledby="button-family">
          <h2 id="button-family">عائلة الأزرار</h2>
          <div className="design-preview__examples">
            <div>
              <span className="design-preview__label">ثانوي</span>
              <Button tone="secondary" icon={<Send />}>إرسال الوحدتين</Button>
            </div>
            <div>
              <span className="design-preview__label">هادئ</span>
              <Button tone="quiet" icon={<Pencil />}>تعديل الاسم</Button>
            </div>
            <div>
              <span className="design-preview__label">الخطر يظهر داخل تأكيد لا رجعة فيه فقط</span>
              <Button tone="quiet" icon={<Trash2 />} onClick={() => setConfirmOpen(true)}>حذف نموذج الحجز</Button>
            </div>
          </div>
        </section>

        <section className="design-preview__card" aria-labelledby="button-states">
          <h2 id="button-states">الحالات</h2>
          <div className="design-preview__examples">
            <div>
              <span className="design-preview__label">مشغول ولا يقبل ضغطة ثانية</span>
              <Button tone="secondary" busy>جارٍ إرسال الوحدتين</Button>
            </div>
            <div>
              <span className="design-preview__label">معطّل مع السبب</span>
              <Button tone="secondary" disabledReason="اختر وحدة واحدة على الأقل">إرسال الوحدات</Button>
            </div>
          </div>
        </section>

        <section className="design-preview__card" aria-labelledby="icon-buttons">
          <h2 id="icon-buttons">أزرار الأيقونات</h2>
          <div className="design-preview__icon-row">
            <IconButton label="عرض التنبيهات" icon={<Bell />} />
            <IconButton label="تعديل الاسم" icon={<Pencil />} />
            <IconButton label="حذف نموذج الحجز" icon={<Trash2 />} onClick={() => setConfirmOpen(true)} />
          </div>
          <p className="design-preview__meta">لكل أيقونة اسم واضح لقارئ الشاشة.</p>
        </section>

        <section className="design-preview__card" aria-labelledby="undo-example">
          <h2 id="undo-example">إجراء يمكن التراجع عنه</h2>
          <p>المرحلة الآن: <strong>{stage}</strong></p>
          <Button
            tone="secondary"
            onClick={() => {
              void moveStage({
                action: () => setStage('موعد'),
                message: 'نقلنا سارة إلى: موعد',
                undo: async () => {
                  await wait(150);
                  setStage('مهتم');
                },
              });
            }}
          >
            نقل سارة إلى موعد
          </Button>
          <p className="design-preview__meta">يحدث النقل فوراً، ويبقى «تراجع» متاحاً 5 ثوانٍ.</p>
        </section>

        <section className="design-preview__card design-preview__form-card" aria-labelledby="failure-example">
          <h2 id="failure-example">الفشل فوق النموذج</h2>
          {failure && (
            <FailureBanner
              message="لم يُحفظ: لا يوجد اتصال. بياناتك ما زالت هنا."
              attempt={failure.attempt}
              returnFocusRef={nameField}
              onRetry={async () => {
                await wait(300);
                retryCount.current += 1;
                if (retryCount.current === 1) throw new Error('لم تنجح إعادة المحاولة. بياناتك ما زالت هنا.');
              }}
              onClose={() => setFailure(null)}
            />
          )}
          <Button
            tone="quiet"
            onClick={() => {
              retryCount.current = 0;
              setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1 }));
            }}
          >
            إظهار رسالة الفشل
          </Button>
          <form className="design-preview__form" onSubmit={(event) => event.preventDefault()}>
            <div className="design-preview__field">
              <label htmlFor="preview-name">الاسم</label>
              <input ref={nameField} id="preview-name" defaultValue="سارة القحطاني" />
            </div>
            <div className="design-preview__field">
              <label htmlFor="preview-phone">رقم الجوال</label>
              <input id="preview-phone" type="tel" dir="ltr" defaultValue="050 000 1234" />
            </div>
          </form>
        </section>

        <section className="design-preview__card" aria-labelledby="overlay-example">
          <h2 id="overlay-example">Sheet وDialog</h2>
          <p>لوحة سفلية على الجوال، ونافذة في الوسط على الحاسب. لكل منهما زر رئيسي واحد.</p>
          <Button tone="secondary" onClick={() => setOverlayOpen(true)}>فتح تفاصيل الزيارة</Button>
          <p className="design-preview__meta">يتوقف تمرير الصفحة، ويبقى التركيز داخل النافذة حتى إغلاقها.</p>
        </section>

        <section className="design-preview__card" aria-labelledby="confirm-example">
          <h2 id="confirm-example">ConfirmAction</h2>
          <p>{fileDeleted ? 'حُذف نموذج الحجز في هذا المثال.' : 'حذف الملف لا رجعة فيه، لذلك يوضح ما سيضيع ويطلب كتابة اسمه.'}</p>
          <Button
            tone="quiet"
            icon={<Trash2 />}
            onClick={() => {
              if (fileDeleted) setFileDeleted(false);
              else setConfirmOpen(true);
            }}
          >
            {fileDeleted ? 'إعادة المثال' : 'حذف نموذج الحجز'}
          </Button>
        </section>

        <section className="design-preview__card" aria-labelledby="date-example">
          <h2 id="date-example">DatePicker</h2>
          <DatePicker
            label="تاريخ الزيارة"
            value={date}
            onChange={setDate}
            min="2026-11-01"
            max="2027-01-31"
            showHijri
            now={previewNow}
          />
          <p className="design-preview__meta">اختيارات سريعة، سبعة أيام، ثم شهر كامل عند الحاجة.</p>
        </section>

        <section className="design-preview__card" aria-labelledby="time-example">
          <h2 id="time-example">TimePicker</h2>
          <TimePicker
            label="وقت الزيارة"
            date={date}
            value={time}
            onChange={setTime}
            slots={visitSlots}
            now={previewNow}
          />
          <p className="design-preview__meta">الوقت المحجوز ظاهر ومشطوب ولا يمكن اختياره.</p>
        </section>

        <section className="design-preview__card" aria-labelledby="date-time-example">
          <h2 id="date-time-example">DateTimePicker</h2>
          <DateTimePicker
            label="موعد زيارة سارة"
            dateValue={visitDate}
            timeValue={visitTime}
            onChange={(nextDate, nextTime) => {
              setVisitDate(nextDate);
              setVisitTime(nextTime);
            }}
            min="2026-11-01"
            max="2027-01-31"
            showHijri
            slots={visitSlots}
            now={previewNow}
          />
          <p className="design-preview__meta">اليوم ثم الوقت في تدفق واحد، والموعد كامل قبل التأكيد.</p>
        </section>

        <section className="design-preview__card" aria-labelledby="choice-example">
          <h2 id="choice-example">ChoiceButtons</h2>
          <div className="design-preview__choice-group">
            <h3>طريقة الشراء</h3>
            <ChoiceButtons label="طريقة الشراء" options={purchaseOptions} value={purchase} onChange={setPurchase} />
          </div>
          <div className="design-preview__choice-group">
            <h3>أيام المتابعة</h3>
            <ChoiceButtons multiple label="أيام المتابعة" options={dayOptions} value={days} onChange={setDays} />
          </div>
        </section>

        <section className="design-preview__card" aria-labelledby="search-picker-example">
          <h2 id="search-picker-example">SearchPicker</h2>
          <SearchPicker
            label="المشروع"
            options={projects}
            value={project}
            onChange={setProject}
            recentKey="design-preview-projects"
            searchPlaceholder="اسم المشروع أو الحي"
            onCreate={(name) => {
              const option = { value: `new-${projects.length}`, label: name };
              setProjects((current) => [...current, option]);
              setProject(option.value);
            }}
          />
          <p className="design-preview__meta">الاختيار الحالي ظاهر، والبحث يفهم اختلافات الحروف العربية.</p>
        </section>
      </div>

      <Overlay
        open={overlayOpen}
        onClose={() => setOverlayOpen(false)}
        title="تفاصيل زيارة سارة"
        primary={{
          label: 'حفظ تفاصيل الزيارة',
          onClick: async () => {
            await wait(150);
            setOverlayOpen(false);
          },
        }}
        secondary={{ label: 'إلغاء', onClick: () => setOverlayOpen(false) }}
      >
        <div className="design-preview__overlay-copy">
          <p>زيارة واحة النرجس مع المستشار عبدالله.</p>
          <p><bdi>الاثنين 16 نوفمبر · 4:30 م</bdi></p>
          <p>تصل للمستشار ملاحظة بأن سارة تفضل الدور الثاني والواجهة الشمالية.</p>
        </div>
      </Overlay>

      <ConfirmAction
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="حذف نموذج الحجز نهائياً"
        consequence="سيُحذف الملف وتوقيعه من ملف سارة، ويعود حجز الوحدة إلى «ناقص ورقة». لا يمكن استرجاعهما."
        actionLabel="حذف الملف نهائياً"
        typeToConfirm="نموذج الحجز"
        onConfirm={async () => {
          await wait(250);
          confirmAttempts.current += 1;
          if (confirmAttempts.current === 1) throw new Error('The first preview attempt fails.');
          setFileDeleted(true);
        }}
      />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<UndoProvider><Preview /></UndoProvider>);
