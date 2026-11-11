import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Bell, Check, Pencil, Send, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import '@/components/ui/standard/tokens.css';
import './designStandardPreview.css';

if (!import.meta.env.DEV) throw new Error('Design standard preview is development-only.');

function Preview() {
  const state = new URLSearchParams(window.location.search).get('state') === 'computer' ? 'computer' : 'phone';
  const [saveResult, setSaveResult] = useState<'saved' | undefined>();
  const [failureKey, setFailureKey] = useState(0);
  const [stage, setStage] = useState('مهتم');
  const { run: moveStage, undoBar } = useUndoableAction({
    action: () => setStage('موعد'),
    onUndo: () => setStage('مهتم'),
    message: 'نقلنا سارة إلى: موعد',
  });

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
            icon={<Check />}
            result={saveResult}
            onResultEnd={() => setSaveResult(undefined)}
            onClick={() => setSaveResult('saved')}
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
          <Button tone="secondary" onClick={moveStage}>نقل سارة إلى موعد</Button>
          <p className="design-preview__meta">يحدث النقل فوراً، ويبقى «تراجع» متاحاً 5 ثوانٍ.</p>
        </section>

        <section className="design-preview__card design-preview__form-card" aria-labelledby="failure-example">
          <h2 id="failure-example">الفشل فوق النموذج</h2>
          <FailureBanner
            key={failureKey}
            message="لم يُحفظ: لا يوجد اتصال. بياناتك ما زالت هنا."
            onRetry={() => new Promise<void>((resolve) => { window.setTimeout(resolve, 400); })}
          />
          <Button tone="quiet" onClick={() => setFailureKey((key) => key + 1)}>إظهار رسالة الفشل</Button>
          <form className="design-preview__form" onSubmit={(event) => event.preventDefault()}>
            <div className="design-preview__field">
              <label htmlFor="preview-name">الاسم</label>
              <input id="preview-name" defaultValue="سارة القحطاني" />
            </div>
            <div className="design-preview__field">
              <label htmlFor="preview-phone">رقم الجوال</label>
              <input id="preview-phone" type="tel" dir="ltr" defaultValue="050 000 1234" />
            </div>
          </form>
        </section>
      </div>
      {undoBar}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
