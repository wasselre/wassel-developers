import React from 'react';
import { createRoot } from 'react-dom/client';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { standardDirection } from '@/components/ui/standard/language';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import '@/dev/designStandardScreensPreview.css';

if (!import.meta.env.DEV) throw new Error('Design standard controls preview is development-only.');

/*
 * The shared actions menu and the one filter row, for scripts/product/rendered/standard-controls.mjs. No store data and
 * no network.
 *   ?view=menu    a page title row with one main button and «إجراءات أخرى» (a greyed item with its reason, an item
 *                 that opens a pop-up), and a row menu inside a table box that cuts off its own overflow
 *   ?view=list    a list with five views, three quick chips, «المزيد من التصفية» and a sheet filter
 *   ?view=many    the same list with many quick chips, for the phone's three-line fallback
 *   ?lang=en      English
 */
const params = new URLSearchParams(window.location.search);
const view = (['menu', 'list', 'many'] as const).find((value) => value === params.get('view')) ?? 'menu';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const isAr = language === 'ar';
const t = (ar: string, en: string) => (isAr ? ar : en);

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

function MenuView() {
  const [ran, setRan] = React.useState('');
  const [noteOpen, setNoteOpen] = React.useState(false);
  const [note, setNote] = React.useState('');
  const pageItems: ActionsMenuItem[] = [
    { key: 'statement', label: t('كشف حساب', 'Statement'), onClick: () => setRan('statement') },
    { key: 'end', label: t('إنهاء العقد', 'End the lease'), onClick: () => setRan('end'), disabledReason: t('يُنهى العقد بعد تسوية الدفعات المتأخرة', 'The lease ends once late payments are settled') },
    { key: 'note', label: t('إضافة ملاحظة', 'Add a note'), onClick: () => setNoteOpen(true) },
    { key: 'renew', label: t('تجديد العقد', 'Renew the lease'), onClick: () => setRan('renew') },
  ];
  const rowItems = (code: string): ActionsMenuItem[] => [
    { key: 'receipt', label: t('تسجيل دفعة', 'Record a payment'), onClick: () => setRan(`receipt ${code}`) },
    { key: 'remind', label: t('إرسال تذكير', 'Send a reminder'), onClick: () => setRan(`remind ${code}`), disabledReason: t('لا يوجد رقم جوال للمستأجر', 'The tenant has no mobile number') },
  ];
  return (
    <>
      <div className="preview-controls__top">
        <h1>{t('عقد 1042', 'Lease 1042')}</h1>
        <div className="preview-controls__actions">
          <Button tone="main" onClick={() => setRan('main')}>{t('تسجيل دفعة', 'Record a payment')}</Button>
          <ActionsMenu items={pageItems} />
        </div>
      </div>
      <p className="preview-controls__ran" role="status" data-ran={ran}>{ran ? t(`نُفّذ: ${ran}`, `Ran: ${ran}`) : t('لم يُنفّذ شيء بعد', 'Nothing ran yet')}</p>
      <div className="preview-controls__table-box" data-clipping-box>
        <table className="preview-controls__table">
          <thead><tr><th>{t('العقد', 'Lease')}</th><th>{t('المستأجر', 'Tenant')}</th><th>{t('إجراءات', 'Actions')}</th></tr></thead>
          <tbody>
            {['1042', '1043'].map((code) => (
              <tr key={code}>
                <td>{code}</td>
                <td>{t('مستأجر تجريبي', 'Sample tenant')}</td>
                <td><ActionsMenu items={rowItems(code)} ariaLabel={t(`إجراءات أخرى لعقد ${code}`, `More actions for lease ${code}`)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Overlay open={noteOpen} onClose={() => setNoteOpen(false)} title={t('إضافة ملاحظة', 'Add a note')}
        primary={{ label: t('حفظ الملاحظة', 'Save the note'), onClick: () => { setRan(`note ${note}`); setNoteOpen(false); } }}>
        <TextField label={t('نص الملاحظة', 'Note')} value={note} onChange={setNote} />
      </Overlay>
    </>
  );
}

interface Row { name: string; status: 'late' | 'due' | 'paid' | 'vacant' | 'ended'; visit: boolean; partial: boolean; owner: string }
const ROWS: Row[] = Array.from({ length: 24 }, (_, index) => ({
  name: `${isAr ? 'وحدة' : 'Unit'} ${101 + index}`,
  status: (['late', 'due', 'paid', 'vacant', 'ended'] as const)[index % 5]!,
  visit: index % 3 === 0,
  partial: index % 4 === 0,
  owner: index % 2 ? 'a' : 'b',
}));

function ListView({ many }: { many: boolean }) {
  const [activeView, setView] = React.useState('all');
  const [search, setSearch] = React.useState('');
  const [filters, setFilters] = React.useState<string[]>([]);
  const [owner, setOwner] = React.useState('');
  const views = [
    { key: 'all', label: t('الكل', 'All'), count: ROWS.length },
    { key: 'late', label: t('متأخرة', 'Late'), count: ROWS.filter((row) => row.status === 'late').length },
    { key: 'due', label: t('مستحقة', 'Due'), count: ROWS.filter((row) => row.status === 'due').length },
    { key: 'vacant', label: t('شاغرة', 'Vacant'), count: ROWS.filter((row) => row.status === 'vacant').length },
    { key: 'ended', label: t('منتهية', 'Ended'), count: 0 },
  ];
  const quick = [
    { key: 'visit', label: t('لديه زيارة', 'Has a visit') },
    { key: 'partial', label: t('دفعة جزئية', 'Part paid') },
    { key: 'paid', label: t('مدفوعة', 'Paid') },
    ...(many ? ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح'].map((letter, index) => ({ key: `extra-${index}`, label: t(`مجموعة ${letter}`, `Group ${index + 1}`) })) : []),
  ];
  const extra: ActiveFilter[] = owner ? [{ key: 'owner', label: t('المالك: مالك تجريبي', 'Owner: Sample owner'), onRemove: () => setOwner('') }] : [];
  const shown = ROWS.filter((row) => (activeView === 'all' || row.status === activeView)
    && (!search.trim() || row.name.includes(search.trim()))
    && (!filters.includes('visit') || row.visit)
    && (!filters.includes('partial') || row.partial)
    && (!filters.includes('paid') || row.status === 'paid')
    && (!owner || row.owner === owner));
  return (
    <>
      <div className="preview-controls__top">
        <h1>{t('الوحدات', 'Units')} <span>{ROWS.length}</span></h1>
        <div className="preview-controls__actions">
          <Button tone="main" onClick={() => undefined}>{t('إضافة وحدة', 'Add a unit')}</Button>
          <ActionsMenu items={[{ key: 'import', label: t('استيراد', 'Import'), onClick: () => undefined }, { key: 'export', label: t('تصدير', 'Export'), onClick: () => undefined }]} />
        </div>
      </div>
      <ListControls
        views={views}
        activeView={activeView}
        onViewChange={setView}
        search={search}
        onSearchChange={setSearch}
        searchLabel={t('بحث في الوحدات', 'Search the units')}
        quickFilters={quick}
        activeFilters={filters}
        onActiveFiltersChange={setFilters}
        extraFilters={extra}
        moreFilters={(
          <div className="preview-controls__sheet">
            <Button tone="secondary" onClick={() => setOwner('a')}>{t('المالك: مالك تجريبي', 'Owner: Sample owner')}</Button>
          </div>
        )}
        resultCount={shown.length}
        onClearFilters={() => { setSearch(''); setFilters([]); setOwner(''); }}
      />
      <ul className="preview-controls__rows" data-rows={shown.length}>
        {shown.map((row) => <li key={row.name}>{row.name}</li>)}
      </ul>
    </>
  );
}

function Preview() {
  const narrow = useNarrow();
  React.useEffect(() => { document.documentElement.lang = language; document.documentElement.dir = standardDirection(language); }, []);
  return (
    <div className={`design-screens design-screens--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(language)} data-ready="true">
      <main className="design-screens__main">
        {view === 'menu' ? <MenuView /> : <ListView many={view === 'many'} />}
      </main>
      <style>{`
        .preview-controls__top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
        .preview-controls__top h1 { margin: 0; font-size: 28px; }
        .preview-controls__actions { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
        .preview-controls__ran { margin: 0 0 16px; color: var(--standard-earth); font-size: 16px; }
        .preview-controls__table-box { overflow: auto; max-width: 100%; border: 1px solid var(--standard-border-14); border-radius: 16px; background: var(--standard-white); }
        .preview-controls__table { width: 100%; border-collapse: collapse; font-size: 16px; }
        .preview-controls__table th, .preview-controls__table td { padding: 8px 12px; text-align: start; border-bottom: 1px solid var(--standard-divider-10); }
        .preview-controls__rows { margin: 16px 0 0; padding: 0; list-style: none; display: grid; gap: 4px; }
        .preview-controls__rows li { padding: 8px 12px; background: var(--standard-white); border: 1px solid var(--standard-border-14); border-radius: 12px; }
        .preview-controls__sheet { display: grid; gap: 8px; }
      `}</style>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
