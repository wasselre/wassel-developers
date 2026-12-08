import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { TextField } from '@/components/ui/standard/Field';
import { standardDirection } from '@/components/ui/standard/language';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { useShellBarHeight } from '@/components/layout/shellBarHeight';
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
 *   ?view=slots       a person's record with the header's ⓘ, three views and the quiet refresh icon «تحديث» (P13.S7.1,
 *                     S1.6, S1.2), one tag, a main button and «إجراءات أخرى»
 *   ?view=long        a record under a stand-in for the app's top bar with its notices strip, whose name is Arabic in
 *                     both languages and whose main button's label is long: the header stays in view while it scrolls,
 *                     the name wraps inside the title and the label wraps in the phone's bottom bar
 *   ?lang=en          English
 */
const params = new URLSearchParams(window.location.search);
const view = (['record', 'form', 'short', 'plain', 'slots', 'long'] as const).find((value) => value === params.get('view')) ?? 'record';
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

const VIEWS: { key: string; ar: string; en: string; count?: number }[] = [
  { key: 'leases', ar: 'العقود', en: 'Leases', count: 2 }, { key: 'payments', ar: 'الدفعات', en: 'Payments', count: 14 }, { key: 'files', ar: 'المستندات', en: 'Files' },
];

/** A stand-in for the app's sticky top bar and its phone notices strip, publishing --shell-bar-h as Header.tsx does. */
function TopBar() {
  const publish = useShellBarHeight();
  return (
    <header ref={publish} className="task-preview__top-bar" style={{ position: 'sticky', top: 0, zIndex: 30, marginInline: -16, background: 'color-mix(in srgb, var(--standard-cream) 80%, transparent)', backdropFilter: 'blur(12px)' }}>
      <div style={{ height: 56 }} />
      <p className="task-preview__notice" style={{ margin: 0, padding: '0 16px 8px' }}>{t('خط واتساب متوقف', 'A WhatsApp line is down')}</p>
    </header>
  );
}

function Preview() {
  const narrow = useNarrow();
  const [ran, setRan] = React.useState('');
  const [open, setOpen] = React.useState(true);
  const [shown, setShown] = React.useState('leases');
  const [reading, setReading] = React.useState(false);
  // The refresh reads again for a moment, then says so; pressed again while it reads, it does nothing.
  const reload = () => { setReading(true); setRan((current) => current === 'refresh' ? 'refresh again' : 'refresh'); window.setTimeout(() => setReading(false), 600); };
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
    ) : view === 'slots' ? (
      <TaskPage title={t('أحمد سالم العتيبي', 'Ahmad Al-Otaibi')} kind={t('مستأجر', 'Tenant')} onClose={close}
        help={{ topic: t('ملف المستأجر', 'Tenant record'), content: <p>{t('عقود المستأجر ودفعاته ومستنداته في مكان واحد.', 'The tenant\'s leases, payments and files in one place.')}</p> }}
        tags={[{ key: 'late', label: t('متأخر', 'Late'), tone: 'danger' }]}
        views={<ViewSwitch id="person-views" panelId="person-view" label={t('عرض ملف المستأجر', 'Tenant record views')} value={shown} onChange={setShown}
          items={VIEWS.map((item) => ({ key: item.key, label: t(item.ar, item.en), count: item.count }))} />}
        refresh={{ onClick: reload, busy: reading }}
        primary={{ label: t('تسجيل دفعة', 'Record a payment'), onClick: () => setRan('pay') }}
        menu={[{ key: 'message', label: t('إرسال رسالة', 'Send a message'), onClick: () => setRan('message') }, menu[2]!]}>
        <div role="tabpanel" id="person-view" aria-labelledby={viewSwitchTabId('person-views', shown)} className="task-preview__view">
          {t(VIEWS.find((item) => item.key === shown)!.ar, VIEWS.find((item) => item.key === shown)!.en)}
        </div>
      </TaskPage>
    ) : view === 'long' ? (
      <TaskPage title="عبدالرحمن بن عبدالعزيز بن محمد الحربي العتيبي" kind={t('مستأجر', 'Tenant')} onClose={close}
        tags={[{ key: 'late', label: t('متأخر', 'Late'), tone: 'danger' }]}
        primary={{ label: t('إنشاء عقد الإيجار واعتماده للمستأجر', 'Create and approve the lease'), onClick: () => setRan('approve') }}
        menu={menu}>
        <Fields count={FIELDS.length} groups={GROUPS.length} />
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
        {view === 'long' && narrow && <TopBar />}
        {page}
        <output className="task-preview__ran" aria-live="polite">{ran}</output>
      </main>
    </div>
  );
}

document.documentElement.lang = language;
document.documentElement.dir = standardDirection(language);
createRoot(document.getElementById('root')!).render(<Preview />);
