import React from 'react';
import { createRoot } from 'react-dom/client';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { BoardCard, CardBoard } from '@/components/ui/standard/CardBoard';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PersonPicker } from '@/components/ui/standard/PersonPicker';
import { ShortList } from '@/components/ui/standard/ShortList';
import { StageStrip, type StageStripStep } from '@/components/ui/standard/StageBar';
import { TextField } from '@/components/ui/standard/Field';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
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
 *   ?view=figures P13 (owner approved 7 Dec 2026): a title row with a compact view switch, one main button and an actions
 *                 menu with nothing in it (so it must not show); key-figure boxes that filter the list, one row of search
 *                 and chips; the other view shows plain boxes (a date, a hint, a status)
 *   ?view=cards   P13 (owner approved 7 Dec 2026): a record title with its ⓘ (P13.S7.1); side cards with short lists, one
 *                 opening the rest in place, one opening the full list (P13.S4.3); empty cards as one quiet line with
 *                 their first action, one greyed with its reason (P13.S4.5)
 *   ?view=rows    P13.S9.4: a list of buildings, each with a name, its rent, three facts and a status tag; one late with
 *                 its reason, one with a row action, one with a name and fact too long for one line. On a phone each is
 *                 a compact card of two lines (three for the long one); on a computer a table
 *   ?view=people  the board's person choice (PersonPicker): a team of four (buttons on a computer) and one of eleven (a
 *                 search picker with recent choices first on a computer); one swiping row of chips each on a phone;
 *                 &person=p11 opens the team of eleven on its last person
 *   ?view=board   the shared card board (CardBoard, moved from Property management on 14 Dec 2026): a client's
 *                 full-width next step, then cards of every size, one empty (one quiet line), one whose list grows with
 *                 «إضافة سطر» and shrinks back
 *   ?lang=en      English
 */
const params = new URLSearchParams(window.location.search);
const view = (['menu', 'list', 'many', 'figures', 'cards', 'rows', 'board', 'people'] as const).find((value) => value === params.get('view')) ?? 'menu';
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
// The people view keeps recent choices, which belong to a signed-in person: a preview one, on this device only.
useAppStore.setState((view === 'people' ? { language, authUid: 'preview-person' } : { language }) as never);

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
    // The long-row sample shows its total nowhere else (no title or «الكل» count), so its count stays in view.
    { key: 'all', label: t('الكل', 'All'), count: many ? undefined : ROWS.length },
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
        <h1>{t('الوحدات', 'Units')}{!many && <> <span>{ROWS.length}</span></>}</h1>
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
        totalShownElsewhere={!many}
        // UI-P13M-7: this sample opts into the computer fold (checkComputerViews); lists keep every view by default.
        fitViews
        onClearFilters={() => { setSearch(''); setFilters([]); setOwner(''); }}
      />
      <ul className="preview-controls__rows" data-rows={shown.length}>
        {shown.map((row) => <li key={row.name}>{row.name}</li>)}
      </ul>
    </>
  );
}

function FiguresView() {
  // Owner rule 4: property lists open on buildings.
  const [place, setPlace] = React.useState('buildings');
  const [box, setBox] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [filters, setFilters] = React.useState<string[]>([]);
  const [owner, setOwner] = React.useState('');
  const count = (status: Row['status']) => ROWS.filter((row) => row.status === status).length;
  const shown = ROWS.filter((row) => (!box || row.status === box)
    && (!search.trim() || row.name.includes(search.trim()))
    && (!filters.includes('visit') || row.visit)
    && (!filters.includes('partial') || row.partial)
    && (!filters.includes('paid') || row.status === 'paid')
    && (!owner || row.owner === owner));
  return (
    <>
      <div className="preview-controls__top">
        <div className="preview-controls__title">
          <h1>{t('الأملاك', 'Properties')}</h1>
          <ViewSwitch
            id="preview-place"
            panelId="preview-place-panel"
            label={t('عرض الأملاك', 'Property view')}
            items={[{ key: 'buildings', label: t('المباني', 'Buildings') }, { key: 'units', label: t('كل الوحدات', 'All units'), count: ROWS.length }]}
            value={place}
            onChange={setPlace}
          />
        </div>
        <div className="preview-controls__actions">
          <Button tone="main" onClick={() => undefined}>{t('إضافة وحدة', 'Add a unit')}</Button>
          <ActionsMenu items={[]} />
        </div>
      </div>
      <div id="preview-place-panel" role="tabpanel" aria-labelledby={viewSwitchTabId('preview-place', place)}>
        {place === 'units' ? (
          <>
            <KeyFigures
              className="preview-controls__figures"
              label={t('أرقام الوحدات', 'Unit figures')}
              items={[
                // An amount box: pressed, it leaves the count in view, since nothing else says how many rows match.
                { key: 'late', label: t('متأخرة (ر.س)', 'Late (SAR)'), value: '74,400', tone: 'danger', hint: t('منذ أكثر من 30 يومًا', 'Over 30 days') },
                { key: 'due', label: t('مستحقة', 'Due'), value: count('due') },
                { key: 'vacant', label: t('شاغرة', 'Vacant'), value: count('vacant') },
                { key: 'ended', label: t('منتهية', 'Ended'), value: count('ended') },
              ]}
              selected={box}
              onSelect={(key) => setBox((current) => (current === key ? null : key))}
            />
            <ListControls
              search={search}
              onSearchChange={setSearch}
              searchLabel={t('بحث في الوحدات', 'Search the units')}
              quickFilters={[
                { key: 'visit', label: t('لديه زيارة', 'Has a visit') },
                { key: 'partial', label: t('دفعة جزئية', 'Part paid') },
                { key: 'paid', label: t('مدفوعة', 'Paid') },
              ]}
              activeFilters={filters}
              onActiveFiltersChange={setFilters}
              outsideFiltersOn={box ? 1 : 0}
              outsideFigureIsCount={box !== 'late'}
              totalShownElsewhere
              extraFilters={owner ? [{ key: 'owner', label: t('المالك: مالك تجريبي', 'Owner: Sample owner'), onRemove: () => setOwner('') }] : []}
              moreFilters={(
                <div className="preview-controls__sheet">
                  <Button tone="secondary" onClick={() => setOwner('a')}>{t('المالك: مالك تجريبي', 'Owner: Sample owner')}</Button>
                </div>
              )}
              resultCount={shown.length}
              onClearFilters={() => { setSearch(''); setFilters([]); setOwner(''); setBox(null); }}
            />
            <ul className="preview-controls__rows" data-rows={shown.length}>
              {shown.map((row) => <li key={row.name}>{row.name}</li>)}
            </ul>
          </>
        ) : (
          <KeyFigures
            className="preview-controls__figures"
            label={t('أرقام المباني', 'Building figures')}
            items={[
              // A box that counts another list's rows opens that list, with a chevron, and never filters (gap G1).
              { key: 'units', label: t('الوحدات', 'Units'), value: 24, onOpen: () => setPlace('units'), openLabel: t('عرض كل الوحدات', 'Show all units') },
              { key: 'close', label: t('آخر إقفال', 'Last close'), value: t('30 نوفمبر', '30 Nov'), hint: t('من عام 2026', 'Of 2026') },
              { key: 'state', label: t('حالة الإقفال', 'Close'), value: t('بانتظار اعتماد المالك', 'Waiting for the owner') },
            ]}
          />
        )}
      </div>
    </>
  );
}

function CardsView() {
  const [ran, setRan] = React.useState('');
  const papers = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: t(`ورقة ${index + 1}`, `Paper ${index + 1}`) }));
  const history = Array.from({ length: 5 }, (_, index) => ({ id: `h${index + 1}`, name: t(`حدث ${index + 1}`, `Event ${index + 1}`) }));
  // P13.S4.6: a lease's stages as one compact box. A done stage still holds a lost command's check; later stages keep
  // their action, greyed with its reason, and say what they wait for.
  const stages: StageStripStep[] = [
    { key: 'draft', name: t('مسودة', 'Draft'), status: t('النسخة 2 معتمدة', 'Version 2 approved'),
      action: <Button tone="secondary" onClick={() => setRan('check')}>{t('التحقق من الإجراء السابق: اعتماد النسخة', 'Check the earlier action: approve the version')}</Button> },
    { key: 'approved', name: t('معتمد', 'Approved'), status: <span>{t('رقم إيجار', 'Ejar number')} <bdi>10428812</bdi></span> },
    { key: 'active', name: t('ساري', 'Active'), status: t('يبدأ 1 يناير 2027', 'Starts 1 January 2027'),
      action: <Button tone="main" onClick={() => setRan('move-in')}>{t('تسجيل الاستلام', 'Record move-in')}</Button> },
    { key: 'moveout', name: t('الإخلاء', 'Move-out'), waiting: t('ينتهي العقد في 31 ديسمبر 2027.', 'The lease ends on 31 December 2027.'),
      action: <Button tone="secondary" onClick={() => setRan('move-out')} disabledReason={t('بعد انتهاء العقد', 'After the lease ends')}>{t('تسجيل الخروج', 'Record move-out')}</Button> },
    { key: 'settlement', name: t('التسوية', 'Settlement'),
      action: <Button tone="secondary" onClick={() => setRan('inspect')} disabledReason={t('بعد تسجيل الخروج', 'After the move-out')}>{t('فحص التسليم', 'Move-out inspection')}</Button> },
  ];
  return (
    <>
      <div className="preview-controls__top">
        <div className="preview-controls__title">
          <h1>{t('عقد 1042', 'Lease 1042')}</h1>
          <HelpButton topic={t('عقد الإيجار', 'The lease')}>
            <p>{t('يجمع العقد الإيجار والدفعات والأوراق. تُسجّل الدفعة من زر «تسجيل دفعة».', 'The lease holds the rent, the payments and the papers. Record a payment with «Record a payment».')}</p>
          </HelpButton>
        </div>
      </div>
      <p className="preview-controls__ran" role="status" data-ran={ran}>{ran ? t(`نُفّذ: ${ran}`, `Ran: ${ran}`) : t('لم يُنفّذ شيء بعد', 'Nothing ran yet')}</p>
      <section className="preview-controls__stages" data-card="stages">
        <StageStrip compact label={t('مراحل العقد', 'Lease stages')} current={2} steps={stages} />
      </section>
      <div className="preview-controls__cards">
        <section className="preview-controls__card" data-card="papers">
          <h2>{t('الأوراق', 'Papers')}</h2>
          <ShortList label={t('الأوراق', 'Papers')} items={papers} itemKey={(row) => row.id} renderItem={(row) => <span>{row.name}</span>} />
        </section>
        <section className="preview-controls__card" data-card="history">
          <h2>{t('السجل', 'History')}</h2>
          <ShortList label={t('السجل', 'History')} items={history} total={23} itemKey={(row) => row.id} renderItem={(row) => <span>{row.name}</span>}
            all={{ href: '/history', onNavigate: (href) => setRan(`all ${href}`) }} />
        </section>
        <section className="preview-controls__card" data-card="repairs">
          <h2>{t('الصيانة', 'Repairs')}</h2>
          <EmptyLine message={t('لا توجد صيانة مفتوحة', 'No open repairs')} action={{ label: t('طلب صيانة', 'Request a repair'), onClick: () => setRan('repair') }} />
        </section>
        <section className="preview-controls__card" data-card="payments">
          <h2>{t('المدفوعات', 'Payments')}</h2>
          <EmptyLine message={t('لا توجد دفعات', 'No payments')} action={{ label: t('تسجيل دفعة', 'Record a payment'), onClick: () => setRan('payment'), disabledReason: t('يبدأ التحصيل بعد اعتماد العقد', 'Collection starts once the lease is approved') }} />
        </section>
      </div>
    </>
  );
}

function RowsView() {
  const [ran, setRan] = React.useState('');
  const columns: DataColumn[] = [
    { key: 'name', label: t('المبنى', 'Building'), kind: 'text', primary: true, phone: 'title' },
    // A key value of two lines (an amount and what was paid of it, as Collections draws it) next to a name with a unit code.
    { key: 'rent', label: t('الإيجار الشهري', 'Monthly rent'), kind: 'money', phone: 'number',
      render: (row) => <>{Number(row.rent).toLocaleString('en-US')}{row.paid ? <span style={{ display: 'block', fontSize: 14 }}>{String(row.paid)}</span> : null}</> },
    { key: 'units', label: t('الوحدات', 'Units'), kind: 'number', phone: 'fact' },
    { key: 'due', label: t('الاستحقاق', 'Due'), kind: 'text', phone: 'fact' },
    { key: 'owner', label: t('المالك', 'Owner'), kind: 'text', phone: 'fact' },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip' },
  ];
  const rows: DataRow[] = [
    { id: 'palm', name: t('برج النخيل', 'Palm Tower'), rent: 45000, units: 12, due: t('1 ديسمبر', '1 Dec'), owner: t('سارة', 'Sara'), status: { label: t('سارٍ', 'Live'), tone: 'success' } },
    { id: 'jasmine', name: t('عمارة الياسمين', 'Jasmine Block'), rent: 8000, units: 4, due: t('20 نوفمبر', '20 Nov'), owner: t('خالد', 'Khalid'), status: { label: t('متأخر', 'Late'), tone: 'danger' } },
    { id: 'long', name: t('مبنى بحي الملقا الشمالي على طريق الملك فهد، الرياض', 'Building in North Al Malqa on King Fahd Road, Riyadh'), rent: 120000, units: 36, due: t('15 يناير 2027', '15 Jan 2027'), owner: t('شركة الأملاك المتحدة للاستثمار العقاري', 'United Property Investment Company'), status: { label: t('بانتظار التوقيع', 'Awaiting signature'), tone: 'sand' } },
    { id: 'code', name: t('سارة القحطاني · وحدة A-12', 'Sara Al-Qahtani · unit A-12'), rent: 200000, paid: t('سُدّد 100,000.00 ر.س من 300,000.00 ر.س', 'Paid SAR 100,000.00 of SAR 300,000.00'), units: 1, due: t('5 ديسمبر', '5 Dec'), owner: t('سارة', 'Sara'), status: { label: t('سارٍ', 'Live'), tone: 'success' } },
  ];
  return (
    <>
      <h1 style={{ margin: '0 0 16px', fontSize: 28 }}>{t('المباني', 'Buildings')}</h1>
      <p className="preview-controls__ran" aria-live="polite">{ran}</p>
      <DataList rows={rows} columns={columns} onOpen={(row) => setRan(`open ${String(row.id)}`)}
        lateReason={(row) => (row.id === 'jasmine' ? t('متأخر 12 يوماً', '12 days late') : undefined)}
        rowActions={(row) => (row.id === 'jasmine' ? [{ key: 'pay', label: t('تسجيل دفعة', 'Record a payment'), onClick: () => setRan('pay jasmine') }] : [])} />
    </>
  );
}

const TEAM = isAr
  ? ['سارة القحطاني', 'خالد العتيبي', 'نورة الشهري', 'فهد الدوسري', 'ريم الحربي', 'عبدالله الزهراني', 'منى السبيعي', 'ماجد الغامدي', 'هند المطيري', 'تركي العنزي', 'لمى الشمري']
  : ['Sara Al-Qahtani', 'Khalid Al-Otaibi', 'Noura Al-Shehri', 'Fahad Al-Dosari', 'Reem Al-Harbi', 'Abdullah Al-Zahrani', 'Mona Al-Subaie', 'Majed Al-Ghamdi', 'Hind Al-Mutairi', 'Turki Al-Anazi', 'Lama Al-Shammari'];

function PeopleView({ phone }: { phone: boolean }) {
  const team = TEAM.map((name, index) => ({ id: `p${index + 1}`, name }));
  const everyone = t('كل من في نطاقي', 'Everyone in my view');
  const [few, setFew] = React.useState<string | null>(null);
  const [many, setMany] = React.useState<string | null>(params.get('person'));
  const name = (id: string | null) => (id ? team.find((person) => person.id === id)?.name : everyone);
  return (
    <>
      <h1 style={{ margin: '0 0 16px', fontSize: 28 }}>{t('لوحة الفريق', 'Team board')}</h1>
      <section className="preview-controls__card preview-controls__people" data-board="few">
        <h2>{t('فريق من أربعة', 'A team of four')}</h2>
        <PersonPicker label={t('الموظف', 'Salesperson')} people={team.slice(0, 4)} everyone={everyone} value={few} onChange={setFew} phone={phone} />
        <p className="preview-controls__ran" data-chosen={few ?? 'everyone'}>{t('يعرض: ', 'Showing: ')}{name(few)}</p>
      </section>
      <section className="preview-controls__card preview-controls__people" data-board="many">
        <h2>{t('فريق من أحد عشر', 'A team of eleven')}</h2>
        <PersonPicker label={t('الموظف', 'Salesperson')} people={team} everyone={everyone} value={many} onChange={setMany} phone={phone} recentKey="preview-board-person" />
        <p className="preview-controls__ran" data-chosen={many ?? 'everyone'}>{t('يعرض: ', 'Showing: ')}{name(many)}</p>
      </section>
    </>
  );
}

function BoardView() {
  const [extra, setExtra] = React.useState(0);
  const lines = (count: number, what: string) => Array.from({ length: count }, (_, index) => <li key={index}>{what} {index + 1}</li>);
  const facts: Array<[string, string]> = [[t('الجوال', 'Mobile'), '0501234567'], [t('المصدر', 'Source'), t('إعلان', 'Ad')], [t('المرحلة', 'Stage'), t('زيارة', 'Visit')], [t('الموظف', 'Owner'), t('سارة', 'Sara')]];
  return (
    <>
      <h1 style={{ margin: '0 0 16px', fontSize: 28 }}>{t('سارة القحطاني', 'Sara Al-Qahtani')}</h1>
      <CardBoard>
        <BoardCard title={t('الخطوة التالية', 'Next step')}>
          <p style={{ margin: 0 }}>{t('اتصل بها اليوم لتأكيد موعد الزيارة.', 'Call her today to confirm the visit.')}</p>
        </BoardCard>
        <BoardCard title={t('العميل', 'Client')} size="small">
          <dl className="preview-controls__facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
        </BoardCard>
        <BoardCard title={t('المتابعات', 'Follow-ups')} size="wide"
          actions={<span className="preview-controls__actions"><Button tone="secondary" onClick={() => setExtra((count) => count + 4)}>{t('إضافة سطر', 'Add a line')}</Button>
            {extra > 0 && <Button tone="secondary" onClick={() => setExtra(0)}>{t('إخفاء الإضافات', 'Hide the added')}</Button>}</span>}>
          <ul className="preview-controls__rows">{lines(5 + extra, t('متابعة', 'Follow-up'))}</ul>
        </BoardCard>
        <BoardCard title={t('الوثائق', 'Documents')} size="small">
          <p style={{ margin: 0 }}>{t('لا وثائق بعد.', 'No papers yet.')}</p>
        </BoardCard>
        <BoardCard title={t('الدفعات', 'Payments')} size="medium">
          <ul className="preview-controls__rows">{lines(3, t('دفعة', 'Payment'))}</ul>
        </BoardCard>
        <BoardCard title={t('الملاحظات', 'Notes')} size="medium">
          <p style={{ margin: 0 }}>{t('يفضّل التواصل مساءً، ويسأل عن وحدات بثلاث غرف قريبة من المدارس.', 'Prefers evening calls and asks about three-room units near schools.')}</p>
        </BoardCard>
      </CardBoard>
    </>
  );
}

function Preview() {
  const narrow = useNarrow();
  React.useEffect(() => { document.documentElement.lang = language; document.documentElement.dir = standardDirection(language); }, []);
  return (
    <div className={`design-screens design-screens--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(language)} data-ready="true">
      <main className="design-screens__main">
        {view === 'board' ? <BoardView /> : view === 'people' ? <PeopleView phone={narrow} /> : view === 'menu' ? <MenuView /> : view === 'figures' ? <FiguresView /> : view === 'cards' ? <CardsView /> : view === 'rows' ? <RowsView /> : <ListView many={view === 'many'} />}
      </main>
      <style>{`
        .preview-controls__top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
        .preview-controls__top h1 { margin: 0; font-size: 28px; }
        .preview-controls__title { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; min-width: 0; }
        .preview-controls__figures { margin-bottom: 16px; }
        /* Side cards at the width of a record page's side column (a third of a 1366 px page, P13.K1). */
        /* The stages box at the width of a record page's main column (two thirds of a 1366 px page, P13.K1). */
        .preview-controls__stages { max-width: min(860px, 100%); margin-bottom: 16px; }
        .preview-controls__cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr)); gap: 16px; }
        .preview-controls__card { padding: 16px; border: 1px solid var(--standard-border-14); border-radius: 16px; background: var(--standard-white); }
        .preview-controls__card h2 { margin: 0 0 8px; font-size: 18px; }
        .preview-controls__actions { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
        .preview-controls__ran { margin: 0 0 16px; color: var(--standard-earth); font-size: 16px; }
        .preview-controls__table-box { overflow: auto; max-width: 100%; border: 1px solid var(--standard-border-14); border-radius: 16px; background: var(--standard-white); }
        .preview-controls__table { width: 100%; border-collapse: collapse; font-size: 16px; }
        .preview-controls__table th, .preview-controls__table td { padding: 8px 12px; text-align: start; border-bottom: 1px solid var(--standard-divider-10); }
        .preview-controls__rows { margin: 16px 0 0; padding: 0; list-style: none; display: grid; gap: 4px; }
        .preview-controls__rows li { padding: 8px 12px; background: var(--standard-white); border: 1px solid var(--standard-border-14); border-radius: 12px; }
        .preview-controls__sheet { display: grid; gap: 8px; }
        .preview-controls__facts { display: grid; gap: 12px 16px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 8rem), 1fr)); margin: 0; }
        .preview-controls__facts dt { color: var(--standard-earth); font-size: 14px; }
        .preview-controls__facts dd { margin: 0; }
        .preview-controls__people { display: grid; gap: 12px; margin-bottom: 16px; min-width: 0; }
        .preview-controls__people .preview-controls__ran { margin: 0; }
      `}</style>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
