import { ProcMoneyField } from './ProcMoneyField';
/**
 * Procurement → «الحزم والعروض»: approved requests grouped under one scope, each supplier's quote
 * as received beside the adjusted comparison, and the award recommendation. A new scope version
 * or a revised quote voids the award made on the earlier one.
 *
 * On the design standard: the list is L1 (title with count, the «عرض المغلقة» chip, cards on a phone and a table on a
 * computer); a package opens as its record (L2) with one main button for its next step; the package form and a
 * supplier's quote are form pages (L4: more than six boxes, P3.7); an adjustment, a recommendation and every reason
 * open as a sheet (L5); approving an award asks first (P3.2). The comparison is a table that scrolls inside its own
 * box on a computer (P10.3) and one card per quote on a phone (P10.1). The open package and the package form are kept
 * in the URL with the chip (F5).
 */
import { useContext, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FormRow, StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ProcApiContext, procRequestKey, type ComparedQuote, type ProcPackage, type ProcRequest } from '@/lib/procurement/api';
import { AWARD_STATUS, AWARD_VOID, PACKAGE_STATUS, QUOTE_STATUS, TRADE_STATUS, VAT_BASIS, changeArrow, personName, supplierName, word } from '@/lib/procurement/labels';
import {
  ActionFailure, AmountShort, Card, Chip, Code, Day, Facts, HistoryButton, LoadFailure, Money, Note, OffNote, OneFile, PhoneBack, PhoneBottom, ProcFiles,
  QtyUnit, ReasonSheet, asciiNumber, cameFrom, procMoney, riyadhToday, useConfirmed, useFocusTitle, useKeepScroll, useProcAction, useProcData, useProcWords, writeParams,
} from './standardParts';

interface PackageRow extends DataRow { k: ProcPackage }

/** «طلب معتمد واحد بانتظار حزمة» / "1 approved request is waiting for a package", with Arabic's own number words. */
function readyWords(n: number, isAr: boolean): string {
  if (!isAr) return n === 1 ? '1 approved request is waiting for a package.' : `${n} approved requests are waiting for a package.`;
  if (n === 1) return 'طلب معتمد واحد بانتظار حزمة.';
  if (n === 2) return 'طلبان معتمدان بانتظار حزمة.';
  return n <= 10 ? `${n} طلبات معتمدة بانتظار حزمة.` : `${n} طلباً معتمداً بانتظار حزمة.`;
}
type ReadyRequest = Pick<ProcRequest, 'id' | 'number' | 'title' | 'project' | 'cost_code'>;

export default function PackagesPage() {
  const { t, isAr, dir } = useProcWords();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const list = useListState('proc-packages', { extras: ['open', 'form'], pageSize: 50 });
  const closed = list.filters.includes('closed');
  const loaded = useProcData((api) => api.packages({ closed }), [closed]);
  const data = loaded.data;
  const open = list.extras.open ?? '';
  const form = list.extras.form ?? '';
  // The form opens only for those who may make a package, as the old button did, even from a typed address.
  const creating = form === 'new' && Boolean(data?.can.create);
  const showingList = !open && !creating;
  const rememberScroll = useKeepScroll(showingList);
  const go = (next: { open?: string; form?: string }, mode: 'push' | 'replace' | 'set') => {
    const o = next.open ?? '';
    const f = next.form ?? '';
    if (mode !== 'set') writeParams({ 'proc-packages-x-open': o, 'proc-packages-x-form': f }, mode);
    list.setExtra('open', o);
    list.setExtra('form', f);
  };
  const back = (fallback: { open?: string; form?: string }) => {
    if (cameFrom({ 'proc-packages-x-open': fallback.open ?? '', 'proc-packages-x-form': fallback.form ?? '' })) window.history.back();
    else go(fallback, 'set');
  };
  const toList = () => back({});
  const openPackage = (id: string) => { rememberScroll(); go({ open: id }, 'push'); };
  const newPackage = () => { rememberScroll(); go({ form: 'new' }, 'push'); };

  const status: ScreenStatus = !data ? (loaded.error ? 'failed' : 'loading') : data.packages.length === 0 && !closed && data.ready_requests.length === 0 ? 'empty' : 'ready';
  const rows: PackageRow[] = (data?.packages ?? []).map((k) => ({ id: k.id, k }));
  const columns: DataColumn<PackageRow>[] = [
    { key: 'package', label: t('الحزمة', 'Package'), kind: 'text', primary: true, phone: 'title', value: ({ k }) => `${k.number} ${k.title}`,
      render: ({ k }) => <span className="flex flex-col items-start gap-1"><Num className="text-sm font-bold text-brand-earth">{k.number}</Num><span className="break-words">{k.title}</span></span> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: ({ k }) => k.status,
      render: ({ k }) => <Chip tone={k.status === 'open' ? 'sand' : 'quiet'}>{word(PACKAGE_STATUS, k.status, isAr)}</Chip> },
    { key: 'scope', label: t('النطاق والعروض', 'Scope and quotes'), kind: 'text', phone: 'fact', value: ({ k }) => `v${k.scope_version} · ${k.quotes_count}`,
      render: ({ k }) => <span>{t('النطاق', 'Scope')} <Code>{`v${k.scope_version}`}</Code> · {t('العروض', 'Quotes')} <Num>{k.quotes_count}</Num></span> },
    { key: 'award', label: t('الترسية', 'Award'), kind: 'text', phone: 'fact', value: ({ k }) => (k.award ? supplierName(k.award.supplier, isAr) : '—'),
      // A phone card's fact is half a card wide: there the award's state is words, not a chip that cannot wrap (C6).
      render: ({ k }) => (k.award && narrow
        ? <span className="break-words">{word(AWARD_STATUS, k.award.status, isAr)} · {supplierName(k.award.supplier, isAr)}</span>
        : k.award
        ? <span className="flex flex-col items-start gap-1"><Chip tone={k.award.status === 'approved' ? 'success' : 'sand'}>{word(AWARD_STATUS, k.award.status, isAr)}</Chip><span className="break-words">{supplierName(k.award.supplier, isAr)}</span></span>
        : <span>—</span>) },
    { key: 'order', label: t('أمر الشراء', 'Order'), kind: 'text', phone: 'fact', value: ({ k }) => (k.order ? `${k.order.number} v${k.order.version}` : '—'),
      render: ({ k }) => (k.order ? <span><Code>{k.order.number}</Code> <Code>{`v${k.order.version}`}</Code></span> : <span>—</span>) },
  ];
  const addButton = data?.can.create && status === 'ready'
    ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={newPackage}>{t('حزمة جديدة', 'New package')}</Button> : undefined;

  return <div className="proc-std" dir={dir} aria-label={t('الحزم والعروض', 'Packages & quotes')}>
    {/* PR-BW-4: a new package opens straight away, in place of its form, for its first quotes. */}
    {creating && data && <PackageFormPage ready={data.ready_requests} onClose={toList} onSaved={async (saved) => {
      if (saved?.id) go({ open: saved.id }, 'replace'); else toList();
      await loaded.reload();
    }} />}
    {/* PR-BW-2: the package's own pages (scope, quote) are in the URL too, so system back returns to the package. */}
    {open && !creating && <PackageRecord id={open} page={form} onBack={toList}
      onPage={(next) => (next ? go({ open, form: next }, 'push') : back({ open }))} onChanged={() => void loaded.reload()} />}
    <div className="proc-std" hidden={!showingList}>
      <PageTop title={t('الحزم والعروض', 'Packages & quotes')} count={status === 'ready' ? data?.packages.length : undefined} phone={narrow} action={addButton}
        help={{topic:t('الحزم والعروض', 'Packages & quotes'),content:<p>{t('عرض المورد يُحفظ كما ورد؛ المقارنة تعدَّل بجانبه مع ذكر السبب.', 'A supplier\'s quote is kept as received; the comparison is adjusted beside it, with a reason.')}</p>}} />
      <ScreenState status={status}
        loading={{ variant: 'list', label: t('جارٍ تحميل الحزم', 'Loading packages') }}
        empty={{
          // PR-BW-5: empty means no package and no approved request either, so a new package would have nothing to hold;
          // the first step is a request approved, in Requests.
          message: t('لا توجد حزم بعد، ولا طلب معتمد ينتظر حزمة. يُعتمد الطلب أولاً، ثم تُعدّ منه حزمة هنا لطلب عروض الموردين.',
            'No packages yet, and no approved request waiting for one. A request is approved first; a package for supplier quotes is then made from it here.'),
          action: { label: t('فتح الطلبات', 'Open the requests'), onClick: () => navigate('/procurement/requests') },
        }}
        failed={{ message: loaded.error || t('لم نتمكن من تحميل الحزم. لم يتغير شيء. اضغط «إعادة المحاولة».', 'We could not load the packages. Nothing changed. Press “Try again”.'), onRetry: loaded.retry, attempt: loaded.attempt }}>
        <div className="proc-std-stack">
          <div className="proc-std-row">
            <Button tone="quiet" icon={<icons.retry />} busy={loaded.loading} onClick={() => void loaded.reload()}>{t('تحديث', 'Refresh')}</Button>
          </div>
          <LoadFailure loaded={loaded} />
          <OffNote on={data?.can.on} />
          {data && data.ready_requests.length > 0 && <p className="proc-std-note">
            {/* PR-UI-5: the line leads to those requests. */}
            <Link className="proc-std-link" to="/procurement/requests">{readyWords(data.ready_requests.length, isAr)}</Link>
          </p>}
          <div className="proc-std-row">
            <FilterChip pressed={closed} onChange={(on) => list.setFilters(on ? ['closed'] : [])}>{t('عرض المغلقة', 'Show closed')}</FilterChip>
          </div>
          <DataList rows={rows} columns={columns} onOpen={(row) => openPackage(row.id)} total={rows.length} filtered={closed} resetKey={list.filters.join(',')}
            limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}
            quietRow={({ k }) => k.status === 'cancelled'} empty={{ text: t('لا توجد حزم.', 'No packages.') }} />
          {closed && rows.length === 0 && <p className="proc-std-quiet" role="status">{t('لا توجد حزم، ولا مغلقة.', 'No packages, closed ones included.')}</p>}
        </div>
      </ScreenState>
      {showingList && <PhoneBottom>{addButton}</PhoneBottom>}
    </div>
  </div>;
}

// ---------------------------------------------------------------- the package form (L4)

function PackageFormPage({ ready, existing, onClose, onSaved }: { ready: ReadyRequest[]; existing?: ProcPackage; onClose: () => void; onSaved: (saved?: ProcPackage) => Promise<void> }) {
  const { t, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const formHandle = useStandardForm();
  const key = useMemo(() => procRequestKey(), []);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [chosen, setChosen] = useState<string[]>(existing?.requests.map((r) => r.id) ?? []);
  const [note, setNote] = useState(existing?.scopes?.[0]?.note ?? '');
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const action = useProcAction();
  const focusRef = useFocusTitle<HTMLDivElement>(existing ? `package-edit-${existing.id}` : 'package-new');
  const options: ReadyRequest[] = [...(existing?.requests ?? []).map((r) => ({ id: r.id, number: r.number, title: r.title, project: existing?.project ?? null, cost_code: existing?.cost_code ?? null })), ...ready];
  let saved: ProcPackage | undefined;
  const save = () => action.run('save', async () => {
    const fileId = file ? await api.upload(file) : undefined;
    saved = await api.packageAction('save', { ...(existing ? { id: existing.id, version: existing.version, reason } : { request_key: key }), title, request_ids: chosen,
      scope_note: note, ...(fileId ? { scope_file_id: fileId } : {}) });
  }, () => onSaved(saved));
  const pageTitle = existing ? t('تغيير النطاق أو الطلبات', 'Change the scope or requests') : t('حزمة جديدة', 'New package');
  const backName = existing ? existing.number : t('الحزم والعروض', 'Packages & quotes');
  const saveButton = <Button type="button" fullWidth={narrow} busy={action.busy === 'save'} onClick={() => { if (formHandle.check()) void save(); }}>{t('حفظ الحزمة', 'Save the package')}</Button>;
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={backName} onBack={onClose} />
    <PageTop title={pageTitle} phone={narrow} breadcrumb={[{ label: backName, href: window.location.pathname, onClick: onClose }, { label: pageTitle }]} />
    <ActionFailure action={action} />
    <StandardForm form={formHandle} className="proc-std-stack" onSubmit={() => { void save(); }}>
      <TextField label={t('اسم الحزمة', 'Package name')} value={title} maxLength={160} required validate={(v) => (v.trim() ? undefined : t('اكتب اسم الحزمة.', 'Write the package name.'))} onChange={setTitle} />
      <fieldset className="proc-std-fieldset">
        <legend>{t('الطلبات (مشروع واحد ورمز تكلفة واحد)', 'Requests (one project and one cost code)')}</legend>
        {options.length === 0 && <p className="proc-std-quiet">{t('لا توجد طلبات معتمدة. تظهر هنا الطلبات بعد اعتمادها.', 'No approved requests. Requests appear here once approved.')}</p>}
        {options.map((r) => <Tick key={r.id} checked={chosen.includes(r.id)} onChange={(on) => setChosen(on ? [...chosen, r.id] : chosen.filter((x) => x !== r.id))}
          label={`${r.number} · ${r.title}`} description={`${r.project?.name ?? '—'} · ${r.cost_code ?? t('بلا رمز تكلفة', 'no cost code')}`} />)}
      </fieldset>
      <TextField label={t('نطاق العمل (ملاحظة)', 'Scope of work (note)')} value={note} maxLength={2000} textarea rows={3} onChange={setNote} />
      <OneFile label={t('ملف نطاق العمل', 'Scope file')} file={file} onFile={setFile} />
      {existing && <TextField label={t('سبب تغيير النطاق', 'Why the scope changes')} value={reason} maxLength={500} onChange={setReason} />}
      {existing && <Note tone="warn">{t('تغيير الطلبات أو نطاق العمل ينشئ نسخة جديدة من النطاق ويلغي الترسية على النسخة السابقة.', 'Changing the requests or the scope makes a new scope version and voids the award on the earlier one.')}</Note>}
      {!narrow && <div className="proc-std-actions">{saveButton}<Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
      {narrow && <div><Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
    </StandardForm>
    <PhoneBottom>{saveButton}</PhoneBottom>
  </div>;
}

/** The edit form loads the approved requests waiting for a package, as the old panel did (app_proc_packages). */
function PackageEditPage({ k, onClose, onSaved }: { k: ProcPackage; onClose: () => void; onSaved: () => Promise<void> }) {
  const ready = useProcData((a) => a.packages({}), []);
  return <PackageFormPage existing={k} ready={ready.data?.ready_requests ?? []} onClose={onClose} onSaved={onSaved} />;
}

// ---------------------------------------------------------------- a supplier's quote (L4)

function QuoteFormPage({ k, replaces, onClose, onSaved }: { k: ProcPackage; replaces?: ComparedQuote; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const parties = useProcData((a) => a.parties(null), []);
  const formHandle = useStandardForm();
  const key = useMemo(() => procRequestKey(), []);
  const [f, setF] = useState({ supplier_party_id: replaces?.supplier.id ?? '', vat_basis: replaces?.vat_basis ?? 'exclusive', vat_rate: '15', received_on: riyadhToday(),
    valid_until: '', lead_time_days: replaces?.lead_time_days?.toString() ?? '', reference: '', exclusions: replaces?.exclusions ?? '' });
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const [supplierMissing, setSupplierMissing] = useState(false);
  const action = useProcAction();
  const focusRef = useFocusTitle<HTMLDivElement>(`quote-${replaces?.quote_id ?? 'new'}`);
  const lines = k.comparison?.lines ?? [];
  const supplierOptions = (parties.data?.parties ?? []).map((p) => ({ value: p.id, label: supplierName(p, isAr) }));
  const save = () => action.run('quote', async () => {
    const fileId = file ? await api.upload(file) : null;
    await api.packageAction('quote_save', { package_id: k.id, ...f, lead_time_days: asciiNumber(f.lead_time_days), vat_rate: asciiNumber(f.vat_rate),
      original_file_id: fileId, request_key: key, ...(replaces ? { replaces_quote_id: replaces.quote_id } : {}),
      lines: lines.map((l) => ({ request_line_id: l.request_line_id, unit_price: asciiNumber(prices[l.request_line_id] ?? '') })) });
  }, onSaved);
  const submit = () => {
    const ok = formHandle.check();
    setSupplierMissing(!f.supplier_party_id);
    if (ok && f.supplier_party_id) void save();
  };
  const title = replaces ? t('نسخة جديدة من العرض', 'A new version of the quote') : t('تسجيل عرض مورد كما ورد', 'Record a supplier\'s quote as received');
  const saveButton = <Button type="button" fullWidth={narrow} busy={action.busy === 'quote'} onClick={submit}>{t('حفظ العرض', 'Save the quote')}</Button>;
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={k.number} onBack={onClose} />
    <PageTop title={title} phone={narrow} breadcrumb={[{ label: k.number, href: window.location.pathname, onClick: onClose }, { label: title }]}
      subtitle={replaces ? t('العرض السابق يبقى كما ورد.', 'The earlier one stays as received.') : undefined} />
    <ActionFailure action={action} />
    <StandardForm form={formHandle} className="proc-std-stack" onSubmit={submit}>
      {replaces
        ? <Facts items={[{ label: t('المورد', 'Supplier'), value: supplierName(replaces.supplier, isAr) }]} />
        : <div className="proc-std-choice">
          <SearchPicker label={t('المورد', 'Supplier')} options={supplierOptions} value={f.supplier_party_id} recentKey="procurement-quote-supplier"
            valueLabel={supplierOptions.find((o) => o.value === f.supplier_party_id)?.label} searchPlaceholder={t('ابحث باسم المورد…', 'Find a supplier…')}
            onChange={(id) => { setF({ ...f, supplier_party_id: id }); setSupplierMissing(false); }} />
          {supplierMissing && <p className="proc-std-error" role="alert">{t('اختر المورد الذي أرسل العرض.', 'Choose the supplier who sent the quote.')}</p>}
        </div>}
      <div className="proc-std-choice">
        <span className="proc-std-choice__label">{t('الأسعار', 'Prices')}</span>
        <ChoiceButtons label={t('الأسعار', 'Prices')} value={f.vat_basis} onChange={(v) => setF({ ...f, vat_basis: v as 'exclusive' | 'inclusive' })}
          options={[{ value: 'exclusive', label: word(VAT_BASIS, 'exclusive', isAr) }, { value: 'inclusive', label: word(VAT_BASIS, 'inclusive', isAr) }]} />
      </div>
      <FormRow>
        <TextField label={t('نسبة الضريبة %', 'VAT rate %')} value={f.vat_rate} inputMode="decimal" dir="ltr" onChange={(v) => setF({ ...f, vat_rate: v })} />
        <TextField label={t('مدة التوريد (أيام)', 'Lead time (days)')} value={f.lead_time_days} inputMode="numeric" dir="ltr" onChange={(v) => setF({ ...f, lead_time_days: v })} />
      </FormRow>
      <FormRow>
        <DatePicker label={t('تاريخ الاستلام', 'Received on')} value={f.received_on} max={riyadhToday()} allowPast onChange={(v) => setF({ ...f, received_on: v })} />
        <DatePicker label={t('صالح حتى', 'Valid until')} value={f.valid_until} allowPast optional clearable onChange={(v) => setF({ ...f, valid_until: v })} />
      </FormRow>
      <TextField label={t('رقم عرض المورد', 'Supplier\'s quote number')} value={f.reference} maxLength={80} onChange={(v) => setF({ ...f, reference: v })} />
      <TextField label={t('الاستثناءات', 'Exclusions')} value={f.exclusions} maxLength={2000} textarea rows={2} onChange={(v) => setF({ ...f, exclusions: v })} />
      <fieldset className="proc-std-fieldset">
        <legend>{t('سعر الوحدة كما كتبه المورد', 'Unit price as written')}</legend>
        {lines.map((l) => <div key={l.request_line_id} className="proc-std-line-form">
          <div className="proc-std-line-form__head"><span><Code>{l.request_number}</Code> · {l.description}</span><QtyUnit qty={l.qty} unit={l.unit} /></div>
          <ProcMoneyField label={t('سعر الوحدة', 'Unit price')} value={prices[l.request_line_id] ?? ''} inputMode="decimal" dir="ltr"
            hint={t('اتركه فارغاً إن لم يسعّره المورد.', 'Leave it empty if the supplier did not price it.')}
            onChange={(v) => setPrices({ ...prices, [l.request_line_id]: v })} />
        </div>)}
      </fieldset>
      <OneFile label={t('ملف العرض الأصلي', 'The original quote file')} file={file} onFile={setFile} />
      {!narrow && <div className="proc-std-actions">{saveButton}<Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
      {narrow && <div><Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
    </StandardForm>
    <PhoneBottom>{saveButton}</PhoneBottom>
  </div>;
}

// ---------------------------------------------------------------- the comparison

function QuoteActions({ k, q, onAdjust, onRevise, onWithdraw, onRecommend }: { k: ProcPackage; q: ComparedQuote; onAdjust: () => void; onRevise: () => void; onWithdraw: () => void; onRecommend: () => void }) {
  const { t, isAr } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const action = useProcAction();
  const [more, setMore] = useState(false);
  const recommends = Boolean(k.can?.recommend && q.on_current_scope);
  const original = q.original_file_id && <Button tone="quiet" icon={<icons.fileText />} onClick={() => { setMore(false); void action.run('open', () => api.openFile(q.original_file_id!)); }}>{t('العرض الأصلي', 'Original quote')}</Button>;
  const pick = (fn: () => void) => () => { setMore(false); fn(); };
  if (narrow) {
    // Optional UI polish: on a phone the quote's usual step shows, the rarer ones wait behind «المزيد» in a sheet.
    return <div className="proc-std-actions">
      <ActionFailure action={action} />
      {recommends ? <Button tone="secondary" onClick={onRecommend}>{t('التوصية بالترسية', 'Recommend award')}</Button>
        : <Button tone="secondary" onClick={onAdjust}>{t('تعديل المقارنة', 'Adjust')}</Button>}
      <Button tone="quiet" icon={<icons.more />} aria-haspopup="dialog" onClick={() => setMore(true)}>{t('المزيد', 'More')}</Button>
      <Overlay open={more} onClose={() => setMore(false)} title={`${supplierName(q.supplier, isAr)} · v${q.version_no}`} phonePresentation="sheet"
        secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => setMore(false) }}>
        <div className="proc-std-stack">
          {original}
          {recommends && <Button tone="secondary" onClick={pick(onAdjust)}>{t('تعديل المقارنة', 'Adjust')}</Button>}
          <Button tone="secondary" onClick={pick(onRevise)}>{t('نسخة جديدة', 'New version')}</Button>
          <Button tone="quiet" onClick={pick(onWithdraw)}>{t('سحب العرض', 'Withdraw')}</Button>
        </div>
      </Overlay>
    </div>;
  }
  return <div className="proc-std-actions">
    <ActionFailure action={action} />
    {original}
    <Button tone="secondary" onClick={onAdjust}>{t('تعديل المقارنة', 'Adjust')}</Button>
    <Button tone="secondary" onClick={onRevise}>{t('نسخة جديدة', 'New version')}</Button>
    <Button tone="quiet" onClick={onWithdraw}>{t('سحب العرض', 'Withdraw')}</Button>
    {recommends && <Button tone="secondary" onClick={onRecommend}>{t('التوصية بالترسية', 'Recommend award')}</Button>}
  </div>;
}

function QuoteChips({ q }: { q: ComparedQuote }) {
  const { t } = useProcWords();
  return <>
    {q.lowest && <Chip tone="success">{t('الأقل كاملاً', 'Lowest complete')}</Chip>}
    {q.missing_lines > 0 && <Chip tone="sand">{t(`${q.missing_lines} بند لم يسعّر`, `${q.missing_lines} line(s) not quoted`)}</Chip>}
  </>;
}

function Comparison({ k, onAdjust, onRevise, onWithdraw, onRecommend }: { k: ProcPackage; onAdjust: (q: ComparedQuote) => void; onRevise: (q: ComparedQuote) => void;
  onWithdraw: (q: ComparedQuote) => void; onRecommend: (q: ComparedQuote) => void }) {
  const { t, isAr } = useProcWords();
  const narrow = useNarrowScreen();
  const quotes = k.comparison?.quotes ?? [];
  const lines = k.comparison?.lines ?? [];
  if (quotes.length === 0) return <p className="proc-std-quiet">{t('لا توجد عروض بعد. تظهر هنا عروض الموردين جنباً إلى جنب بعد تسجيلها.', 'No quotes yet. Suppliers\' quotes appear here side by side once recorded.')}</p>;
  const price = (q: ComparedQuote, lineId: string): ReactNode => {
    const c = q.lines[lineId];
    return c?.amount
      ? <><bdi title={t('كما كتبه المورد', 'As written')} dir="ltr">{c.unit_price_quoted}</bdi> {changeArrow(isAr)} <strong><Money value={c.amount} /></strong></>
      : <span className="proc-std-danger">{t('لم يسعّر', 'Not quoted')}</span>;
  };
  const actions = (q: ComparedQuote) => k.can?.quote
    ? <QuoteActions k={k} q={q} onAdjust={() => onAdjust(q)} onRevise={() => onRevise(q)} onWithdraw={() => onWithdraw(q)} onRecommend={() => onRecommend(q)} /> : null;
  const adjustments = quotes.some((q) => q.adjustments.length > 0) && <ul className="proc-std-plain">{quotes.flatMap((q) => q.adjustments.map((a) => <li key={a.id} className={a.withdrawn_at ? 'proc-std-withdrawn' : undefined}>
    {supplierName(q.supplier, isAr)}: <Money value={a.amount} /> · {a.reason} · {personName(a.by, isAr)}{a.withdrawn_at ? ` · ${t('سُحب', 'withdrawn')}: ${a.withdraw_reason ?? ''}` : ''}
  </li>))}</ul>;

  if (narrow) {
    // P10.1: one card per quote on a phone, its lines and totals as facts.
    return <div className="proc-std-stack">
      <ul className="proc-std-lines" aria-label={t('المقارنة', 'Comparison')}>{quotes.map((q) => <li key={q.quote_id} className="proc-std-stack">
        <h3>{supplierName(q.supplier, isAr)}</h3>
        <div className="proc-std-row">
          <Code>{`v${q.version_no}`}</Code><span>{word(VAT_BASIS, q.vat_basis, isAr)}</span>
          {!q.on_current_scope && <Chip tone="sand">{t('على نطاق سابق', 'On an earlier scope')}</Chip>}
          <Chip tone={q.supplier.trade_status === 'suspended' ? 'danger' : q.supplier.trade_status === 'approved' ? 'success' : 'quiet'}>{word(TRADE_STATUS, q.supplier.trade_status, isAr)}</Chip>
          <QuoteChips q={q} />
        </div>
        <Facts items={[
          ...lines.map((l) => ({ label: `${l.description} (${l.qty} ${l.unit})`, value: price(q, l.request_line_id) })),
          { label: t('قبل الضريبة (كما ورد)', 'Before VAT (as received)'), value: <Money value={q.amount.before_vat} /> },
          { label: t('الضريبة', 'VAT'), value: <><Num>{`${Number(q.amount.vat_rate)}%`}</Num> · <Money value={q.amount.vat} /></> },
          { label: t('الإجمالي شامل الضريبة', 'Total with VAT'), value: <Money value={q.amount.total} /> },
          { label: t('تعديلات المقارنة', 'Comparison adjustments'), value: <Money value={q.adjustments_total} /> },
          { label: t('المقارَن قبل الضريبة', 'Compared, before VAT'), value: <strong><Money value={q.compared_before_vat} /></strong> },
          { label: t('مدة التوريد', 'Lead time'), value: <>{q.lead_time_days ?? '—'} {t('يوم', 'days')}</> },
          { label: t('صالح حتى', 'Valid until'), value: <Day value={q.valid_until} /> },
          { label: t('الاستثناءات', 'Exclusions'), value: q.exclusions ?? '—', wide: true },
        ]} />
        {actions(q)}
      </li>)}</ul>
      {adjustments}
    </div>;
  }
  // P10.2/P10.3: a table on a computer that scrolls inside its own box, the first column fixed.
  return <div className="proc-std-stack">
    <div className="proc-std-table-scroll" role="region" aria-label={t('المقارنة', 'Comparison')} tabIndex={0}>
      <table className="proc-std-table">
        <thead><tr>
          <th scope="col">{t('البند', 'Line')}</th>
          {quotes.map((q) => <th key={q.quote_id} scope="col">
            <span className="proc-std-table__supplier">{supplierName(q.supplier, isAr)}</span>
            <span><Code>{`v${q.version_no}`}</Code> · {word(VAT_BASIS, q.vat_basis, isAr)}</span>
            {!q.on_current_scope && <span className="proc-std-table__note">{t('على نطاق سابق', 'On an earlier scope')}</span>}
          </th>)}
        </tr></thead>
        <tbody>
          {lines.map((l) => <tr key={l.request_line_id}><th scope="row">{l.description} (<QtyUnit qty={l.qty} unit={l.unit} />)</th>{quotes.map((q) => <td key={q.quote_id}>{price(q, l.request_line_id)}</td>)}</tr>)}
          <tr><th scope="row">{t('قبل الضريبة (كما ورد)', 'Before VAT (as received)')}</th>{quotes.map((q) => <td key={q.quote_id}><Money value={q.amount.before_vat} /></td>)}</tr>
          <tr><th scope="row">{t('الضريبة', 'VAT')}</th>{quotes.map((q) => <td key={q.quote_id}><Num>{`${Number(q.amount.vat_rate)}%`}</Num> · <Money value={q.amount.vat} /></td>)}</tr>
          <tr><th scope="row">{t('الإجمالي شامل الضريبة', 'Total with VAT')}</th>{quotes.map((q) => <td key={q.quote_id}><Money value={q.amount.total} /></td>)}</tr>
          <tr><th scope="row">{t('تعديلات المقارنة', 'Comparison adjustments')}</th>{quotes.map((q) => <td key={q.quote_id}><Money value={q.adjustments_total} /></td>)}</tr>
          <tr className="proc-std-table__compared"><th scope="row">{t('المقارَن قبل الضريبة', 'Compared, before VAT')}</th>{quotes.map((q) => <td key={q.quote_id}>
            <span className="proc-std-row"><strong><Money value={q.compared_before_vat} /></strong><QuoteChips q={q} /></span>
          </td>)}</tr>
          <tr><th scope="row">{t('مدة التوريد', 'Lead time')}</th>{quotes.map((q) => <td key={q.quote_id}>{q.lead_time_days ?? '—'} {t('يوم', 'days')}</td>)}</tr>
          <tr><th scope="row">{t('صالح حتى', 'Valid until')}</th>{quotes.map((q) => <td key={q.quote_id}><Day value={q.valid_until} /></td>)}</tr>
          <tr><th scope="row">{t('الاستثناءات', 'Exclusions')}</th>{quotes.map((q) => <td key={q.quote_id}>{q.exclusions ?? '—'}</td>)}</tr>
          <tr><th scope="row">{t('حالة المورد', 'Supplier status')}</th>{quotes.map((q) => <td key={q.quote_id}>
            <Chip tone={q.supplier.trade_status === 'suspended' ? 'danger' : q.supplier.trade_status === 'approved' ? 'success' : 'quiet'}>{word(TRADE_STATUS, q.supplier.trade_status, isAr)}</Chip>
          </td>)}</tr>
          {k.can?.quote && <tr><th scope="row">{t('الإجراءات', 'Actions')}</th>{quotes.map((q) => <td key={q.quote_id}>{actions(q)}</td>)}</tr>}
        </tbody>
      </table>
    </div>
    {adjustments}
  </div>;
}

// ---------------------------------------------------------------- sheets (L5)

function AdjustSheet({ q, k, onClose, onDone }: { q: ComparedQuote; k: ProcPackage; onClose: () => void; onDone: () => Promise<void> }) {
  const { t, isAr, dir } = useProcWords();
  const api = useContext(ProcApiContext);
  const formHandle = useStandardForm();
  const [f, setF] = useState({ amount: '', reason: '', request_line_id: '' });
  const action = useProcAction();
  const lineOptions = [{ value: '', label: t('العرض كله', 'Whole quote') }, ...(k.comparison?.lines ?? []).map((l) => ({ value: l.request_line_id, label: l.description }))];
  const send = async () => {
    if (!formHandle.check()) return;
    await action.run('adjust', () => api.packageAction('adjust', { quote_id: q.quote_id, amount: asciiNumber(f.amount), reason: f.reason, request_line_id: f.request_line_id || null }), onDone);
  };
  return <Overlay open onClose={onClose} title={`${t('تعديل مقارنة', 'Comparison adjustment')} · ${supplierName(q.supplier, isAr)}`} closeBlocked={action.busy !== null}
    primary={{ label: t('إضافة التعديل', 'Add the adjustment'), busy: action.busy !== null, onClick: send }} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <StandardForm form={formHandle} onSubmit={() => { void send(); }}>
      <div className="proc-std-stack" dir={dir}>
        <ActionFailure action={action} />
        <ProcMoneyField label={t('المبلغ قبل الضريبة (سالب للخصم)', 'Amount before VAT (negative to deduct)')} value={f.amount} inputMode="decimal" dir="ltr" required
          validate={(v) => (v.trim() && Number.isFinite(Number(asciiNumber(v.trim()))) ? undefined : t('اكتب المبلغ رقماً، وسالباً للخصم.', 'Write the amount as a number, negative to deduct.'))}
          onChange={(v) => setF({ ...f, amount: v })} />
        {lineOptions.length > 7
          ? <SearchPicker label={t('البند', 'Line')} options={lineOptions} value={f.request_line_id} noRecent valueLabel={lineOptions.find((o) => o.value === f.request_line_id)?.label}
            onChange={(v) => setF({ ...f, request_line_id: v })} />
          : <div className="proc-std-choice"><span className="proc-std-choice__label">{t('البند', 'Line')}</span>
            <ChoiceButtons label={t('البند', 'Line')} options={lineOptions} value={f.request_line_id} onChange={(v) => setF({ ...f, request_line_id: v })} /></div>}
        <TextField label={t('السبب', 'Reason')} value={f.reason} maxLength={500} required validate={(v) => (v.trim() ? undefined : t('اكتب سبب التعديل.', 'Write why it is adjusted.'))}
          onChange={(v) => setF({ ...f, reason: v })} />
      </div>
    </StandardForm>
  </Overlay>;
}

function RecommendSheet({ q, k, onClose, onDone }: { q: ComparedQuote; k: ProcPackage; onClose: () => void; onDone: () => Promise<void> }) {
  const { t, isAr, dir } = useProcWords();
  const api = useContext(ProcApiContext);
  const formHandle = useStandardForm();
  const [reason, setReason] = useState(q.lowest ? (isAr ? 'أقل عرض كامل' : 'Lowest complete quote') : '');
  const [single, setSingle] = useState('');
  const action = useProcAction();
  const onlyOne = (k.comparison?.quotes ?? []).filter((x) => x.on_current_scope).length === 1;
  const send = async () => {
    if (!formHandle.check()) return;
    await action.run('recommend', () => api.packageAction('recommend', { package_id: k.id, quote_id: q.quote_id, reason, single_source_reason: single }), onDone);
  };
  return <Overlay open onClose={onClose} title={t('التوصية بالترسية', 'Recommend the award')} closeBlocked={action.busy !== null}
    primary={{ label: t('إرسال التوصية', 'Send the recommendation'), busy: action.busy !== null, onClick: send }} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <StandardForm form={formHandle} onSubmit={() => { void send(); }}>
      <div className="proc-std-stack" dir={dir}>
        <ActionFailure action={action} />
        <p className="proc-std-consequence">{supplierName(q.supplier, isAr)} · <Code>{`v${q.version_no}`}</Code> · <AmountShort amount={q.amount} /></p>
        <TextField label={t('لماذا هذا المورد', 'Why this supplier')} value={reason} maxLength={1000} required textarea rows={2}
          validate={(v) => (v.trim() ? undefined : t('اكتب لماذا هذا المورد.', 'Write why this supplier.'))} onChange={setReason} />
        {onlyOne && <TextField label={t('عرض واحد فقط: لماذا لم يُطلب غيره', 'Only one quote: why no other was sought')} value={single} maxLength={1000} textarea rows={2} onChange={setSingle} />}
        <Note>{t('يعتمد الترسيةَ شخصٌ غيرك وغير من رفع طلبات الحزمة.', 'Someone other than you and the package\'s requesters approves the award.')}</Note>
      </div>
    </StandardForm>
  </Overlay>;
}

// ---------------------------------------------------------------- the package (L2)

type Sheet = { kind: 'adjust' | 'withdraw' | 'recommend'; q: ComparedQuote } | { kind: 'reject' | 'withdraw_award' | 'cancel' | 'approve' };
type Page = { kind: 'edit' } | { kind: 'quote'; q?: ComparedQuote };

function PackageRecord({ id, page: pageKey, onBack, onPage, onChanged }: { id: string; page: string; onBack: () => void; onPage: (page: string) => void; onChanged: () => void }) {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const navigate = useNavigate();
  const loaded = useProcData((a) => a.package(id), [id]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const focusRef = useFocusTitle<HTMLDivElement>(`package-${id}-${pageKey || 'record'}`);
  const rememberRecord = useKeepScroll(!pageKey);
  const action = useProcAction();
  const confirmed = useConfirmed();
  const k = loaded.data;
  const k0 = loaded.data;
  // The open page, from the URL: «edit», «quote», or «revise-<quote id>» for a new version of that quote.
  const page: Page | null = pageKey === 'edit' ? { kind: 'edit' } : pageKey === 'quote' ? { kind: 'quote' }
    : pageKey.startsWith('revise-') ? { kind: 'quote', q: k0?.comparison?.quotes.find((q) => q.quote_id === pageKey.slice(7)) } : null;
  const closePage = () => onPage('');
  const done = async () => { setSheet(null); if (pageKey) closePage(); await loaded.reload(); onChanged(); };
  const listName = t('الحزم والعروض', 'Packages & quotes');
  const openPage = (next: Page) => { rememberRecord(); onPage(next.kind === 'edit' ? 'edit' : next.q ? `revise-${next.q.quote_id}` : 'quote'); };

  if (k && page?.kind === 'edit' && k.can?.edit) return <PackageEditPage k={k} onClose={closePage} onSaved={done} />;
  if (k && page?.kind === 'quote' && k.can?.quote && (!pageKey.startsWith('revise-') || page.q)) return <QuoteFormPage k={k} replaces={page.q} onClose={closePage} onSaved={done} />;

  const status: ScreenStatus = k ? 'ready' : loaded.error ? 'failed' : 'loading';
  const can = k?.can ?? { edit: false, quote: false, recommend: false, withdraw_award: false, decide_award: false, draft_order: false, cancel: false, history: false };
  // L2.2 / P1.2: one main button for the package's next step; everything else is secondary or quiet.
  const main = can.draft_order ? 'order' : can.decide_award ? 'decide' : can.quote && (k?.comparison?.quotes.length ?? 0) === 0 ? 'quote' : null;
  const draftOrder = k && <Button tone={main === 'order' ? 'main' : 'secondary'} busy={action.busy === 'order'} disabled={action.busy !== null}
    onClick={() => { let drafted: { id?: string } | undefined; void action.run('order', async () => { drafted = await api.orderAction('draft', { package_id: k.id, request_key: procRequestKey() }); },
      // PR-BW-3: straight to the drafted order (OrdersPage opens it from proc-open-x-order).
      () => navigate(drafted?.id ? `/procurement/orders?proc-open-x-order=${encodeURIComponent(drafted.id)}` : '/procurement/orders')); }}>
    {k.order ? t('تحديث مسودة الأمر بالترسية الجديدة', 'Bring the draft order onto the new award') : t('إعداد أمر الشراء', 'Draft the purchase order')}</Button>;
  const decide = k && <Button tone={main === 'decide' ? 'main' : 'secondary'} icon={<icons.check />} onClick={() => setSheet({ kind: 'approve' })}>{t('اعتماد الترسية', 'Approve the award')}</Button>;
  const addQuote = <Button tone={main === 'quote' ? 'main' : 'secondary'} icon={<icons.plus />} onClick={() => openPage({ kind: 'quote' })}>{t('عرض مورد', 'Supplier quote')}</Button>;
  const voided = (k?.awards ?? []).filter((a) => a.status === 'void' || a.status === 'rejected');
  const awardTotal = k?.award ? k.comparison?.quotes.find((q) => q.quote_id === k.award!.quote_id)?.amount.total : undefined;

  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={listName} onBack={onBack} />
    <PageTop title={k ? k.title : t('الحزمة', 'Package')} phone={narrow}
      subtitle={k ? <><Code>{k.number}</Code> · {k.project?.name ?? '—'} · {t('رمز التكلفة', 'Cost code')} <Code>{k.cost_code ?? '—'}</Code></> : undefined}
      breadcrumb={[{ label: listName, href: window.location.pathname, onClick: onBack }, { label: k?.number ?? t('الحزمة', 'Package') }]} />
    <ScreenState status={status} loading={{ variant: 'record-body', label: t('جارٍ تحميل الحزمة', 'Loading the package') }}
      failed={{ message: loaded.error, onRetry: loaded.retry, attempt: loaded.attempt }}>
      {k && <div className="proc-std-stack">
        <div className="proc-std-row">
          <Chip tone={k.status === 'open' ? 'sand' : 'quiet'}>{word(PACKAGE_STATUS, k.status, isAr)}</Chip>
          <span>{t('الطلبات', 'Requests')}: {k.requests.map((r) => <Code key={r.id}>{r.number}</Code>).reduce<ReactNode[]>((all, c, i) => (i ? [...all, isAr ? '، ' : ', ', c] : [c]), [])}</span>
        </div>
        <ActionFailure action={action} />
        {main && <Card id="proc-package-next" title={t('الخطوة التالية', 'Next step')} tone="next">
          {main === 'order' && <><p className="proc-std-quiet">{t('الترسية معتمدة؛ يُعدّ أمر الشراء منها.', 'The award is approved; the purchase order is drafted from it.')}</p><div className="proc-std-actions">{draftOrder}</div></>}
          {main === 'decide' && k.award && <><p className="proc-std-quiet">{t('توصية بالترسية على', 'A recommended award to')} {supplierName(k.award.supplier, isAr)} · {personName(k.award.recommended_by, isAr)}</p>
            <div className="proc-std-actions">{decide}<Button tone="secondary" onClick={() => setSheet({ kind: 'reject' })}>{t('رفض', 'Reject')}</Button></div></>}
          {main === 'quote' && <><p className="proc-std-quiet">{t('لا عروض بعد. سجّل عرض كل مورد كما ورد.', 'No quotes yet. Record each supplier\'s quote as received.')}</p><div className="proc-std-actions">{addQuote}</div></>}
        </Card>}

        <Card id="proc-package-scope" title={t('النطاق', 'Scope')} actions={can.edit ? <Button tone="secondary" onClick={() => openPage({ kind: 'edit' })}>{t('تغيير النطاق أو الطلبات', 'Change the scope or requests')}</Button> : undefined}>
          <ul className="proc-std-plain">{(k.scopes ?? []).map((s) => <li key={s.version} className={s.version === k.scope_version ? 'proc-std-strong' : 'proc-std-quiet'}>
            <Code>{`v${s.version}`}</Code> · {s.note ?? '—'} · {personName(s.by, isAr)}{s.reason ? ` · ${s.reason}` : ''}
            {s.file_id && <> <Button tone="quiet" icon={<icons.fileText />} onClick={() => void action.run(`scope-${s.version}`, () => api.openFile(s.file_id!))}>{t('ملف النطاق', 'Scope file')}</Button></>}
          </li>)}</ul>
        </Card>

        <Card id="proc-package-comparison" title={t('المقارنة', 'Comparison')} actions={can.quote && main !== 'quote' ? addQuote : undefined}>
          <Comparison k={k} onAdjust={(q) => setSheet({ kind: 'adjust', q })} onRevise={(q) => openPage({ kind: 'quote', q })}
            onWithdraw={(q) => setSheet({ kind: 'withdraw', q })} onRecommend={(q) => setSheet({ kind: 'recommend', q })} />
        </Card>

        <Card id="proc-package-award" title={t('الترسية', 'Award')}>
          {!k.award && <p className="proc-std-quiet">{t('لا توجد ترسية قائمة. تظهر هنا التوصية بالترسية حين تُرسل.', 'No live award. The recommended award appears here once sent.')}</p>}
          {k.award && <div className="proc-std-stack">
            <div className="proc-std-row"><Chip tone={k.award.status === 'approved' ? 'success' : 'sand'}>{word(AWARD_STATUS, k.award.status, isAr)}</Chip>
              <span>{supplierName(k.award.supplier, isAr)} · {t('عرض', 'quote')} <Code>{`v${k.award.quote_version}`}</Code> · {t('نطاق', 'scope')} <Code>{`v${k.award.scope_version}`}</Code></span></div>
            <Facts items={[
              { label: t('السبب', 'Reason'), value: <>{k.award.reason}{k.award.single_source ? ` · ${t('مصدر وحيد', 'Single source')}: ${k.award.single_source_reason ?? ''}` : ''}</>, wide: true },
              { label: t('أوصى بها', 'Recommended by'), value: personName(k.award.recommended_by, isAr) },
              !!k.award.decided_by && { label: t('اعتمدها', 'Approved by'), value: personName(k.award.decided_by, isAr) },
            ]} />
            {(can.decide_award && main !== 'decide') || can.withdraw_award || (can.draft_order && main !== 'order') ? <div className="proc-std-actions">
              {can.decide_award && main !== 'decide' && <>{decide}<Button tone="secondary" onClick={() => setSheet({ kind: 'reject' })}>{t('رفض', 'Reject')}</Button></>}
              {can.withdraw_award && <Button tone="quiet" onClick={() => setSheet({ kind: 'withdraw_award' })}>{t('سحب الترسية', 'Withdraw the award')}</Button>}
              {can.draft_order && main !== 'order' && draftOrder}
            </div> : null}
          </div>}
          {voided.length > 0 && <ul className="proc-std-plain proc-std-quiet">{voided.map((a) => <li key={a.id}>
            {word(AWARD_STATUS, a.status, isAr)} · {supplierName(a.supplier, isAr)} <Code>{`v${a.quote_version}`}</Code> · {a.void_reason ? word(AWARD_VOID, a.void_reason, isAr) : a.decision_note ?? ''}
          </li>)}</ul>}
        </Card>

        {(k.quote_history ?? []).length > 0 && <Card id="proc-package-quotes" title={t('كل نسخ العروض', 'Every quote version')}>
          <ul className="proc-std-lines">{(k.quote_history ?? []).map((q) => <li key={q.id} className="proc-std-stack">
            <div className="proc-std-row"><strong>{supplierName(q.supplier, isAr)}</strong> <Code>{`v${q.version_no}`}</Code>
              {/* PR-UI-5: one unit, so no stray space before the bracket and no break inside it. */}
              <span className="whitespace-nowrap">({t('نطاق', 'scope')} <Code>{`v${q.scope_version}`}</Code>)</span>
              <Chip tone="quiet">{word(QUOTE_STATUS, q.status, isAr)}</Chip></div>
            <p><AmountShort amount={q.amount} /> · <Day value={q.received_on} /></p>
          </li>)}</ul>
        </Card>}

        <Card id="proc-package-files" title={t('الملفات', 'Files')}><ProcFiles files={k.files} /></Card>

        {(can.cancel || can.history) && <div className="proc-std-actions">
          {can.cancel && <Button tone="quiet" onClick={() => setSheet({ kind: 'cancel' })}>{t('إلغاء الحزمة', 'Cancel the package')}</Button>}
          {can.history && <HistoryButton entity="package" id={k.id} />}
        </div>}

        {sheet?.kind === 'adjust' && <AdjustSheet q={sheet.q} k={k} onClose={() => setSheet(null)} onDone={done} />}
        {sheet?.kind === 'recommend' && <RecommendSheet q={sheet.q} k={k} onClose={() => setSheet(null)} onDone={done} />}
        {sheet?.kind === 'withdraw' && <ReasonSheet title={t('سحب العرض', 'Withdraw the quote')} label={t('سبب سحب العرض', 'Why is the quote withdrawn?')} action={t('سحب العرض', 'Withdraw the quote')}
          consequence={t(`يُسحب عرض ${supplierName(sheet.q.supplier, true)} من المقارنة ويبقى في سجل النسخ.`, `${supplierName(sheet.q.supplier, false)}'s quote leaves the comparison and stays in the version history.`)}
          onClose={() => setSheet(null)} onSubmit={async (reason) => { await api.packageAction('quote_withdraw', { quote_id: sheet.q.quote_id, reason }); await done(); }} />}
        {sheet?.kind === 'reject' && k.award && <ReasonSheet title={t(`رفض ترسية ${k.number} على ${supplierName(k.award.supplier, true)} بإجمالي ${procMoney(awardTotal, 'ar')}`, `Reject the award of ${k.number} to ${supplierName(k.award.supplier, false)} for ${procMoney(awardTotal, 'en')}`)} label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')}
          onClose={() => setSheet(null)} onSubmit={async (note) => { await api.packageAction('award_decide', { award_id: k.award!.id, approve: false, note }); await done(); }} />}
        {sheet?.kind === 'withdraw_award' && k.award && <ReasonSheet title={t('سحب الترسية', 'Withdraw the award')} label={t('سبب سحب الترسية', 'Why is the award withdrawn?')} action={t('سحب الترسية', 'Withdraw the award')}
          onClose={() => setSheet(null)} onSubmit={async (reason) => { await api.packageAction('award_withdraw', { award_id: k.award!.id, reason }); await done(); }} />}
        {sheet?.kind === 'cancel' && <ReasonSheet title={t('إلغاء الحزمة', 'Cancel the package')} label={t('سبب الإلغاء', 'Why is it cancelled?')} action={t('إلغاء الحزمة', 'Cancel the package')}
          consequence={t(`تُلغى ${k.number} وتعود طلباتها للانتظار.`, `${k.number} is cancelled and its requests go back to waiting.`)}
          onClose={() => setSheet(null)} onSubmit={async (reason) => { await api.packageAction('cancel', { id: k.id, version: k.version, reason }); await done(); }} />}
        {sheet?.kind === 'approve' && k.award && <ConfirmAction open onClose={() => setSheet(null)} title={t('اعتماد الترسية', 'Approve the award')} actionLabel={t('اعتماد الترسية', 'Approve the award')}
          consequence={t(`ترسية ${k.number} على ${supplierName(k.award.supplier, true)} بإجمالي ${procMoney(awardTotal, 'ar')} شامل الضريبة؟`, `Award ${k.number} to ${supplierName(k.award.supplier, false)} for ${procMoney(awardTotal, 'en')} with VAT?`)}
          onConfirm={confirmed(async () => { await api.packageAction('award_decide', { award_id: k.award!.id, approve: true }); await done(); })} />}
      </div>}
    </ScreenState>
  </div>;
}
