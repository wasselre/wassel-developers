import { createRoot } from 'react-dom/client';
import { Bell, Check, Plus, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import '@/index.css';
import '@/brand.css';

if (!import.meta.env.DEV) throw new Error('Design standard preview is development-only.');

function Preview() {
  return (
    <main dir="rtl" style={{ maxWidth: 880, margin: '0 auto', padding: '32px 16px', color: 'var(--standard-shade)' }}>
      <h1 style={{ fontSize: 28, margin: '0 0 8px' }}>عائلة الأزرار</h1>
      <p style={{ fontSize: 18, lineHeight: 1.8, margin: '0 0 32px' }}>معاينة محلية لحالات الأزرار في معيار التصميم.</p>

      <section aria-labelledby="tones" style={{ marginBottom: 32 }}>
        <h2 id="tones" style={{ fontSize: 20 }}>الألوان</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
          <Button icon={<Check />}>تأكيد الحفظ</Button>
          <Button tone="secondary">مراجعة التفاصيل</Button>
          <Button tone="quiet">تعديل الاسم</Button>
          <Button tone="danger" icon={<Trash2 />}>حذف نهائي</Button>
        </div>
      </section>

      <section aria-labelledby="states" style={{ marginBottom: 32 }}>
        <h2 id="states" style={{ fontSize: 20 }}>الحالات</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
          <Button tone="secondary" busy icon={<Check />}>جارٍ الحفظ</Button>
          <Button tone="secondary" disabledReason="اختر فريقاً واحداً على الأقل">حفظ الفريق</Button>
        </div>
      </section>

      <section aria-labelledby="full-width" style={{ marginBottom: 32 }}>
        <h2 id="full-width" style={{ fontSize: 20 }}>العرض الكامل</h2>
        <Button tone="secondary" fullWidth icon={<Plus />}>إنشاء فريق</Button>
      </section>

      <section aria-labelledby="icons">
        <h2 id="icons" style={{ fontSize: 20 }}>أزرار الأيقونات</h2>
        <div style={{ display: 'flex', gap: 12 }}>
          <IconButton label="عرض التنبيهات" icon={<Bell />} />
          <IconButton label="حذف الفريق" icon={<Trash2 />} tone="danger" />
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
