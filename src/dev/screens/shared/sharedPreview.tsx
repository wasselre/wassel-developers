import React from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@/components/ui/standard/Button';
import { MoneyField, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ListControls } from '@/components/ui/standard/ListControls';
import { StandardFrame } from '@/components/ui/standard/StandardFrame';
import { standardDirection } from '@/components/ui/standard/language';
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
 *   ?lang=en                English
 */
const params = new URLSearchParams(window.location.search);
const view = (['fields', 'frame', 'bar'] as const).find((value) => value === params.get('view')) ?? 'fields';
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

function Preview() {
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(language);
    document.documentElement.lang = language;
  }, []);
  return (
    <div className="design-screens" dir={standardDirection(language)} lang={language} data-ready="true">
      {view === 'frame' ? <Frame /> : (
        <main className="design-screens__main">{view === 'fields' ? <Fields /> : <OwnBar />}</main>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
