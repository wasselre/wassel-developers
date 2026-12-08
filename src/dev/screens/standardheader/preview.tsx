import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { standardDirection } from '@/components/ui/standard/language';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { PmTop } from '@/pages/PropertyManagement/standardPm';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import '@/components/ui/standard/Frame.css';

if (!import.meta.env.DEV) throw new Error('Design standard page header preview is development-only.');

/*
 * The shared one-row page header (P13.S1, owner approved 7 Dec 2026) for scripts/product/rendered/standard-header.mjs.
 * No store data and no network.
 *   ?view=list    a list page: title and count, ⓘ, three views, refresh, main and secondary buttons, «إجراءات أخرى»
 *                 with a greyed item; a list with sortable money and date columns (P13.S5.1), then a long list, so the
 *                 phone's bottom bar is checked at the page's end
 *   ?view=unit    a page with a kind and three tags (one urgent), main button and «إجراءات أخرى»
 *   ?view=home    a home page: title, ⓘ, refresh and one main button, nothing else (no empty menu)
 *   ?view=today   the home page with a quiet note before the refresh icon (the moment of its read, as PM Today shows it);
 *                 on a phone the note is the ⓘ's last line. &note=long: a note too long for its place
 *   ?view=pm      the same list header through Property management's PmTop
 *   ?view=plain   none of the new parts: the header as every existing page draws it
 *   ?view=chips   a rent schedule whose status column holds long chips with their lateness («مسدد جزئياً متأخرة 5 أيام»),
 *                 and the same chip in two boxes too narrow for it (a block, and a flex row in a one-column grid), for
 *                 scripts/product/rendered/standard-chips.mjs (P11.1)
 *   ?lang=en      English
 */
const params = new URLSearchParams(window.location.search);
const view = (['list', 'unit', 'home', 'today', 'pm', 'plain', 'chips'] as const).find((value) => value === params.get('view')) ?? 'list';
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

const VIEWS = [
  { key: 'all', label: t('الكل', 'All') },
  { key: 'late', label: t('المتأخرة', 'Late') },
  { key: 'renewal', label: t('التجديد', 'Renewal') },
];

const LEASE_COLUMNS: DataColumn[] = [
  { key: 'lease', label: t('العقد', 'Lease'), kind: 'text', primary: true, phone: 'title' },
  // A heading long enough to break onto two lines in a squeezed column; the check squeezes it (P13.S5.1, RV-1).
  { key: 'rent', label: t('الإيجار السنوي (ريال)', 'Yearly rent (SAR)'), kind: 'money', phone: 'number' },
  { key: 'due', label: t('الاستحقاق', 'Due'), kind: 'date', phone: 'fact' },
];
const LEASE_ROWS: DataRow[] = [3, 1, 2].map((index) => ({ id: `lease-${index}`, lease: `${t('عقد', 'Lease')} ${1040 + index}`, rent: 30000 * index, due: `2026-12-0${index}` }));

const DAY = 86_400_000;
type DueState = { label: string; tone?: 'danger' | 'success' | 'sand' | 'quiet'; late?: number };
const SCHEDULE_COLUMNS: DataColumn[] = [
  { key: 'due', label: t('الاستحقاق', 'Due'), kind: 'date', primary: true, phone: 'title' },
  { key: 'amount', label: t('المبلغ (ريال)', 'Amount (SAR)'), kind: 'money', phone: 'number' },
  { key: 'paid', label: t('المدفوع (ريال)', 'Paid (SAR)'), kind: 'money', phone: 'fact' },
  { key: 'left', label: t('المتبقي (ريال)', 'Left (SAR)'), kind: 'money', phone: 'fact' },
  { key: 'state', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip' },
];
const SCHEDULE_STATES: DueState[] = [
  { label: t('مسدد', 'Paid'), tone: 'success' },
  { label: t('مسدد جزئياً', 'Part paid'), tone: 'danger', late: 5 * DAY },
  { label: t('غير مسدد', 'Unpaid'), tone: 'danger', late: 40 * DAY },
  { label: t('مسدد جزئياً', 'Part paid'), tone: 'sand' },
  { label: t('قادم', 'Upcoming'), tone: 'quiet' },
];
const SCHEDULE_ROWS: DataRow[] = SCHEDULE_STATES.map((state, index) => ({
  id: `due-${index}`, due: `2026-${String(index + 8).padStart(2, '0')}-01`, amount: 25000, paid: [25000, 10000, 0, 10000, 0][index], left: [0, 15000, 25000, 15000, 25000][index], state,
}));

/** P11.1: a rent schedule with long status chips, then the longest chip in a box narrower than it. */
function Chips() {
  return (
    <>
      <DataList rows={SCHEDULE_ROWS} columns={SCHEDULE_COLUMNS} />
      <div className="header-preview__narrow" style={{ width: 140, marginBlock: 16, padding: 8, background: 'var(--standard-white)' }}>
        <StatusChip tone="danger" late={5 * DAY}>{t('مسدد جزئياً', 'Part paid')}</StatusChip>
      </div>
      {/* The same chip in a flex row inside a one-column grid sized by its content (Marketing home's phone steps grew
          to 321 px at 320 when the chip could not shrink there). */}
      <div className="header-preview__narrow header-preview__narrow--grid" style={{ display: 'grid', gridTemplateColumns: '1fr', width: 140, padding: 8, background: 'var(--standard-white)' }}>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <StatusChip tone="danger" late={5 * DAY}>{t('مسدد جزئياً', 'Part paid')}</StatusChip>
        </span>
      </div>
      {/* A plain table that is not the shared DataList, one line per row in a box that scrolls, as Marketing's
          «آخر الواصلين من الإعلانات» (.app-table): its chips stay whole and the box scrolls (RV-CHIP-1). */}
      <div className="header-preview__table-box" style={{ width: 240, marginBlock: 16, overflowX: 'auto', background: 'var(--standard-white)' }}>
        <table style={{ whiteSpace: 'nowrap', borderCollapse: 'collapse' }}>
          <tbody>
            {[t('قُدّمت مهمة الاتصال المفتوحة', 'The open call task was moved up'), t('رقم تجربة — لا مهمة', 'Test number — no task')].map((text) => (
              <tr key={text}>
                <td style={{ padding: 8 }}>{t('عميل تجريبي', 'Sample client')}</td>
                <td style={{ padding: 8 }}><StatusChip tone="quiet">{text}</StatusChip></td>
                <td style={{ padding: 8 }}>{t('قبل ساعة', 'An hour ago')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Thirty rows, so the page scrolls and its last row can be checked clear of the phone's bottom bar. */
function Rows({ view }: { view: string }) {
  return (
    <ol className="header-preview__rows" style={{ display: 'grid', gap: 8, padding: 0, margin: 0, listStyle: 'none' }}>
      {Array.from({ length: 30 }, (_, index) => (
        <li key={index} style={{ padding: '12px 16px', background: 'var(--standard-white)', border: '1px solid var(--standard-border-20)', borderRadius: 8 }}>
          {t('عقد', 'Lease')} {1001 + index} · {VIEWS.find((item) => item.key === view)?.label}
        </li>
      ))}
    </ol>
  );
}

function Preview() {
  const phone = useNarrow();
  const [ran, setRan] = React.useState('');
  const [chosen, setChosen] = React.useState('all');
  const [busy, setBusy] = React.useState(false);
  const refresh = { busy, onClick: () => { setBusy(true); setRan('refresh'); window.setTimeout(() => setBusy(false), 400); } };
  const menu: ActionsMenuItem[] = [
    { key: 'export', label: t('تصدير', 'Export'), onClick: () => setRan('export') },
    { key: 'archive', label: t('أرشفة المنتهية', 'Archive ended'), onClick: () => setRan('archive'), disabledReason: t('لا عقود منتهية للأرشفة', 'No ended leases to archive') },
  ];
  const views = <ViewSwitch id="header-preview" panelId="header-preview-panel" label={t('عرض العقود', 'Lease views')} items={VIEWS} value={chosen} onChange={setChosen} />;
  const help = { topic: t('العقود', 'leases'), content: t('كل عقود الإيجار وحالة دفعاتها.', 'Every lease and the state of its payments.') };
  const primary = { label: t('عقد جديد', 'New lease'), onClick: () => setRan('new') };
  const secondaryButton = { label: t('استيراد', 'Import'), onClick: () => setRan('import') };
  const top = view === 'list'
    ? <PageTop phone={phone} title={t('العقود', 'Leases')} count={62} help={help} views={views} refresh={refresh} primary={primary} secondaryButton={secondaryButton} menu={menu} />
    : view === 'pm'
      ? <PmTop phone={phone} title={t('العقود', 'Leases')} count={62} help={help} views={views} refresh={refresh} primary={primary} secondaryButton={secondaryButton} menu={menu} />
      : view === 'chips'
        ? <PageTop phone={phone} title={t('جدول الدفعات', 'Rent schedule')} />
      : view === 'unit'
        ? <PageTop phone={phone} title={t('وحدة 12', 'Unit 12')} kind={t('وحدة', 'Unit')} refresh={refresh}
          tags={[{ key: 'let', label: t('مؤجرة', 'Let'), tone: 'success' }, { key: 'late', label: t('متأخرة', 'Late'), tone: 'danger' }, { key: 'furnished', label: t('مفروشة', 'Furnished') }]}
          primary={{ label: t('تسجيل دفعة', 'Record a payment'), onClick: () => setRan('pay') }} menu={menu} />
        : view === 'home' || view === 'today'
          ? <PageTop phone={phone} title={t('اليوم', 'Today')} help={{ topic: t('اليوم', 'today'), content: t('ما يحتاج عملك اليوم.', 'What needs you today.') }} refresh={refresh}
            note={view !== 'today' ? undefined : params.get('note') === 'long'
              ? t('كما في قراءة الثلاثاء 8 ديسمبر · 9:29 ص لكل المباني والوحدات والعقود السارية', 'As of the read of Tuesday 8 December · 9:29 am for every building, unit and live lease')
              : t('كما في الثلاثاء 8 ديسمبر · 9:29 ص', 'As of Tuesday 8 December · 9:29 am')}
            primary={{ label: t('طلب صيانة', 'Repair request'), onClick: () => setRan('repair') }} />
          : <PageTop phone={phone} title={t('العقود', 'Leases')} count={62} subtitle={t('كل عقود الإيجار', 'Every lease')}
            action={<button type="button" className="standard-button standard-button--main" onClick={() => setRan('new')}>{t('عقد جديد', 'New lease')}</button>} />;
  return (
    <div className={`standard-frame standard-frame--${phone ? 'phone' : 'computer'}`} dir={standardDirection(language)} data-ready="true">
      <main className="standard-frame__main" style={{ flex: 1, padding: phone ? 16 : 24 }}>
        {top}
        <div id="header-preview-panel" role={view === 'list' || view === 'pm' ? 'tabpanel' : undefined}
          aria-labelledby={view === 'list' || view === 'pm' ? viewSwitchTabId('header-preview', chosen) : undefined}>
          {(view === 'list' || view === 'pm') && <DataList rows={LEASE_ROWS} columns={LEASE_COLUMNS} />}
          {view === 'chips' ? <Chips /> : <Rows view={chosen} />}
        </div>
        <output className="header-preview__ran" aria-live="polite">{ran}</output>
      </main>
    </div>
  );
}

document.documentElement.lang = language;
document.documentElement.dir = standardDirection(language);
createRoot(document.getElementById('root')!).render(<Preview />);
