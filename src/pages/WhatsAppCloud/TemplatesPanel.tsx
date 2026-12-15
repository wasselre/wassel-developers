// Settings → WhatsApp → Templates: Meta's approved messages, the only kind that can open a
// conversation or go after 24 hours. New ones go to Meta for review; the list shows each
// one's review status, refreshed from Meta.
//
// Layout (design standard P13, owner rule 16): the four boxes are the list's filters
// (all / approved / in review / rejected or stopped), one row of search and kind chips, then
// the list: a table on a computer, cards on a phone. A row opens the template as WhatsApp
// shows it; «Use» takes it to a broadcast. A template is written, edited or copied in TemplateEditor,
// beside its live preview.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import { createTemplate, deleteTemplate, editTemplate, HeaderUploadFailed, keepTemplateFile, loadTemplateUses, uploadHeaderFile, type TemplateChangeResult, templateFileMissing, loadOfficialLines, loadTemplates, refreshTemplates, templateBody, type CloudTemplate, type OfficialLine } from '@/lib/whatsappCloud/data';
import { templateLayout } from '@/lib/whatsappCloud/templateParts';
import TemplateEditor, { ACCEPT, headerFileHint, headerFileProblem } from './TemplateEditor';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import HeaderUpload, { type UploadState } from './HeaderUpload';
import TemplateUsesNote, { broadcastCount, flowCount, usesSummary, type UsesState } from './TemplateUsesNote';
import { draftComponents, draftFrom, draftProblem, emptyDraft, isRtl, keptFileFits, LANGUAGES, type Draft } from './templateDraft';
import { Panel } from '@/pages/Settings/Workspaces/ui';
import { qualityLabel, rejectionLabel } from './format';
import { TemplatePhone, templateMessage } from './TemplatePhone';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn, type DataRowAction } from '@/components/ui/standard/DataList';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { formatDate, formatFull, formatTime, toDateValue, toTimeValue } from '@/components/ui/standard/dates';

/** ConfirmAction shows only UserFacingError text; keep the server's reason, as the page error did before. */
export function asUserFacing(err: unknown): UserFacingError {
  return err instanceof UserFacingError ? err : new UserFacingError(err instanceof Error ? err.message : String(err));
}

/** «Arabic», «English (US)»: Meta's language code in words. */
export function languageName(code: string, ar: boolean): string {
  const known = LANGUAGES.find((l) => l.code === code);
  if (known) return ar ? known.ar : known.en;
  return code || (ar ? 'غير محددة' : 'unknown');
}

export function statusLabel(status: string, ar: boolean): string {
  const labels: Record<string, [string, string]> = {
    APPROVED: ['Approved', 'معتمد'], PENDING: ['In review', 'قيد المراجعة'], IN_APPEAL: ['Appealed', 'قيد الاعتراض'],
    REJECTED: ['Rejected', 'مرفوض'], PAUSED: ['Paused by Meta', 'أوقفته ميتا'], DISABLED: ['Disabled', 'معطّل'],
  };
  const pair = labels[status];
  return pair ? (ar ? pair[1] : pair[0]) : status;
}

/** B1.6: green only for approved, red only for refused; review is sand, stopped is quiet. */
export function statusTone(status: string): StatusTone {
  if (status === 'APPROVED') return 'success';
  if (status === 'REJECTED') return 'danger';
  if (status === 'PENDING' || status === 'IN_APPEAL') return 'sand';
  return 'quiet';
}

export function categoryLabel(category: string, ar: boolean): string {
  if (category === 'MARKETING') return ar ? 'تسويق' : 'Marketing';
  if (category === 'UTILITY') return ar ? 'خدمة' : 'Service';
  if (category === 'AUTHENTICATION') return ar ? 'رمز تحقق' : 'Verification code';
  return category;
}

/** Which box a template counts in. */
type Figure = 'all' | 'approved' | 'review' | 'stopped';
export function figureOf(status: string): Exclude<Figure, 'all'> {
  if (status === 'APPROVED') return 'approved';
  if (status === 'PENDING' || status === 'IN_APPEAL') return 'review';
  return 'stopped';
}

/** When Meta was last asked, short enough for a box's hint line: the time today, else the day. */
export function checkedAt(iso: string, ar: boolean, now = new Date()): string {
  const date = new Date(iso);
  const language = ar ? 'ar' : 'en';
  return toDateValue(date) === toDateValue(now) ? formatTime(toTimeValue(date), language) : formatDate(toDateValue(date), now, language);
}

type Row = CloudTemplate & { id: string; preview: string } & Record<string, unknown>;

/** What sends a template, read when `templateId` is set; the second item reads it again. */
function useTemplateUses(templateId: string | null): [UsesState | null, () => void] {
  const [state, setState] = useState<UsesState | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!templateId) { setState(null); return; }
    let live = true;
    setState({ status: 'loading' });
    loadTemplateUses(templateId).then((found) => { if (live) setState({ status: 'ready', uses: found }); }, () => { if (live) setState({ status: 'failed' }); });
    return () => { live = false; };
  }, [templateId, round]);
  return [state, () => setRound((n) => n + 1)];
}

/** What a change of the values a template needs did to what sends it; empty when nothing changed. */
function changeNote(changed: TemplateChangeResult | undefined, ar: boolean): string {
  if (!changed) return '';
  const en: string[] = [];
  const arParts: string[] = [];
  if (changed.returned > 0) {
    en.push(`${broadcastCount(changed.returned, false)} went back to drafts`);
    arParts.push(`عادت ${broadcastCount(changed.returned, true)} إلى المسودات`);
  }
  if (changed.stopped > 0) {
    en.push(`${broadcastCount(changed.stopped, false)} stopped sending`);
    arParts.push(`توقف إرسال ${broadcastCount(changed.stopped, true)}`);
  }
  if (changed.paused > 0) {
    en.push(`${flowCount(changed.paused, false)} paused`);
    arParts.push(`أُوقف ${flowCount(changed.paused, true)} مؤقتاً`);
  }
  if (changed.flows > changed.paused) {
    en.push(`steps in ${flowCount(changed.flows - changed.paused, false)} wait for their values`);
    arParts.push(`تنتظر خطوات ${flowCount(changed.flows - changed.paused, true)} مراجعة قيمها`);
  }
  if (en.length === 0) return '';
  return ar ? `تغيّرت القيم التي يحتاجها القالب: ${arParts.join('، ')}.` : `The values it needs changed: ${en.join(', ')}.`;
}

export default function TemplatesPanel() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const navigate = useNavigate();
  const canManage = useHas('sales', 'templates.manage');
  const canBroadcast = useHas('sales', 'broadcasts.send');
  const narrow = useNarrowScreen();
  const capability = cloudCapability();
  const [templates, setTemplates] = useState<CloudTemplate[] | null>(null);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<CloudTemplate | null>(null);
  const [viewing, setViewing] = useState<CloudTemplate | null>(null);
  const [figure, setFigure] = useState<Figure>('all');
  const [search, setSearch] = useState('');
  const [kinds, setKinds] = useState<string[]>([]);

  const reload = () => loadTemplates().then(setTemplates).catch((err: unknown) => { setTemplates((now) => now ?? []); setError(err instanceof Error ? err.message : String(err)); });
  useEffect(() => {
    void reload();
    void loadOfficialLines().then(setLines).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const all = templates ?? [];
  const accounts = useMemo(() => [...new Map(lines.map((l) => [l.waba_id, l])).values()], [lines]);
  /** A line of the account to show the template from: one with a name at Meta before one without. */
  const lineOf = (wabaId: string) => lines.find((l) => l.waba_id === wabaId && l.verified_name) ?? lines.find((l) => l.waba_id === wabaId);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const counts = useMemo(() => {
    const c = { all: all.length, approved: 0, review: 0, stopped: 0 };
    for (const tpl of all) c[figureOf(tpl.status)] += 1;
    return c;
  }, [all]);
  const lastSync = useMemo(() => all.reduce<string | null>((latest, tpl) => (!latest || tpl.synced_at > latest ? tpl.synced_at : latest), null), [all]);
  const presentKinds = useMemo(() => ['UTILITY', 'MARKETING', 'AUTHENTICATION'].filter((k) => all.some((tpl) => tpl.category === k)), [all]);
  // One chip per account when the company has more than one: a template belongs to its account's lines.
  const presentAccounts = useMemo(() => accounts.filter((a) => all.some((tpl) => tpl.waba_id === a.waba_id)), [accounts, all]);
  const query = search.trim().toLowerCase();
  const chosenKinds = kinds.filter((k) => !k.startsWith('waba:'));
  const chosenAccounts = kinds.filter((k) => k.startsWith('waba:')).map((k) => k.slice(5));
  const rows: Row[] = all
    .filter((tpl) => figure === 'all' || figureOf(tpl.status) === figure)
    .filter((tpl) => chosenKinds.length === 0 || chosenKinds.includes(tpl.category))
    .filter((tpl) => chosenAccounts.length === 0 || chosenAccounts.includes(tpl.waba_id))
    .filter((tpl) => !query || tpl.name.toLowerCase().includes(query) || templateBody(tpl).text.toLowerCase().includes(query))
    .map((tpl) => ({ ...tpl, id: tpl.template_id, preview: templateBody(tpl).text.replace(/\s+/g, ' ').trim() }));

  /** `work` answering false stopped on its own (a failed upload says so beside its file): no notice, no reload. */
  const act = async (work: () => Promise<unknown>, done: string | (() => string)) => {
    setBusy(true); setError(null); setNotice(null);
    try { if ((await work()) === false) return; setNotice(typeof done === 'string' ? done : done()); await reload(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const problem = draft ? fileProblem ?? draftProblem(draft, ar) : null;
  const submit = () => {
    if (!draft || problem) return;
    let changed: TemplateChangeResult | undefined;
    void act(async () => {
      // The file goes straight to the company's bucket (up to Meta's 100 MB for a PDF), then the server reads it there.
      const file = draft.headerFile ? await sendUp(draft.headerFile.file, setEditUpload) : null;
      if (draft.headerFile && !file) return false;
      if (draft.templateId) {
        changed = (await editTemplate(draft.templateId, { ...(draft.status === 'APPROVED' ? {} : { category: draft.category }), components: draftComponents(draft) }, file)).changed;
      } else {
        await createTemplate(draft.wabaId, { name: draft.name, language: draft.language, category: draft.category, components: draftComponents(draft) }, file,
          !file && keptFileFits(draft) ? draft.copyFrom : null);
      }
      setDraft(null);
      setEditUpload(null);
    }, () => [t('Sent to Meta for review. Its status updates here.', 'أُرسل إلى ميتا للمراجعة، وتتحدث حالته هنا.'), changeNote(changed, ar)].filter(Boolean).join(' '));
  };
  const editorRef = useRef<HTMLDivElement>(null);
  // Each header file's upload, beside its own file box (design standard P9.3).
  const [editUpload, setEditUpload] = useState<UploadState>(null);
  const [keepUpload, setKeepUpload] = useState<{ templateId: string; file: File; state: UploadState } | null>(null);
  const sendUp = async (file: File, setState: (s: UploadState) => void) => {
    setState({ status: 'uploading', fraction: 0 });
    try {
      const up = await uploadHeaderFile(file, (fraction) => setState({ status: 'uploading', fraction }));
      setState(null);
      return up;
    } catch (err) {
      if (!(err instanceof HeaderUploadFailed)) { setState(null); throw err; }
      console.error('[templates] header upload:', err.message);
      setState({ status: 'failed' });
      return null;
    }
  };
  // What sends the template being edited or deleted, read before Meta is asked.
  // The editor's and the delete question's own, so one never shows the other's template (review M1).
  const [editUses, retryEditUses] = useTemplateUses(draft?.templateId ?? null);
  const [removeUses, retryRemoveUses] = useTemplateUses(removing?.template_id ?? null);
  // The editor opens above the list: bring it into view and to the keyboard, or a press far down the list looks dead (review M2).
  useEffect(() => {
    if (!draft?.opened) return;
    // After the closing sheet hands focus back to its opener (Overlay does that on the next tick).
    const timer = window.setTimeout(() => {
      const node = editorRef.current;
      node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      node?.focus({ preventScroll: true });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [draft?.opened]);
  const open = (next: Draft) => { setEditUpload(null); setFileProblem(null); setError(null); setNotice(null); setViewing(null); setDraft({ ...next, opened: Date.now() }); };
  /** A template made at Meta: its header file is kept here without a new review (review BW-1). */
  const [keepProblem, setKeepProblem] = useState<string | null>(null);
  const keepFile = async (tpl: CloudTemplate, files: File[]) => {
    const kind = templateLayout(tpl.components).headerMedia;
    const file = files[0];
    if (!kind || !file) return;
    const refused = headerFileProblem(kind, file, ar);
    setKeepProblem(refused);
    if (refused) return;
    // The sheet stays open while the file uploads, so its progress shows beside the file (review N1).
    await act(async () => {
      const up = await sendUp(file, (state) => setKeepUpload({ templateId: tpl.template_id, file, state }));
      if (!up) return false;
      await keepTemplateFile(tpl.template_id, up);
      setKeepUpload((k) => (k?.templateId === tpl.template_id ? null : k));
      // Only this template's sheet closes: another may have been opened meanwhile.
      setViewing((v) => (v?.template_id === tpl.template_id ? null : v));
    }, t('Header file kept. The template can be sent now.', 'حُفظ ملف العنوان، ويمكن إرسال القالب الآن.'));
  };
  /** Meta takes edits for an approved, rejected or paused template; one in review waits for Meta's answer. */
  const editReason = (tpl: CloudTemplate) => (!capability.templateManagementEnabled ? t('Template management is off here.', 'إدارة القوالب متوقفة هنا.')
    : draft ? t('Finish the open template first.', 'أكمل القالب المفتوح أولاً.')
    : ['APPROVED', 'REJECTED', 'PAUSED'].includes(tpl.status) ? undefined
    : tpl.status === 'DISABLED' ? t('Meta disabled this template; copy it into a new one.', 'عطّلت ميتا هذا القالب؛ انسخه إلى قالب جديد.')
    : t('Meta is still reviewing it; edit it once Meta answers.', 'ما زالت ميتا تراجعه؛ عدّله بعد ردها.'));
  const copyReason = () => (!capability.templateManagementEnabled ? t('Template management is off here.', 'إدارة القوالب متوقفة هنا.')
    : draft ? t('Finish the open template first.', 'أكمل القالب المفتوح أولاً.') : undefined);

  const mayRefresh = capability.templateManagementEnabled || capability.templateSendingEnabled;
  const createReason = !capability.templateManagementEnabled ? t('Template management is off here.', 'إدارة القوالب متوقفة هنا.')
    : accounts.length === 0 ? t('Connect an official line first.', 'اربط خطاً رسمياً أولاً.') : undefined;
  const startDraft = () => open(emptyDraft(accounts[0]?.waba_id ?? ''));
  /** A file header sends its kept file; one made at Meta has none until it is edited here with its file. */
  const fileMissing = templateFileMissing;
  const useReason = (tpl: CloudTemplate) => (tpl.status !== 'APPROVED' ? t('Only approved templates can be sent.', 'يُرسل القالب المعتمد فقط.')
    : fileMissing(tpl) ? t('Its header file is not kept here: add it below. Meta does not review it again.', 'ملف العنوان غير محفوظ هنا: أضفه أدناه، ولن تراجعه ميتا من جديد.') : undefined);
  /** Opens New broadcast with this template picked (Broadcasts reads template and lang). */
  const useTemplate = (tpl: CloudTemplate) => navigate(`/settings/whatsapp?${new URLSearchParams({ tab: 'broadcasts', template: tpl.name, lang: tpl.language })}`);

  const columns: DataColumn<Row>[] = [
    // The name and the first line of the message share one cell, so a row reads «what it is and what it says».
    { key: 'name', label: t('Template', 'القالب'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name,
      render: (r) => (
        <span className="grid min-w-0 gap-0.5">
          <bdi dir="ltr" className="truncate font-bold">{r.name}</bdi>
          {r.rejected_reason
            ? <span className="truncate text-sm text-(--standard-danger)">{t('Meta\'s reason', 'سبب ميتا')}: {rejectionLabel(r.rejected_reason, ar)}</span>
            : <span className="truncate text-sm font-medium text-(--standard-earth)" dir="auto" title={r.preview}>{r.preview}</span>}
        </span>
      ) },
    { key: 'language', label: t('Language', 'اللغة'), kind: 'text', phone: 'fact', value: (r) => languageName(r.language, ar) },
    { key: 'category', label: t('Kind', 'النوع'), kind: 'text', phone: 'fact', value: (r) => categoryLabel(r.category, ar) },
    { key: 'status', label: t('Meta status', 'حالة ميتا'), kind: 'status', phone: 'chip', value: (r) => ({ label: statusLabel(r.status, ar), tone: statusTone(r.status) }) },
    { key: 'quality', label: t('Quality', 'الجودة'), kind: 'text', phone: 'fact', value: (r) => (r.quality_score ? qualityLabel(r.quality_score, ar) : '—') },
    ...(presentAccounts.length > 1 ? [{ key: 'account', label: t('Account', 'الحساب'), kind: 'text' as const, phone: 'fact' as const, value: (r: Row) => lineOf(r.waba_id)?.verified_name ?? r.waba_id }] : []),
  ];
  // «Use» sits in the template's sheet, where a template that is not approved yet shows why it can't be sent.
  const original = (r: Row) => all.find((tpl) => tpl.template_id === r.template_id) ?? r;
  const rowActions = (r: Row): DataRowAction[] => [
    ...(canManage && capability.templateManagementEnabled ? [
      { key: 'edit', label: t('Edit', 'تعديل'), icon: <Pencil size={18} />, disabledReason: editReason(r), onClick: () => open(draftFrom(original(r), false)) },
      { key: 'copy', label: t('Copy', 'نسخ'), icon: <Copy size={18} />, disabledReason: copyReason(), onClick: () => open(draftFrom(original(r), true)) },
    ] : []),
    ...(canManage && capability.templateManagementEnabled ? [{ key: 'delete', label: t('Delete', 'حذف'), icon: <Trash2 size={18} />, opensDialog: true, onClick: () => setRemoving(all.find((tpl) => tpl.template_id === r.template_id) ?? r) }] : []),
  ];

  return (
    <section className="max-w-6xl" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp templates">
      <Panel
        title={t('Message templates', 'قوالب الرسائل')} hintInHelp
        hint={t('Approved templates open conversations, follow up after 24 hours and go out in broadcasts. Meta reviews each one, usually within a day.',
          'القوالب المعتمدة تبدأ المحادثات وتتابع بعد 24 ساعة وتُرسل في الرسائل الجماعية. تراجع ميتا كل قالب، غالباً خلال يوم.')}
        actions={
          <>
            <Button tone="quiet" busy={busy} disabledReason={mayRefresh ? undefined : t('Templates are off here.', 'القوالب متوقفة هنا.')}
              icon={<RefreshCw size={18} />} onClick={() => void act(refreshTemplates, t('Refreshed from Meta.', 'حُدّثت من ميتا.'))}>{t('Refresh', 'تحديث')}</Button>
            {canManage && <Button tone="secondary" disabledReason={draft ? t('Finish the open template first.', 'أكمل القالب المفتوح أولاً.') : createReason}
              icon={<Plus size={18} />} onClick={startDraft}>{t('New template', 'قالب جديد')}</Button>}
          </>
        }
      >
        {!capability.templateManagementEnabled && (
          <p role="status" className="mb-3 rounded-xl bg-sand/40 px-3 py-2 text-sm text-(--standard-earth)">{t('Template management is off here; the list is the last copy from Meta.', 'إدارة القوالب متوقفة هنا؛ القائمة آخر نسخة من ميتا.')}</p>
        )}
        {error && <p role="alert" className="mb-3 rounded-xl bg-(--standard-danger-surface) px-3 py-2 text-sm text-(--standard-danger)">{error}</p>}
        {notice && <p role="status" className="mb-3 rounded-xl bg-(--standard-success-surface) px-3 py-2 text-sm text-(--standard-success)">{notice}</p>}

        {draft && (
          <div ref={editorRef} tabIndex={-1} aria-label={draft.templateId ? t('Edit template', 'تعديل القالب') : t('New template', 'قالب جديد')} className="outline-none">
          <TemplateEditor ar={ar} fileProblem={fileProblem} usesNote={<TemplateUsesNote state={editUses} ar={ar} onRetry={retryEditUses} />} upload={draft.headerFile && <HeaderUpload state={editUpload} name={draft.headerFile.name} ar={ar} onRetry={submit} />} draft={draft} setDraft={setDraft} accounts={accounts} line={lineOf(draft.wabaId)} busy={busy}
            problem={problem} onSubmit={submit} onCancel={() => { setDraft(null); setFileProblem(null); }} onFileProblem={setFileProblem} />
          </div>
        )}

        {templates !== null && all.length === 0 ? (
          <EmptyLine message={t('No templates yet', 'لا توجد قوالب بعد')}
            action={canManage ? { label: t('New template', 'قالب جديد'), onClick: startDraft, disabledReason: createReason } : undefined} />
        ) : (
          <div className="grid gap-3">
            <KeyFigures label={t('Templates by Meta status', 'القوالب حسب حالة ميتا')} selected={figure}
              onSelect={(key) => setFigure(key === figure ? 'all' : key as Figure)}
              items={[
                { key: 'all', label: t('All', 'الكل'), value: templates ? counts.all : undefined,
                  hint: lastSync ? `${t('Checked', 'آخر تحديث')} ${checkedAt(lastSync, ar)}` : undefined },
                { key: 'approved', label: t('Approved', 'معتمدة'), value: templates ? counts.approved : undefined },
                { key: 'review', label: t('In review', 'قيد المراجعة'), value: templates ? counts.review : undefined },
                { key: 'stopped', label: t('Rejected or stopped', 'مرفوضة أو موقوفة'), value: templates ? counts.stopped : undefined, tone: counts.stopped > 0 ? 'danger' : 'default' },
              ]} />
            <ListControls
              search={search} onSearchChange={setSearch}
              searchLabel={t('Search templates', 'بحث في القوالب')} searchPlaceholder={t('Name or words', 'الاسم أو كلمات من الرسالة')}
              quickFilters={[
                ...(presentKinds.length > 1 ? presentKinds.map((k) => ({ key: k, label: categoryLabel(k, ar) })) : []),
                ...(presentAccounts.length > 1 ? presentAccounts.map((a) => ({ key: `waba:${a.waba_id}`, label: a.verified_name ?? a.session_name })) : []),
              ]}
              activeFilters={kinds} onActiveFiltersChange={setKinds}
              outsideFiltersOn={figure === 'all' ? 0 : 1}
              totalShownElsewhere
              resultCount={rows.length}
              onClearFilters={() => { setSearch(''); setKinds([]); setFigure('all'); }} />
            <DataList rows={rows} columns={columns} onOpen={(r) => setViewing(r)} openCue rowActions={narrow ? undefined : rowActions}
              filtered={figure !== 'all' || kinds.length > 0 || query !== ''} totalShownElsewhere autoMore={false}
              resetKey={`${figure}|${kinds.join(',')}|${query}`} />
          </div>
        )}
      </Panel>

      <Overlay open={viewing !== null} onClose={() => { setViewing(null); setKeepProblem(null); setKeepUpload(null); }} title={viewing?.name ?? ''}
        primary={viewing && canBroadcast ? { label: t('Use in a broadcast', 'استخدام في رسالة جماعية'), onClick: () => useTemplate(viewing), disabledReason: useReason(viewing) } : undefined}
        secondary={{ label: t('Close', 'إغلاق'), onClick: () => { setViewing(null); setKeepProblem(null); setKeepUpload(null); } }}>
        {viewing && (
          <div className="grid gap-3" dir={ar ? 'rtl' : 'ltr'}>
            <div className="flex flex-wrap items-center gap-2 text-sm text-(--standard-earth)">
              <StatusChip tone={statusTone(viewing.status)}>{statusLabel(viewing.status, ar)}</StatusChip>
              <span>{languageName(viewing.language, ar)}</span>
              <span aria-hidden="true">·</span>
              <span>{categoryLabel(viewing.category, ar)}</span>
              {viewing.quality_score && <><span aria-hidden="true">·</span><span>{t('Quality', 'الجودة')}: {qualityLabel(viewing.quality_score, ar)}</span></>}
            </div>
            {viewing.rejected_reason && <p className="rounded-xl bg-(--standard-danger-surface) px-3 py-2 text-sm text-(--standard-danger)">{t('Meta\'s reason', 'سبب ميتا')}: {rejectionLabel(viewing.rejected_reason, ar)}</p>}
            {fileMissing(viewing) && <p className="rounded-xl bg-sand/40 px-3 py-2 text-sm text-(--standard-earth)">{useReason(viewing)}</p>}
            {fileMissing(viewing) && canManage && capability.templateManagementEnabled && (() => {
              const kind = templateLayout(viewing.components).headerMedia!;
              return (
                <div className="grid gap-1">
                  <FileAdder multiple={false} accept={ACCEPT[kind]} label={t('Add the header file', 'إضافة ملف العنوان')}
                    hint={headerFileHint(kind, ar, false)}
                    disabledReason={keepUpload?.state?.status === 'uploading' ? t('The file is uploading.', 'جارٍ رفع الملف.') : undefined}
                    onAdd={(files) => void keepFile(viewing, files)} />
                  {keepUpload?.templateId === viewing.template_id && <HeaderUpload state={keepUpload.state} name={keepUpload.file.name} ar={ar} onRetry={() => void keepFile(viewing, [keepUpload.file])} />}
                  {keepProblem && <p role="alert" className="text-sm text-(--standard-danger)">{keepProblem}</p>}
                </div>
              );
            })()}
            <TemplatePhone {...templateMessage(viewing.components)} rtl={isRtl(viewing.language)} line={lineOf(viewing.waba_id)} fallbackName={t('Your company', 'شركتك')}
              label={t('How the customer sees it', 'كما يراه العميل')} emptyText="—" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-(--standard-earth)">{t('Checked with Meta', 'آخر تحديث من ميتا')} {formatFull(new Date(viewing.synced_at), new Date(), ar ? 'ar' : 'en')}</p>
              {/* On a phone a row has no buttons of its own, so delete sits here; the sheet closes before the question opens (one pop-up at a time). */}
              {canManage && capability.templateManagementEnabled && (
                <div className="flex flex-wrap gap-2">
                <Button tone="secondary" icon={<Pencil size={18} />} disabledReason={editReason(viewing)} onClick={() => open(draftFrom(viewing, false))}>{t('Edit', 'تعديل')}</Button>
                <Button tone="secondary" icon={<Copy size={18} />} disabledReason={copyReason()} onClick={() => open(draftFrom(viewing, true))}>{t('Copy into a new template', 'نسخ إلى قالب جديد')}</Button>
                <Button tone="quiet" icon={<Trash2 size={18} />} onClick={() => { const tpl = viewing; setViewing(null); setRemoving(all.find((x) => x.template_id === tpl.template_id) ?? tpl); }}>{t('Delete template', 'حذف القالب')}</Button>
                </div>
              )}
            </div>
          </div>
        )}
      </Overlay>

      <ConfirmAction
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing ? t(`Delete the template ${removing.name} (${languageName(removing.language, false)}) at Meta?`, `حذف القالب ${removing.name} (${languageName(removing.language, true)}) لدى ميتا؟`) : ''}
        consequence={[usesSummary(removeUses, ar), ['APPROVED', 'PAUSED', 'DISABLED'].includes(removing?.status ?? '') // approved at some point
          ? t('Meta removes it for every line on this account, and the broadcasts and flows that send it will fail. The name of an approved template cannot be used again for 30 days.',
            'تحذفه ميتا من كل خطوط هذا الحساب، وستفشل الرسائل الجماعية والمسارات التي ترسله. ولا يمكن استخدام اسم قالب معتمد مرة أخرى قبل 30 يوماً.')
          : [t('Meta removes it for every line on this account. It is not approved now, so it cannot be sent.', 'تحذفه ميتا من كل خطوط هذا الحساب. ليس معتمداً الآن، فلا يمكن الإرسال به.'),
            usesSummary(removeUses, ar) ? t('The broadcasts and flows saved with it will fail once due.', 'وستفشل الرسائل الجماعية والمسارات المحفوظة به عند موعدها.') : '',
            t('If it was approved before an edit, its name cannot be used again for 30 days.', 'وإن كان معتمداً قبل تعديله، فلا يمكن استخدام اسمه مرة أخرى قبل 30 يوماً.')].filter(Boolean).join(' ')].filter(Boolean).join(' ')}
        // Read before deciding: held while loading; a failed read says so with a retry, and the delete stays possible (review M2).
        details={removeUses?.status === 'ready' ? undefined : <TemplateUsesNote state={removeUses} ar={ar} onRetry={retryRemoveUses} />}
        waitReason={removeUses?.status === 'loading' ? t('Checking what sends this template…', 'نتحقق مما يرسل هذا القالب…') : undefined}
        actionLabel={t('Delete template', 'حذف القالب')}
        onConfirm={async () => {
          if (!removing) return;
          try { await deleteTemplate(removing); } catch (err) { throw asUserFacing(err); }
          setError(null);
          setNotice(t('Deleted.', 'حُذف.'));
          await reload();
        }}
      />
    </section>
  );
}
