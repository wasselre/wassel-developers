import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Bell, Check, Pencil, Send, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UndoProvider, useUndo } from '@/components/ui/standard/UndoProvider';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import '@/components/ui/standard/tokens.css';
import './designStandardPreview.css';

if (!import.meta.env.DEV) throw new Error('Design standard preview is development-only.');

const wait = (duration: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, duration); });

function Preview() {
  const state = new URLSearchParams(window.location.search).get('state') === 'computer' ? 'computer' : 'phone';
  const undoState = new URLSearchParams(window.location.search).get('state') === 'undo';
  const [saveCount, setSaveCount] = useState(0);
  const [failure, setFailure] = useState<{ attempt: number } | null>({ attempt: 1 });
  const [stage, setStage] = useState(undoState ? 'موعد' : 'مهتم');
  const retryCount = useRef(0);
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
        <p className="design-preview__kicker">معيار وصل · الدفعة الأولى</p>
        <h1>الأزرار والرسائل</h1>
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
              <span className="design-preview__label">خطر داخل تأكيد الحذف</span>
              <Button tone="danger" icon={<Trash2 />}>حذف نهائي</Button>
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
            <IconButton label="حذف نهائي" icon={<Trash2 />} tone="danger" />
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
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<UndoProvider><Preview /></UndoProvider>);
