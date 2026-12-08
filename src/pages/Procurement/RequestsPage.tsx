/**
 * Procurement → «الطلبات»: a site team raises what it needs and follows it; someone else approves
 * the need; company-paid repairs from Property management are taken on here (one request per
 * repair) and Property management hears when it is ordered and received.
 *
 * On the design standard: the list is L1 (title with count, search and quick chips, cards on a phone and a table
 * on a computer, late requests first); an opened request is its record (L2) with one main button for its next step;
 * the request form is a form page (L4) and every reason, the cost box and the history open as a sheet (L5).
 * The open request and the form are kept in the URL with the list's search and chips (F5).
 */
import { useContext, useMemo, useState } from 'react';
import { ProcApiContext, procRequestKey, type ProcRequest, type Row } from '@/lib/procurement/api';
import { OUTCOME, ORIGIN, REQUEST_STAGE, personName, word } from '@/lib/procurement/labels';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { useDraft } from '@/components/ui/standard/useDraft';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import {
  ActionFailure, CapNote, Card, Chip, Code, LIST_CAP, cameFrom, countText, useFocusTitle, writeParams, Day, Facts, HistoryButton, LineTable, LoadFailure, Note, OffNote, PhoneBack, PhoneBottom, ProcFiles,
  ProjectChoice, QtyUnit, ReasonSheet, asciiNumber, lateLine, procTone, riyadhToday, text, useKeepScroll, useProcAction, useProcData, useProcWords,
} from './standardParts';

const STAGE_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'quiet'> = {
  draft: 'quiet', submitted: 'warn', approved: 'info', packaged: 'info', ordered: 'info', received: 'good', rejected: 'bad', cancelled: 'quiet',
};
/** A request in one of these stages is finished: never late, drawn quieter when cancelled or rejected. */
const FINISHED = new Set(['received', 'rejected', 'cancelled']);

interface RequestRow extends DataRow { r: ProcRequest }

export default function RequestsPage() {
  const { t, isAr, language, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const list = useListState('proc-requests', { extras: ['open', 'form'], pageSize: 50 });
  const mine = list.filters.includes('mine');
  const closed = list.filters.includes('closed');
  const search = list.search;
  const loaded = useProcData((api) => api.requests({ mine, closed, search }), [mine, closed, search]);
  const data = loaded.data;
  const open = list.extras.open ?? '';
  const form = list.extras.form ?? '';
  // The form opens only for those who may raise a request, as the old button did, even from a typed address.
  const creating = form === 'new' && Boolean(data?.can.create);
  const showingList = !open && !creating;
  const rememberScroll = useKeepScroll(showingList);
  // C1: each step into a record or form is a history entry, so system back returns to where the person was.
  const go = (next: { open?: string; form?: string }, mode: 'push' | 'replace' | 'set') => {
    const open = next.open ?? '';
    const form = next.form ?? '';
    if (mode !== 'set') writeParams({ 'proc-requests-x-open': open, 'proc-requests-x-form': form }, mode);
    list.setExtra('open', open);
    list.setExtra('form', form);
  };
  /** Back one step: the browser's own back when this screen opened the step, else straight to `fallback`. */
  const back = (fallback: { open?: string; form?: string }) => {
    if (cameFrom({ 'proc-requests-x-open': fallback.open ?? '', 'proc-requests-x-form': fallback.form ?? '' })) window.history.back();
    else go(fallback, 'set');
  };
  const toList = () => back({});
  const openRequest = (id: string) => { rememberScroll(); go({ open: id }, 'push'); };
  const newRequest = () => { rememberScroll(); go({ form: 'new' }, 'push'); };

  const filtered = Boolean(search.trim()) || mine || closed;
  const capped = (data?.requests.length ?? 0) >= LIST_CAP;
  const status: ScreenStatus = !data ? (loaded.error ? 'failed' : 'loading')
    : data.requests.length === 0 && data.incoming.length === 0 && !filtered ? 'empty' : 'ready';
  const now = Date.now();
  const rows: RequestRow[] = (data?.requests ?? []).map((r) => ({ id: r.id, r }));
  const columns: DataColumn<RequestRow>[] = [
    {
      key: 'request', label: t('الطلب', 'Request'), kind: 'text', primary: true, phone: 'title',
      value: (row) => `${row.r.number} ${row.r.title}`,
      render: ({ r }) => <span className="flex flex-col items-start gap-1">
        <Num className="text-sm font-bold text-brand-earth">{r.number}</Num>
        <span className="break-words">{r.title}</span>
        {r.origin === 'repair' && <Chip tone="sand">{word(ORIGIN, r.origin, isAr)}</Chip>}
        {/* A line, not a chip: the words are long and a chip keeps one line, so a narrow card would cut it. */}
        {r.repair?.pending_update && <span className="text-sm font-bold text-brand-earth break-words">{t('تحديث لإدارة الأملاك ينتظر', 'Update to Property management waiting')}</span>}
      </span>,
    },
    { key: 'stage', label: t('المرحلة', 'Stage'), kind: 'status', phone: 'chip', value: (row) => row.r.stage,
      render: ({ r }) => <Chip tone={procTone(STAGE_TONE[r.stage] ?? 'quiet')}>{word(REQUEST_STAGE, r.stage, isAr)}</Chip> },
    { key: 'project', label: t('المشروع', 'Project'), kind: 'text', phone: 'fact', value: (row) => row.r.project?.name ?? '—' },
    { key: 'cost', label: t('رمز التكلفة', 'Cost code'), kind: 'text', phone: 'fact',
      value: (row) => row.r.cost_code ?? t('بلا رمز تكلفة', 'no cost code'),
      render: ({ r }) => (r.cost_code ? <bdi dir="ltr">{r.cost_code}</bdi> : <span>{t('بلا رمز تكلفة', 'no cost code')}</span>) },
    { key: 'need', label: t('مطلوب قبل', 'Need by'), kind: 'date', phone: 'fact', value: (row) => row.r.need_by ?? '',
      render: ({ r }) => (r.need_by ? <Day value={r.need_by} /> : <span>—</span>) },
  ];
  const addButton = data?.can.create && status === 'ready'
    ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={newRequest}>{t('طلب جديد', 'New request')}</Button> : undefined;

  return <div className="proc-std" dir={dir} aria-label={t('الطلبات', 'Requests')}>
    {/* BW-2: a saved draft opens straight away, in place of the form, with «إرسال للاعتماد» as its next step. */}
    {creating && <RequestFormPage onClose={toList} onSaved={async (saved) => {
      if (saved?.id) go({ open: String(saved.id) }, 'replace'); else toList();
      await loaded.reload();
    }} />}
    {open && !creating && <RequestRecord id={open} editing={form === 'edit'} onBack={() => back({})}
      onEdit={(editing) => (editing ? go({ open, form: 'edit' }, 'push') : back({ open }))} onChanged={() => void loaded.reload()} />}
    <div className="proc-std" hidden={!showingList}>
      <PageTop title={<>{t('طلبات الشراء', 'Purchase requests')}{capped && <> <Num className="standard-page-top__count">{countText(data?.requests.length)}</Num></>}</>}
        count={status === 'ready' && !capped ? data?.requests.length : undefined}
        help={{topic:t('طلبات الشراء', 'Purchase requests'),content:<p>{t('يعتمد الاحتياجَ شخصٌ غير من رفعه.', 'Someone other than its requester approves the need.')}</p>}} action={addButton} phone={narrow} />
      <ScreenState status={status}
        loading={{ variant: 'list', label: t('جارٍ تحميل الطلبات', 'Loading requests') }}
        empty={{
          message: [t('لا توجد طلبات بعد. سيظهر هنا كل طلب شراء يُرفع.', 'No requests yet. Every purchase request raised will appear here.'),
            data?.can.create ? t('يمكنك رفع أول طلب الآن.', 'You can raise the first one now.') : ''].filter(Boolean).join(' '),
          action: data?.can.create ? { label: t('طلب جديد', 'New request'), icon: <icons.plus />, onClick: newRequest } : undefined,
        }}
        failed={{ message: loaded.error || t('لم نتمكن من تحميل الطلبات. لم يتغير شيء. اضغط «إعادة المحاولة».', 'We could not load the requests. Nothing changed. Press “Try again”.'), onRetry: loaded.retry, attempt: loaded.attempt }}>
        <div className="proc-std-stack">
          <div className="proc-std-row">
            <Button tone="quiet" icon={<icons.retry />} busy={loaded.loading} onClick={() => void loaded.reload()}>{t('تحديث', 'Refresh')}</Button>
          </div>
          <LoadFailure loaded={loaded} />
          <OffNote on={data?.can.on} />
          <CapNote count={data?.requests.length} />
          {data && data.incoming.length > 0 && <Incoming items={data.incoming} canTake={data.can.take_repairs} onChanged={() => void loaded.reload()} onOpen={openRequest} />}
          <ListControls
            views={[]}
            activeView=""
            onViewChange={() => undefined}
            search={list.search}
            onSearchChange={list.setSearch}
            searchLabel={t('بحث برقم الطلب أو عنوانه أو رمز التكلفة', 'Search by number, title or cost code')}
            searchPlaceholder={t('بحث برقم الطلب أو عنوانه أو رمز التكلفة', 'Search by number, title or cost code')}
            quickFilters={[{ key: 'mine', label: t('طلباتي فقط', 'Mine only') }, { key: 'closed', label: t('عرض الملغى والمرفوض', 'Show cancelled and rejected') }]}
            activeFilters={list.filters}
            onActiveFiltersChange={list.setFilters}
            resultCount={rows.length}
            onClearFilters={list.clear}
          />
          <DataList
            rows={rows}
            columns={columns}
            onOpen={(row) => openRequest(row.id)}
            lateReason={({ r }) => (FINISHED.has(r.stage) || !r.need_by ? undefined : lateLine(t('مطلوب قبل', 'Need by'), r.need_by, language, now))}
            quietRow={({ r }) => r.stage === 'cancelled' || r.stage === 'rejected'}
            total={rows.length}
            filtered={filtered}
            resetKey={`${search}|${list.filters.join(',')}`}
            limit={list.limit}
            onLimitChange={list.setLimit}
            sort={list.sort}
            onSortChange={list.setSort}
            empty={{ text: t('لا توجد طلبات.', 'No requests.') }}
          />
        </div>
      </ScreenState>
      {showingList && <PhoneBottom>{addButton}</PhoneBottom>}
    </div>
  </div>;
}

// ---------------------------------------------------------------- company-paid repairs

function Incoming({ items, canTake, onChanged, onOpen }: { items: Row[]; canTake: boolean; onChanged: () => void; onOpen: (id: string) => void }) {
  const { t, isAr } = useProcWords();
  const api = useContext(ProcApiContext);
  const [refusing, setRefusing] = useState<string | null>(null);
  const [result, setResult] = useState<{ text: string; request?: string } | null>(null);
  const action = useProcAction();
  return <Card id="proc-incoming" title={t('صيانة على حساب الشركة من إدارة الأملاك', 'Company-paid repairs from Property management')}>
    <Note>{t('تشتري المشتريات أعمال الصيانة التي تتحملها الشركة فقط؛ ما يتحمله المالك أو المستأجر يُرفض تلقائياً.', 'Procurement buys only repairs the company pays for; one paid by the owner or tenant is refused automatically.')}</Note>
    <ActionFailure action={action} />
    {/* W3 / rule 6: the result shows here in the page, never as a toast over the phone's bottom bar. */}
    {result && <div className="proc-std-row" role="status">
      <p className="proc-std-consequence">{result.text}</p>
      {result.request && <Button tone="quiet" onClick={() => onOpen(result.request!)}>{t('فتح الطلب', 'Open the request')}</Button>}
    </div>}
    <ul className="proc-std-lines">{items.map((h) => {
      const p = (h.payload ?? {}) as Row;
      const id = String(h.id);
      const canAnswer = (h.can as { answer?: boolean } | undefined)?.answer;
      return <li key={id} className="proc-std-stack">
        <h3>{text(p.scope)}</h3>
        <p className="proc-std-quiet">{t('أرسلها', 'Sent by')} {personName(h.opened_by as never, isAr)}{p.need_by ? <> · {t('مطلوب قبل', 'need by')} <Day value={text(p.need_by)} /></> : null}</p>
        {canTake && canAnswer && <div className="proc-std-actions">
          <Button tone="secondary" busy={action.busy === `take-${id}`} disabled={action.busy !== null} onClick={() => void action.run(`take-${id}`, async () => {
            const res = await api.requestAction('take_repair', { handoff_id: h.id });
            const made = (res.request as { id?: string } | undefined)?.id;
            setResult(res.refused ? { text: t('رُفضت: الصيانة ليست على حساب الشركة أو قيد الشراء.', 'Refused: the repair is not company-paid, or is already being bought.') }
              : { text: t('أُنشئ طلب شراء.', 'A request was created.'), request: made });
          }, onChanged)}>{t('استلام وإنشاء طلب', 'Take on as a request')}</Button>
          <Button tone="quiet" onClick={() => setRefusing(id)}>{t('رفض', 'Refuse')}</Button>
        </div>}
        {canTake && !canAnswer && <p className="proc-std-quiet">{(h as { receiver_on?: boolean }).receiver_on === false
          ? t('المشتريات متوقفة، فلا تُستلم الآن.', 'Procurement is off, so it cannot be taken on now.')
          : t('أرسلتَ هذه الصيانة من إدارة الأملاك، فيستلمها زميل آخر.', 'You sent this repair from Property management, so a colleague takes it on.')}</p>}
        {refusing === id && <ReasonSheet title={t('رفض الصيانة', 'Refuse the repair')} label={t('سبب الرفض (يصل لإدارة الأملاك)', 'Why it is refused (Property management sees this)')}
          action={t('رفض', 'Refuse')} consequence={text(p.scope)} onClose={() => setRefusing(null)}
          onSubmit={async (reason) => { await api.requestAction('refuse_repair', { handoff_id: h.id, reason }); onChanged(); }} />}
      </li>;
    })}</ul>
  </Card>;
}

// ---------------------------------------------------------------- the request form (L4)

interface LineDraft { description: string; qty: string; unit: string; notes: string }
interface RequestDraft { title: string; project_id: string; building: string; cost_code: string; need_by: string; notes: string; lines: LineDraft[] }
const EMPTY_LINE: LineDraft = { description: '', qty: '', unit: '', notes: '' };

function RequestFormPage({ existing, onClose, onSaved }: { existing?: ProcRequest; onClose: () => void; onSaved: (saved?: Row) => Promise<void> }) {
  const { t, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const projects = useProcData((a) => a.projects(''), []);
  const key = useMemo(() => procRequestKey(), []);
  const form = useStandardForm();
  const start: RequestDraft = {
    title: existing?.title ?? '', project_id: existing?.project?.id ?? '', building: existing?.building ?? '', cost_code: existing?.cost_code ?? '',
    need_by: existing?.need_by ?? '', notes: existing?.notes ?? '',
    lines: existing?.lines.map((l) => ({ description: l.description, qty: l.qty, unit: l.unit, notes: l.notes ?? '' })) ?? [{ ...EMPTY_LINE }],
  };
  // L4.4: what is typed stays as a draft; an edit's draft is dropped once the request changed since.
  const [f, setF, clearDraft] = useDraft<RequestDraft>(existing ? `procurement-request-${existing.id}` : 'procurement-request-new', start,
    { baseVersion: existing ? String(existing.version) : null });
  const [saved, setSaved] = useState<Row | null>(null);
  const action = useProcAction();
  const focusRef = useFocusTitle<HTMLDivElement>(existing ? `edit-${existing.id}` : 'new');
  const setLine = (i: number, patch: Partial<LineDraft>) => setF((cur) => ({ ...cur, lines: cur.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const required = (ar: string, en: string) => (v: string) => (v.trim() ? undefined : t(ar, en));
  const qtyCheck = (v: string) => {
    const n = Number(asciiNumber(v.trim()));
    return v.trim() && Number.isFinite(n) && n > 0 ? undefined : t('اكتب الكمية رقماً أكبر من صفر.', 'Write the quantity as a number above zero.');
  };
  const save = async () => {
    if (!form.check()) return;
    let result: Row = {};
    const ok = await action.run('save', async () => { result = await api.requestAction('save', {
      ...(existing ? { id: existing.id, version: existing.version } : { request_key: key }),
      title: f.title, project_id: f.project_id, building: f.building, cost_code: f.cost_code, need_by: f.need_by, notes: f.notes,
      lines: f.lines.map((l) => ({ ...l, qty: asciiNumber(l.qty) })),
    }); });
    if (ok) { clearDraft(); setSaved(result ?? {}); }
  };
  const title = existing ? t('تعديل الطلب', 'Edit the request') : t('طلب جديد', 'New request');
  const back = existing ? existing.number : t('طلبات الشراء', 'Purchase requests');
  const saveButton = <Button type="button" fullWidth={narrow} busy={action.busy === 'save'} disabled={Boolean(saved)} result={saved ? 'saved' : undefined} savable
    onResultEnd={() => void onSaved(saved ?? undefined)} onClick={() => void save()}>{existing ? t('حفظ التعديل', 'Save changes') : t('حفظ كمسودة', 'Save as draft')}</Button>;
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={back} onBack={onClose} />
    <PageTop title={title} phone={narrow} breadcrumb={[{ label: back, href: window.location.pathname, onClick: onClose }, { label: title }]} />
    <ActionFailure action={action} />
    <StandardForm form={form} className="proc-std-stack" onSubmit={() => { void save(); }}>
      <TextField label={t('ما المطلوب', 'What is needed')} value={f.title} maxLength={160} required validate={required('اكتب ما المطلوب.', 'Write what is needed.')}
        onChange={(v) => setF((cur) => ({ ...cur, title: v }))} />
      <ProjectChoice projects={projects.data} value={f.project_id} onChange={(id) => setF((cur) => ({ ...cur, project_id: id }))} recentKey="procurement-request-project" />
      <FormRow>
        <TextField label={t('المبنى', 'Building')} value={f.building} maxLength={80} onChange={(v) => setF((cur) => ({ ...cur, building: v }))} />
        <TextField label={t('رمز التكلفة', 'Cost code')} value={f.cost_code} maxLength={40} dir="ltr" onChange={(v) => setF((cur) => ({ ...cur, cost_code: v }))} />
      </FormRow>
      <DatePicker label={t('مطلوب قبل', 'Need by')} value={f.need_by} min={riyadhToday()} optional onChange={(v) => setF((cur) => ({ ...cur, need_by: v }))} />
      <TextField label={t('ملاحظات', 'Notes')} value={f.notes} maxLength={2000} textarea rows={3} onChange={(v) => setF((cur) => ({ ...cur, notes: v }))} />
      <fieldset className="proc-std-fieldset">
        <legend>{t('البنود', 'Lines')}</legend>
        {f.lines.map((l, i) => <div key={i} className="proc-std-line-form">
          <div className="proc-std-line-form__head">
            <span>{t('البند', 'Line')} <Num>{i + 1}</Num></span>
            {f.lines.length > 1 && <IconButton label={t('حذف البند', 'Remove line')} icon={<icons.close />}
              onClick={() => setF((cur) => ({ ...cur, lines: cur.lines.filter((_, j) => j !== i) }))} />}
          </div>
          <TextField label={t('الوصف', 'Description')} value={l.description} maxLength={300} required validate={required('اكتب وصف البند.', 'Write the line\'s description.')}
            onChange={(v) => setLine(i, { description: v })} />
          <FormRow keepTogether>
            <TextField label={t('الكمية', 'Qty')} value={l.qty} inputMode="decimal" dir="ltr" required validate={qtyCheck} onChange={(v) => setLine(i, { qty: v })} />
            <TextField label={t('الوحدة', 'Unit')} value={l.unit} maxLength={20} required validate={required('اكتب الوحدة، مثل طن أو قطعة.', 'Write the unit, such as ton or piece.')} onChange={(v) => setLine(i, { unit: v })} />
          </FormRow>
        </div>)}
        <div><Button tone="secondary" icon={<icons.plus />} onClick={() => setF((cur) => ({ ...cur, lines: [...cur.lines, { ...EMPTY_LINE }] }))}>{t('بند', 'Line')}</Button></div>
      </fieldset>
      {!narrow && <div className="proc-std-actions">{saveButton}<Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
      {narrow && <div><Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
    </StandardForm>
    <PhoneBottom>{saveButton}</PhoneBottom>
  </div>;
}

// ---------------------------------------------------------------- project and cost code (L5)

function CostSheet({ r, onClose, onDone }: { r: ProcRequest; onClose: () => void; onDone: () => Promise<void> }) {
  const { t, dir } = useProcWords();
  const api = useContext(ProcApiContext);
  const projects = useProcData((a) => a.projects(''), []);
  const [f, setF] = useState({ project_id: r.project?.id ?? '', building: r.building ?? '', cost_code: r.cost_code ?? '' });
  const action = useProcAction();
  const save = () => action.run('cost', () => api.requestAction('save', { id: r.id, version: r.version, ...f }), onDone);
  return <Overlay open onClose={onClose} title={t('المشروع ورمز التكلفة', 'Project and cost code')} closeBlocked={action.busy !== null}
    primary={{ label: t('حفظ', 'Save'), busy: action.busy !== null, onClick: async () => { await save(); } }}
    secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <div className="proc-std-stack" dir={dir}>
      <ActionFailure action={action} />
      <ProjectChoice projects={projects.data} value={f.project_id} onChange={(id) => setF({ ...f, project_id: id })} recentKey="procurement-request-project" />
      <TextField label={t('المبنى', 'Building')} value={f.building} maxLength={80} onChange={(v) => setF({ ...f, building: v })} />
      <TextField label={t('رمز التكلفة', 'Cost code')} value={f.cost_code} maxLength={40} dir="ltr" onChange={(v) => setF({ ...f, cost_code: v })} />
    </div>
  </Overlay>;
}

// ---------------------------------------------------------------- the request (L2)

function RequestRecord({ id, editing, onBack, onEdit, onChanged }: { id: string; editing: boolean; onBack: () => void; onEdit: (editing: boolean) => void; onChanged: () => void }) {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const loaded = useProcData((a) => a.request(id), [id]);
  const focusRef = useFocusTitle<HTMLDivElement>(`request-${id}-${editing}`);
  // UIR-9: the form page opens at its top; back from it puts the record's scroll back.
  const rememberRecord = useKeepScroll(!editing);
  const [sheet, setSheet] = useState<'cost' | 'reject' | 'cancel' | null>(null);
  const action = useProcAction();
  const r = loaded.data;
  const done = async () => { setSheet(null); await loaded.reload(); onChanged(); };
  const listName = t('طلبات الشراء', 'Purchase requests');
  if (r && editing && r.can?.edit) {
    return <RequestFormPage existing={r} onClose={() => onEdit(false)} onSaved={async () => { onEdit(false); await done(); }} />;
  }
  const status: ScreenStatus = r ? 'ready' : loaded.error ? 'failed' : 'loading';
  const can = r?.can ?? { edit: false, set_cost: false, submit: false, approve: false, cancel: false, sync_repair: false, history: false };
  const syncs = Boolean(r?.repair?.pending_update && can.sync_repair);
  // L2.2 / P1.2: one main button for the next step; everything else is secondary or quiet.
  const main = can.approve ? 'approve' : can.submit ? 'submit' : syncs ? 'sync' : null;
  const submit = r && <Button tone={main === 'submit' ? 'main' : 'secondary'} busy={action.busy === 'submit'} disabled={action.busy !== null}
    onClick={() => void action.run('submit', () => api.requestAction('submit', { id: r.id, version: r.version }), done)}>{t('إرسال للاعتماد', 'Submit for approval')}</Button>;
  const approve = r && <Button tone="main" busy={action.busy === 'approve'} disabled={action.busy !== null}
    onClick={() => void action.run('approve', () => api.requestAction('approve', { id: r.id, version: r.version }), done)}>{t('اعتماد الاحتياج', 'Approve the need')}</Button>;
  const sync = r && <Button tone={main === 'sync' ? 'main' : 'secondary'} busy={action.busy === 'sync'} disabled={action.busy !== null}
    onClick={() => void action.run('sync', () => api.requestAction('sync_repair', { id: r.id }), done)}>{t('إبلاغ إدارة الأملاك', 'Update Property management')}</Button>;
  const title = r ? r.title : t('الطلب', 'Request');
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={listName} onBack={onBack} />
    <PageTop title={title} phone={narrow}
      subtitle={r ? <><Code>{r.number}</Code> · {r.project?.name ?? '—'} · {r.cost_code ? <Code>{r.cost_code}</Code> : t('بلا رمز تكلفة', 'no cost code')}</> : undefined}
      breadcrumb={[{ label: listName, href: window.location.pathname, onClick: onBack }, { label: r?.number ?? t('الطلب', 'Request') }]} />
    <ScreenState status={status} loading={{ variant: 'record-body', label: t('جارٍ تحميل الطلب', 'Loading the request') }}
      failed={{ message: loaded.error, onRetry: loaded.retry, attempt: loaded.attempt }}>
      {r && <div className="proc-std-stack">
        <div className="proc-std-row">
          <Chip tone={procTone(STAGE_TONE[r.stage] ?? 'quiet')}>{word(REQUEST_STAGE, r.stage, isAr)}</Chip>
          {r.origin === 'repair' && <Chip tone="sand">{word(ORIGIN, r.origin, isAr)}</Chip>}
          {r.repair?.pending_update && <Chip tone="sand">{t('تحديث لإدارة الأملاك ينتظر', 'Update to Property management waiting')}</Chip>}
        </div>
        <ActionFailure action={action} />
        {main && <Card id="proc-request-next" title={t('الخطوة التالية', 'Next step')} tone="next">
          {main === 'approve' && <>
            <p className="proc-std-quiet">{t('رفعه', 'Raised by')} {personName(r.requested_by, isAr)} · {t('يعتمد الاحتياجَ شخصٌ غير من رفعه.', 'Someone other than its requester approves the need.')}</p>
            <div className="proc-std-actions">{approve}<Button tone="secondary" onClick={() => setSheet('reject')}>{t('رفض', 'Reject')}</Button></div>
          </>}
          {main === 'submit' && <>
            <p className="proc-std-quiet">{t('الطلب مسودة، ولا يصل إلى من يعتمده حتى يُرسل.', 'The request is a draft; it reaches no approver until it is sent.')}</p>
            <div className="proc-std-actions">{submit}</div>
          </>}
          {main === 'sync' && r.repair && <>
            <p className="proc-std-quiet">{t('إدارة الأملاك تعرف أن الحالة:', 'Property management knows it as:')} <strong>{word(OUTCOME, r.repair.outcome, isAr)}</strong> · {t('الحالة الآن:', 'It is now:')} <strong>{word(OUTCOME, r.repair.wanted, isAr)}</strong></p>
            <div className="proc-std-actions">{sync}</div>
          </>}
        </Card>}
        {r.status === 'submitted' && !can.approve && <Note>{t('ينتظر اعتماد شخص غير صاحب الطلب.', 'Waiting for someone other than its requester to approve it.')}</Note>}
        <Card id="proc-request-details" title={t('التفاصيل', 'Details')}>
          <Facts items={[
            { label: t('صاحب الاحتياج', 'Requested by'), value: personName(r.requested_by, isAr) },
            { label: t('المبنى أو الوحدة', 'Building or unit'), value: [r.building, r.unit_label].filter(Boolean).join(' · ') || '—' },
            { label: t('الاعتماد', 'Approval'), value: r.approved_by ? <>{personName(r.approved_by, isAr)}{r.approval_mode === 'property' ? ` (${t('اعتمدته إدارة الأملاك', 'approved in Property management')})` : ''}</> : '—' },
            { label: t('مطلوب قبل', 'Need by'), value: r.need_by ? <Day value={r.need_by} /> : '—' },
            r.package && { label: t('الحزمة', 'Package'), value: <Num>{r.package.number}</Num> },
            r.order && { label: t('أمر الشراء', 'Order'), value: <Num>{r.order.number}</Num> },
            !!r.decision_note && { label: t('ملاحظة القرار', 'Decision note'), value: r.decision_note, wide: true },
            !!r.cancel_reason && { label: t('سبب الإلغاء', 'Why cancelled'), value: r.cancel_reason, wide: true },
            // Each line takes its own direction: a repair's cost is an Arabic line and an English line (R22-U-3).
            !!r.notes && { label: t('ملاحظات', 'Notes'), value: <span className="whitespace-pre-line [unicode-bidi:plaintext]">{r.notes}</span>, wide: true },
          ]} />
        </Card>
        <Card id="proc-request-lines" title={t('البنود', 'Lines')}>
          <LineTable label={t('البنود', 'Lines')} rows={r.lines} rowKey={(l) => l.id}
            title={(l) => <><Num>{l.line_no}</Num> · {l.description}</>}
            columns={[
              { key: 'qty', label: t('الكمية', 'Qty'), render: (l) => <QtyUnit qty={l.qty} /> },
              { key: 'unit', label: t('الوحدة', 'Unit'), render: (l) => l.unit },
            ]} />
        </Card>
        {r.repair && main !== 'sync' && <Note tone={r.repair.pending_update ? 'warn' : 'info'}>
          {t('إدارة الأملاك تعرف أن الحالة:', 'Property management knows it as:')} <strong>{word(OUTCOME, r.repair.outcome, isAr)}</strong>
          {r.repair.pending_update && <> · {t('الحالة الآن:', 'It is now:')} <strong>{word(OUTCOME, r.repair.wanted, isAr)}</strong></>}
        </Note>}
        <Card id="proc-request-files" title={t('الملفات', 'Files')}>
          <ProcFiles files={r.files} attachLabel={t('إرفاق المواصفات', 'Attach the specification')}
            onAttach={can.edit || can.set_cost ? async (file) => { await api.fileAction('attach', { entity: 'request', entity_id: r.id, file_id: await api.upload(file), kind: 'specification' }); await loaded.reload(); } : undefined} />
        </Card>
        {(can.edit || can.set_cost || can.cancel || can.history || (can.submit && main !== 'submit') || (syncs && main !== 'sync')) && <div className="proc-std-actions">
          {can.edit && <Button tone="secondary" onClick={() => { rememberRecord(); onEdit(true); }}>{t('تعديل', 'Edit')}</Button>}
          {can.submit && main !== 'submit' && submit}
          {syncs && main !== 'sync' && sync}
          {can.set_cost && <Button tone="secondary" onClick={() => setSheet('cost')}>{t('المشروع ورمز التكلفة', 'Project and cost code')}</Button>}
          {can.cancel && <Button tone="quiet" onClick={() => setSheet('cancel')}>{t('إلغاء الطلب', 'Cancel the request')}</Button>}
          {can.history && <HistoryButton entity="request" id={r.id} />}
        </div>}
        {sheet === 'cost' && <CostSheet r={r} onClose={() => setSheet(null)} onDone={done} />}
        {sheet === 'reject' && <ReasonSheet title={t('رفض الطلب', 'Reject the request')} label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')}
          consequence={t(`يُرفض ${r.number} ويصل السبب إلى صاحبه.`, `${r.number} is rejected and its requester sees why.`)}
          onClose={() => setSheet(null)} onSubmit={async (note) => { await api.requestAction('reject', { id: r.id, version: r.version, note }); await done(); }} />}
        {sheet === 'cancel' && <ReasonSheet title={t('إلغاء الطلب', 'Cancel the request')} label={t('سبب الإلغاء', 'Why is it cancelled?')} action={t('إلغاء الطلب', 'Cancel the request')}
          consequence={t(`يُلغى ${r.number} نهائياً ولا يمكن إعادة فتحه.`, `${r.number} is cancelled for good and cannot be reopened.`)}
          onClose={() => setSheet(null)} onSubmit={async (reason) => { await api.requestAction('cancel', { id: r.id, reason }); await done(); }} />}
      </div>}
    </ScreenState>
  </div>;
}
