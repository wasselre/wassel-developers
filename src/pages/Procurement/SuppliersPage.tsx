/**
 * Procurement → «الموردون»: the shared list of outside parties (ruling 2) with Procurement's trade
 * details. Bank details belong to Finance: this screen only says whether a verified account
 * exists. A name that reads like another party's only warns; parties are never merged.
 *
 * On the design standard: the list is L1 (title with count, one search box, cards on a phone and a table on a
 * computer); a supplier opens as its record (L2) with its facts and, for holders of the trade key, its trade details
 * as a form; adding a supplier is a form page (L4, more than six boxes, P3.7). The open supplier and the form are kept
 * in the URL with the search (F5), and system back returns to the list.
 */
import { useContext, useMemo, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { phone } from '@/components/ui/standard/format';
import { partyRequestKey, type Party, type SimilarParty } from '@/lib/parties/api';
import { ProcApiContext, tradeOf, type TradeDetails } from '@/lib/procurement/api';
import { TRADE_STATUS, supplierName, word } from '@/lib/procurement/labels';
import {
  ActionFailure, Card, Chip, Code, Facts, LoadFailure, Note, PhoneBack, PhoneBottom, asciiNumber, cameFrom, useFocusTitle, useKeepScroll,
  useProcAction, useProcData, useProcWords, writeParams,
} from './standardParts';

interface SupplierRow extends DataRow { p: Party }

const STATUS_TONE: Record<TradeDetails['status'], 'success' | 'danger' | 'quiet'> = { approved: 'success', suspended: 'danger', provisional: 'quiet' };

export default function SuppliersPage() {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const list = useListState('proc-suppliers', { extras: ['open', 'form'], pageSize: 50 });
  const search = list.search;
  const loaded = useProcData((api) => api.parties(search || null), [search]);
  const data = loaded.data;
  const open = list.extras.open ?? '';
  const form = list.extras.form ?? '';
  // The form opens only for those who may add a supplier, as the old button did, even from a typed address.
  const adding = form === 'new' && Boolean(data?.can.create);
  const showingList = !open && !adding;
  const rememberScroll = useKeepScroll(showingList);
  const go = (next: { open?: string; form?: string }, mode: 'push' | 'replace' | 'set') => {
    const o = next.open ?? '';
    const f = next.form ?? '';
    if (mode !== 'set') writeParams({ 'proc-suppliers-x-open': o, 'proc-suppliers-x-form': f }, mode);
    list.setExtra('open', o);
    list.setExtra('form', f);
  };
  const toList = () => {
    if (cameFrom({ 'proc-suppliers-x-open': '', 'proc-suppliers-x-form': '' })) window.history.back();
    else go({}, 'set');
  };
  const openSupplier = (id: string) => { rememberScroll(); go({ open: id }, 'push'); };
  const newSupplier = () => { rememberScroll(); go({ form: 'new' }, 'push'); };

  const filtered = Boolean(search.trim());
  const status: ScreenStatus = !data ? (loaded.error ? 'failed' : 'loading') : data.parties.length === 0 && !filtered ? 'empty' : 'ready';
  const rows: SupplierRow[] = (data?.parties ?? []).map((p) => ({ id: p.id, p }));
  const columns: DataColumn<SupplierRow>[] = [
    { key: 'name', label: t('المورد', 'Supplier'), kind: 'text', primary: true, phone: 'title', value: ({ p }) => supplierName(p, isAr),
      render: ({ p }) => <span className="break-words">{supplierName(p, isAr)}</span> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: ({ p }) => tradeOf(p.trade).status,
      render: ({ p }) => { const s = tradeOf(p.trade).status; return <Chip tone={STATUS_TONE[s]}>{word(TRADE_STATUS, s, isAr)}</Chip>; } },
    { key: 'cr', label: t('السجل التجاري', 'Commercial registration'), kind: 'text', phone: 'fact', value: ({ p }) => p.cr_number ?? '—',
      render: ({ p }) => (p.cr_number ? <Code>{p.cr_number}</Code> : <span>—</span>) },
    { key: 'categories', label: t('الفئات', 'Categories'), kind: 'text', phone: 'fact', value: ({ p }) => (tradeOf(p.trade).categories ?? []).join(isAr ? '، ' : ', ') || '—' },
    { key: 'bank', label: t('الحساب البنكي', 'Bank account'), kind: 'text', phone: 'fact',
      value: ({ p }) => (p.has_verified_bank ? t('حساب بنكي متحقق منه', 'Verified bank account') : t('لا حساب متحقق منه', 'No verified bank account')) },
  ];
  const addButton = data?.can.create && status === 'ready'
    ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={newSupplier}>{t('مورد جديد', 'New supplier')}</Button> : undefined;
  const openParty = open ? data?.parties.find((p) => p.id === open) ?? null : null;

  return <div className="proc-std" dir={dir} aria-label={t('الموردون', 'Suppliers')}>
    {adding && <AddSupplierPage onClose={toList} onDone={async () => { toList(); await loaded.reload(); }} />}
    {open && !adding && <SupplierRecord party={openParty} loading={!data && !loaded.error} canTrade={Boolean(data?.can.trade)} onBack={toList}
      onChanged={() => void loaded.reload()} />}
    <div className="proc-std" hidden={!showingList}>
      <PageTop title={t('الموردون', 'Suppliers')} count={status === 'ready' ? data?.parties.length : undefined} phone={narrow} action={addButton}
        help={{topic:t('الموردون', 'Suppliers'),content:<p>{t('قائمة الأطراف الخارجية المشتركة؛ البيانات البنكية لدى المالية.', 'The shared list of outside parties; bank details belong to Finance.')}</p>}} />
      <ScreenState status={status}
        loading={{ variant: 'list', label: t('جارٍ تحميل الموردين', 'Loading suppliers') }}
        empty={{
          message: [t('لا يوجد موردون بعد. يظهر هنا كل مورد يُضاف إلى قائمة الأطراف المشتركة.', 'No suppliers yet. Every supplier added to the shared list of parties will appear here.'),
            data?.can.create ? t('يمكنك إضافة أول مورد الآن.', 'You can add the first one now.') : ''].filter(Boolean).join(' '),
          action: data?.can.create ? { label: t('مورد جديد', 'New supplier'), icon: <icons.plus />, onClick: newSupplier } : undefined,
        }}
        failed={{ message: loaded.error || t('لم نتمكن من تحميل الموردين. لم يتغير شيء. اضغط «إعادة المحاولة».', 'We could not load the suppliers. Nothing changed. Press “Try again”.'), onRetry: loaded.retry, attempt: loaded.attempt }}>
        <div className="proc-std-stack">
          <div className="proc-std-row">
            <Button tone="quiet" icon={<icons.retry />} busy={loaded.loading} onClick={() => void loaded.reload()}>{t('تحديث', 'Refresh')}</Button>
          </div>
          <LoadFailure loaded={loaded} />
          {/* One search box, no quick chips: the list has none to offer (P8.2); the count is the result count. */}
          <TextField type="search" label={t('بحث بالاسم أو السجل التجاري أو الرقم الضريبي', 'Search by name, commercial registration or VAT number')}
            value={list.search} onChange={list.setSearch} dir="auto" />
          {filtered && <p className="proc-std-quiet" role="status">{rows.length
            ? t(`النتائج: ${rows.length}`, `Results: ${rows.length}`)
            : t('لا يوجد مورد بهذا البحث. غيّر البحث أو امسحه.', 'No supplier matches this search. Change or clear it.')}</p>}
          {filtered && rows.length === 0 && <div><Button tone="secondary" onClick={list.clear}>{t('مسح البحث', 'Clear the search')}</Button></div>}
          <DataList rows={rows} columns={columns} onOpen={(row) => openSupplier(row.id)} total={rows.length} filtered={filtered} resetKey={search}
            limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}
            quietRow={({ p }) => tradeOf(p.trade).status === 'suspended'} empty={{ text: t('لا يوجد موردون.', 'No suppliers.') }} />
        </div>
      </ScreenState>
      {showingList && <PhoneBottom>{addButton}</PhoneBottom>}
    </div>
  </div>;
}

// ---------------------------------------------------------------- a new supplier (L4)

function AddSupplierPage({ onDone, onClose }: { onDone: () => Promise<void>; onClose: () => void }) {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const formHandle = useStandardForm();
  const key = useMemo(() => partyRequestKey(), []);
  const [f, setF] = useState({ name_ar: '', name_en: '', cr_number: '', vat_number: '', phone: '', email: '', city: '' });
  const [similar, setSimilar] = useState<SimilarParty[]>([]);
  const action = useProcAction();
  const focusRef = useFocusTitle<HTMLDivElement>('new-supplier');
  const title = t('مورد جديد', 'New supplier');
  const listName = t('الموردون', 'Suppliers');
  const add = () => action.run('add', async () => {
    const saved = await api.saveParty(null, null, { kind: 'company', ...f, trade: { status: 'provisional' } }, key);
    setSimilar(saved.similar);
    if (saved.similar.length === 0) await onDone();
  });
  const added = similar.length > 0;
  const addButton = <Button type="button" icon={<icons.plus />} fullWidth={narrow} busy={action.busy === 'add'} disabled={added}
    onClick={() => { if (formHandle.check()) void add(); }}>{t('إضافة المورد', 'Add the supplier')}</Button>;
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={listName} onBack={onClose} />
    <PageTop title={title} phone={narrow} breadcrumb={[{ label: listName, href: window.location.pathname, onClick: onClose }, { label: title }]} />
    <ActionFailure action={action} />
    {added && <div className="proc-std-stack" role="status">
      <Note tone="warn">{t('أُضيف المورد. أطراف بأسماء مشابهة (لا تُدمج):', 'The supplier was added. Parties with similar names (never merged):')} {similar.map((s) => supplierName(s, isAr)).join(isAr ? '، ' : ', ')}</Note>
      <div className="proc-std-row"><Button tone="main" onClick={() => void onDone()}>{t('العودة إلى الموردين', 'Back to the suppliers')}</Button></div>
    </div>}
    <StandardForm form={formHandle} className="proc-std-stack" onSubmit={() => { if (!added) void add(); }}>
      <FormRow>
        <TextField label={t('الاسم بالعربية', 'Arabic name')} value={f.name_ar} maxLength={200} onChange={set('name_ar')} />
        <TextField label={t('الاسم بالإنجليزية', 'English name')} value={f.name_en} maxLength={200} dir="ltr" onChange={set('name_en')} />
      </FormRow>
      <FormRow>
        <TextField label={t('السجل التجاري (10 أرقام)', 'Commercial registration (10 digits)')} value={f.cr_number} inputMode="numeric" dir="ltr" onChange={set('cr_number')} />
        <TextField label={t('الرقم الضريبي (15 رقماً)', 'VAT number (15 digits)')} value={f.vat_number} inputMode="numeric" dir="ltr" onChange={set('vat_number')} />
      </FormRow>
      <FormRow>
        <TextField label={t('الجوال', 'Phone')} value={f.phone} type="tel" inputMode="tel" dir="ltr" onChange={set('phone')} />
        <TextField label={t('البريد', 'Email')} value={f.email} type="email" dir="ltr" onChange={set('email')} />
      </FormRow>
      <TextField label={t('المدينة', 'City')} value={f.city} maxLength={120} onChange={set('city')} />
      {!added && !narrow && <div className="proc-std-actions">{addButton}<Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
      {!added && narrow && <div><Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
    </StandardForm>
    {!added && <PhoneBottom>{addButton}</PhoneBottom>}
  </div>;
}

// ---------------------------------------------------------------- the supplier (L2)

function SupplierRecord({ party, loading, canTrade, onBack, onChanged }: { party: Party | null; loading: boolean; canTrade: boolean; onBack: () => void; onChanged: () => void }) {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const focusRef = useFocusTitle<HTMLDivElement>(`supplier-${party?.id ?? ''}`);
  const listName = t('الموردون', 'Suppliers');
  const current = party ? tradeOf(party.trade) : null;
  const title = party ? supplierName(party, isAr) : t('المورد', 'Supplier');
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={listName} onBack={onBack} />
    <PageTop title={title} phone={narrow} breadcrumb={[{ label: listName, href: window.location.pathname, onClick: onBack }, { label: title }]}
      subtitle={party?.cr_number ? <>{t('س.ت', 'CR')} <Code>{party.cr_number}</Code></> : undefined} />
    <ScreenState status={party ? 'ready' : loading ? 'loading' : 'empty'} loading={{ variant: 'record-body', label: t('جارٍ تحميل المورد', 'Loading the supplier') }}
      empty={{ message: t('لم يعد هذا المورد في القائمة. ارجع إلى الموردين وابحث عنه من جديد.', 'This supplier is no longer in the list. Go back to the suppliers and search again.'),
        action: { label: t('العودة إلى الموردين', 'Back to the suppliers'), onClick: onBack } }}
      failed={{ message: t('لم نتمكن من فتح المورد.', 'We could not open the supplier.'), onRetry: onBack }}>
      {party && current && <div className="proc-std-stack">
        <div className="proc-std-row">
          <Chip tone={STATUS_TONE[current.status]}>{word(TRADE_STATUS, current.status, isAr)}</Chip>
          {(current.categories ?? []).map((c) => <Chip key={c} tone="sand">{c}</Chip>)}
          <Chip tone={party.has_verified_bank ? 'success' : 'quiet'}>{party.has_verified_bank ? t('حساب بنكي متحقق منه', 'Verified bank account') : t('لا حساب متحقق منه', 'No verified bank account')}</Chip>
        </div>
        <Card id="proc-supplier-details" title={t('بيانات المورد', 'Supplier details')}>
          <Facts items={[
            { label: t('الرقم الضريبي', 'VAT number'), value: party.vat_number ? <Code>{party.vat_number}</Code> : '—' },
            { label: t('الجوال', 'Phone'), value: party.phone ? <Code>{phone(party.phone)}</Code> : '—' },
            { label: t('المدينة', 'City'), value: party.city ?? '—' },
            // The trade details are read here only by those who cannot change them; the others see them once, in the form below.
            !canTrade && { label: t('مدة التوريد', 'Lead time'), value: <>{current.lead_time_days ?? '—'} {t('يوم', 'days')}</> },
            !canTrade && { label: t('مدة السداد', 'Payment terms'), value: <>{current.payment_terms_days ?? '—'} {t('يوم', 'days')}</> },
            !canTrade && { label: t('جهة التواصل', 'Contact'), value: [current.contact_name, current.contact_phone ? phone(current.contact_phone) : null].filter(Boolean).join(' · ') || '—' },
            !canTrade && !!current.status_reason && { label: t('سبب الإيقاف', 'Why suspended'), value: current.status_reason, wide: true },
          ]} />
        </Card>
        {canTrade && <TradeForm key={party.id} party={party} onChanged={onChanged} />}
      </div>}
    </ScreenState>
  </div>;
}

function TradeForm({ party, onChanged }: { party: Party; onChanged: () => void }) {
  const { t, isAr } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const formHandle = useStandardForm();
  const current = tradeOf(party.trade);
  const [f, setF] = useState({ status: current.status, status_reason: current.status_reason ?? '', categories: (current.categories ?? []).join('، '),
    lead_time_days: current.lead_time_days?.toString() ?? '', payment_terms_days: current.payment_terms_days?.toString() ?? '',
    contact_name: current.contact_name ?? '', contact_phone: current.contact_phone ?? '', notes: current.notes ?? '' });
  const [saved, setSaved] = useState(false);
  const action = useProcAction();
  const save = () => action.run('trade', async () => {
    const trade: TradeDetails = { status: f.status, ...(f.status === 'suspended' ? { status_reason: f.status_reason } : {}),
      categories: f.categories.split(/[,،]/).map((c) => c.trim()).filter(Boolean),
      ...(f.lead_time_days ? { lead_time_days: Number(asciiNumber(f.lead_time_days)) } : {}), ...(f.payment_terms_days ? { payment_terms_days: Number(asciiNumber(f.payment_terms_days)) } : {}),
      ...(f.contact_name ? { contact_name: f.contact_name } : {}), ...(f.contact_phone ? { contact_phone: f.contact_phone } : {}), ...(f.notes ? { notes: f.notes } : {}) };
    await api.saveTrade(party.id, party.version, trade);
    setSaved(true);
  }, onChanged);
  const saveButton = <Button type="button" fullWidth={narrow} busy={action.busy === 'trade'} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}
    onClick={() => { if (formHandle.check()) void save(); }}>{t('حفظ البيانات التجارية', 'Save the trade details')}</Button>;
  return <Card id="proc-supplier-trade" title={t('البيانات التجارية', 'Trade details')}>
    <ActionFailure action={action} />
    <StandardForm form={formHandle} className="proc-std-stack" onSubmit={() => { void save(); }}>
      <div className="proc-std-choice">
        <span className="proc-std-choice__label">{t('حالة المورد', 'Supplier status')}</span>
        <ChoiceButtons label={t('حالة المورد', 'Supplier status')} value={f.status} onChange={(v) => setF({ ...f, status: v as TradeDetails['status'] })}
          options={(['approved', 'provisional', 'suspended'] as const).map((s) => ({ value: s, label: word(TRADE_STATUS, s, isAr) }))} />
      </div>
      {f.status === 'suspended' && <TextField label={t('سبب الإيقاف', 'Why suspended')} value={f.status_reason} maxLength={500} required
        validate={(v) => (v.trim() ? undefined : t('اكتب سبب الإيقاف.', 'Write why it is suspended.'))} onChange={(v) => setF({ ...f, status_reason: v })} />}
      <TextField label={t('الفئات (افصل بفاصلة)', 'Categories (separate with commas)')} value={f.categories} onChange={(v) => setF({ ...f, categories: v })} />
      <FormRow>
        <TextField label={t('مدة التوريد (أيام)', 'Lead time (days)')} value={f.lead_time_days} inputMode="numeric" dir="ltr" onChange={(v) => setF({ ...f, lead_time_days: v })} />
        <TextField label={t('مدة السداد (أيام)', 'Payment terms (days)')} value={f.payment_terms_days} inputMode="numeric" dir="ltr" onChange={(v) => setF({ ...f, payment_terms_days: v })} />
      </FormRow>
      <FormRow>
        <TextField label={t('اسم جهة التواصل', 'Contact name')} value={f.contact_name} maxLength={120} onChange={(v) => setF({ ...f, contact_name: v })} />
        <TextField label={t('جوال جهة التواصل', 'Contact phone')} value={f.contact_phone} type="tel" inputMode="tel" dir="ltr" onChange={(v) => setF({ ...f, contact_phone: v })} />
      </FormRow>
      <TextField label={t('ملاحظات', 'Notes')} value={f.notes} maxLength={1000} textarea rows={3} onChange={(v) => setF({ ...f, notes: v })} />
      <Note>{t('المورد الموقوف لا يُسجل له عرض ولا يُرسى عليه.', 'A suspended supplier gets no new quotes and no awards.')}</Note>
      {!narrow && <div className="proc-std-actions">{saveButton}</div>}
    </StandardForm>
    <PhoneBottom>{saveButton}</PhoneBottom>
  </Card>;
}
