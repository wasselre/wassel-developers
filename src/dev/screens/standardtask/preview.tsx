import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { TextField } from '@/components/ui/standard/Field';
import { standardDirection } from '@/components/ui/standard/language';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import '@/components/ui/standard/Frame.css';

if (!import.meta.env.DEV) throw new Error('Design standard task page preview is development-only.');

/*
 * The shared task page with P13's header row, form save bar and wizard steps, for
 * scripts/product/rendered/standard-task.mjs. No store data and no network.
 *   ?view=record      a record: kind, three tags, main and secondary buttons, «إجراءات أخرى» with a greyed item
 *   ?view=form        a tall step-by-step form: five steps, the save bar at the bottom
 *   ?view=short       a short form: the save bar right after its fields
 *   ?view=plain       none of the new parts: the header as every existing task page draws it
 *   ?lang=en          English
 */
const params = new URLSearchParams(window.location.search);
const view = (['record', 'form', 'short', 'plain'] as const).find((value) => value === params.get('view')) ?? 'record';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const t = (ar: string, en: string) => (language === 'ar' ? ar : en);

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
useAppStore.setState({ language } as never);

function useNarrow() {
  const query = '(max-width: 767px)';
  const [narrow, setNarrow] = React.useState(() => window.matchMedia(query).matches);
  React.useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
}

const FIELDS: [string, string][] = [
  ['اسم المستأجر', 'Tenant name'], ['رقم الهوية', 'ID number'], ['الجوال', 'Mobile'], ['البريد', 'Email'], ['المبنى', 'Building'],
  ['الوحدة', 'Unit'], ['بداية العقد', 'Start date'], ['مدة العقد', 'Term'], ['الإيجار السنوي (ريال)', 'Annual rent (SAR)'],
  ['دورة الدفع', 'Payment cycle'], ['التأمين (ريال)', 'Deposit (SAR)'], ['رسوم الخدمات (ريال)', 'Service charge (SAR)'],
  ['رقم العقد', 'Lease number'], ['رقم إيجار', 'Ejar number'], ['ملاحظات', 'Notes'], ['الوسيط', 'Broker'],
  ['العمولة (ريال)', 'Commission (SAR)'], ['تاريخ التسليم', 'Handover date'],
];

const GROUPS: [string, string][] = [['الطرف الأول', 'First party'], ['الطرف الثاني', 'Second party'], ['الوحدة والمدة', 'Unit and term'], ['الدفعات', 'Payments']];

/** `groups` sections of `count` fields each: a tall form for the save bar, or a short one. */
function Fields({ count, groups = 1 }: { count: number; groups?: number }) {
  const [values, setValues] = React.useState<Record<string, string>>({});
  return (
    <div className="task-preview__form" style={{ display: 'grid', gap: 24 }}>
      {GROUPS.slice(0, groups).map(([groupAr, groupEn], group) => (
        <section key={groupEn} aria-label={groups > 1 ? t(groupAr, groupEn) : undefined}
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 16 }}>
          {FIELDS.slice(0, count).map(([ar, en]) => {
            const key = `${group}-${en}`;
            return <TextField key={key} id={`field-${group}-${en.replace(/\W+/g, '-').toLowerCase()}`} label={groups > 1 ? `${t(ar, en)} ${group + 1}` : t(ar, en)}
              value={values[key] ?? ''} onChange={(value) => setValues((current) => ({ ...current, [key]: value }))} />;
          })}
        </section>
      ))}
    </div>
  );
}

function Preview() {
  const narrow = useNarrow();
  const [ran, setRan] = React.useState('');
  const [open, setOpen] = React.useState(true);
  const menu: ActionsMenuItem[] = [
    { key: 'statement', label: t('كشف حساب', 'Statement'), onClick: () => setRan('statement') },
    { key: 'end', label: t('إنهاء العقد', 'End the lease'), onClick: () => setRan('end'), disabledReason: t('يُنهى العقد بعد تسوية الدفعات المتأخرة', 'The lease ends once late payments are settled') },
    { key: 'note', label: t('إضافة ملاحظة', 'Add a note'), onClick: () => setRan('note') },
  ];
  const steps = { label: t('خطوات العقد', 'Lease steps'), current: 1,
    names: [t('المستأجر', 'Tenant'), t('المبنى', 'Building'), t('الوحدة', 'Unit'), t('التفاصيل', 'Details'), t('المراجعة', 'Review')] };
  const close = () => { setOpen(false); setRan('close'); };
  const page = !open ? null
    : view === 'record' ? (
      <TaskPage title={t('عقد 1042', 'Lease 1042')} kind={t('عقد إيجار', 'Lease')} onClose={close}
        tags={[{ key: 'state', label: t('سارٍ', 'Active'), tone: 'success' }, { key: 'late', label: t('متأخر', 'Late'), tone: 'danger' }, { key: 'ejar', label: t('موثق في إيجار', 'On Ejar') }]}
        primary={{ label: t('اعتماد التجديد', 'Approve renewal'), onClick: () => setRan('approve') }}
        secondaryButton={{ label: t('تعديل', 'Edit'), onClick: () => setRan('edit') }} menu={menu}>
        <p className="task-preview__body">{t('تفاصيل العقد والدفعات.', 'The lease details and payments.')}</p>
      </TaskPage>
    ) : view === 'plain' ? (
      <TaskPage title={t('مصروف جديد', 'New cost')} onClose={close} primary={{ label: t('حفظ', 'Save'), onClick: () => setRan('save') }}>
        <Fields count={3} />
      </TaskPage>
    ) : (
      <TaskPage title={t('عقد جديد', 'New lease')} layout="form" onClose={close} steps={view === 'form' ? steps : undefined}
        primary={{ label: view === 'form' ? t('التالي', 'Next') : t('حفظ', 'Save'), onClick: () => setRan('save') }}
        secondaryButton={{ label: t('حفظ كمسودة', 'Save draft'), onClick: () => setRan('draft') }}>
        <Fields count={view === 'form' ? FIELDS.length : 4} groups={view === 'form' ? GROUPS.length : 1} />
      </TaskPage>
    );
  return (
    <div className={`standard-frame standard-frame--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(language)} data-ready="true">
      <main className="standard-frame__main" style={{ flex: 1 }}>
        {page}
        <output className="task-preview__ran" aria-live="polite">{ran}</output>
      </main>
    </div>
  );
}

document.documentElement.lang = language;
document.documentElement.dir = standardDirection(language);
createRoot(document.getElementById('root')!).render(<Preview />);
