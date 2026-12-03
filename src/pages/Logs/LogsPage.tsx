/**
 * Unified activity log page — single timeline that shows everything happening
 * in the app: sign-ins, record CRUD + opens, workflow runs, AI agent turns +
 * tool calls (with full input/output payloads), API hits, webhook receipts,
 * and system events.
 *
 * Data lives in `public.activity_log` and is loaded by the store. Workflow
 * events deep-link to /workflow/logs/:runId via the workflow_run_id column;
 * everything else expands inline in the right-pane detail panel.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import {
  ScrollText,
  RefreshCw,
  Trash2,
  ChevronRight,
  LogIn,
  LogOut,
  FilePlus,
  FileEdit,
  Eye,
  Zap,
  Bot,
  Server,
  Webhook,
  Settings as SettingsIcon,
  FolderOpen,
  MessageCircle,
} from 'lucide-react';
import type { ActivityLogEntry, ActivityLogCategory, ActivityLogStatus } from '@/types';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { PageTop } from '@/components/ui/standard/PageTop';
import { DataList } from '@/components/ui/standard/DataList';
import { ListControls } from '@/components/ui/standard/ListControls';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { StatusChip } from '@/components/ui/standard/Chips';
import { LoadingShapes } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { Overlay } from '@/components/ui/standard/Overlay';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { formatFull } from '@/components/ui/standard/dates';
import { builderPageClosed } from '@/lib/isolation/builders';

type CategoryFilter = 'all' | ActivityLogCategory;

const CATEGORY_META: Record<ActivityLogCategory, { ar: string; en: string; bg: string; fg: string; Icon: typeof ScrollText }> = {
  auth:     { ar: 'تسجيل الدخول',     en: 'Auth',         bg: 'bg-(--standard-sand)',  fg: 'text-(--standard-earth)',  Icon: LogIn },
  record:   { ar: 'السجلات',          en: 'Records',      bg: 'bg-(--standard-sand)', fg: 'text-(--standard-earth)', Icon: FilePlus },
  workflow: { ar: 'سير العمل',        en: 'Workflows',    bg: 'bg-(--standard-sand)',   fg: 'text-(--standard-earth)',   Icon: Zap },
  ai_agent: { ar: 'وكيل الذكاء',      en: 'AI Agent',     bg: 'bg-(--standard-sand)',  fg: 'text-(--standard-earth)',  Icon: Bot },
  api:      { ar: 'واجهات API',       en: 'API',          bg: 'bg-(--standard-sand)',     fg: 'text-(--standard-earth)',     Icon: Server },
  webhook:  { ar: 'Webhooks',         en: 'Webhooks',     bg: 'bg-(--standard-sand)',    fg: 'text-(--standard-earth)',    Icon: Webhook },
  system:   { ar: 'النظام',           en: 'System',       bg: 'bg-(--standard-sand)', fg: 'text-(--standard-earth)', Icon: SettingsIcon },
  file:     { ar: 'الملفات',          en: 'Files',        bg: 'bg-(--standard-sand)',  fg: 'text-(--standard-earth)',      Icon: FolderOpen },
  whatsapp: { ar: 'واتساب',           en: 'WhatsApp',     bg: 'bg-(--standard-sand)',  fg: 'text-(--standard-earth)',  Icon: MessageCircle },
};
// A category or status this screen doesn't know yet (a newer server, an older cached copy) shows as "Other" and
// never breaks the page.
const OTHER_CATEGORY = { ar: 'أخرى', en: 'Other', bg: 'bg-(--standard-sand)', fg: 'text-(--standard-earth)', Icon: ScrollText };
const isKnownCategory = (category: string): category is ActivityLogCategory => Object.prototype.hasOwnProperty.call(CATEGORY_META, category);
const categoryMeta = (category: string) => isKnownCategory(category) ? CATEGORY_META[category] : OTHER_CATEGORY;

const STATUS_META: Record<ActivityLogStatus, { ar: string; en: string }> = {
  success: { ar: 'نجح', en: 'Success' }, error: { ar: 'خطأ', en: 'Error' },
  warning: { ar: 'تحذير', en: 'Warning' }, info: { ar: 'معلومة', en: 'Info' },
};
const OTHER_STATUS = { ar: 'أخرى', en: 'Other' };
const statusMeta = (status: string) => Object.prototype.hasOwnProperty.call(STATUS_META, status) ? STATUS_META[status as ActivityLogStatus] : OTHER_STATUS;

function eventIcon(entry: ActivityLogEntry) {
  if (entry.category === 'auth') return entry.event_type === 'sign_in' ? LogIn : LogOut;
  if (entry.category === 'record') {
    if (entry.event_type === 'create') return FilePlus;
    if (entry.event_type === 'update') return FileEdit;
    if (entry.event_type === 'delete') return Trash2;
    if (entry.event_type === 'open') return Eye;
  }
  return categoryMeta(entry.category).Icon;
}

export default function LogsPage() {
  const navigate = useNavigate();
  const { activityLog, users, models, language, loadActivityLog, clearActivityLog } = useAppStore();
  const isAr = language === 'ar';
  const narrow = useNarrowScreen();

  const list = useListState('logs', { extras: ['category', 'status', 'user', 'model'], pageSize: 50 });
  const categoryFilter: CategoryFilter = Object.prototype.hasOwnProperty.call(CATEGORY_META, list.extras.category ?? '') ? list.extras.category as ActivityLogCategory : 'all';
  const statusFilter = Object.prototype.hasOwnProperty.call(STATUS_META, list.extras.status ?? '') ? list.extras.status as ActivityLogStatus : 'all';
  const userFilter = list.extras.user || 'all';
  const modelFilter = list.extras.model || 'all';
  const search = list.search;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showDetail, setShowDetail] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ ids: string[]; entry?: ActivityLogEntry } | null>(null);

  // Reload from Supabase on mount so the admin sees the most recent 500
  // entries even if the in-memory cap (200) was reached during the session.
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setLoadFailed(false);
    setAttempt((value) => value + 1);
    try {
      const ok = await loadActivityLog(500);
      setLoadFailed(!ok);
      return ok;
    } catch {
      setLoadFailed(true);
      return false;
    } finally {
      setRefreshing(false);
    }
  }, [loadActivityLog]);
  useEffect(() => { void onRefresh(); }, [onRefresh]);

  const filtered = useMemo(() => {
    return activityLog.filter((e) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (userFilter !== 'all') {
        if (userFilter === '__system__') {
          if (e.actor_user_id) return false;
        } else if (e.actor_user_id !== userFilter) return false;
      }
      if (modelFilter !== 'all' && e.target_model_id !== modelFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = [
          e.summary_ar,
          e.summary_en,
          e.actor_email ?? '',
          e.target_label ?? '',
          e.event_type,
          e.error ?? '',
          JSON.stringify(e.details ?? {}),
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activityLog, categoryFilter, statusFilter, userFilter, modelFilter, search]);

  const stats = useMemo(() => {
    const out = { total: activityLog.length, auth: 0, record: 0, workflow: 0, ai_agent: 0, api: 0, webhook: 0, system: 0, file: 0, whatsapp: 0 };
    for (const e of activityLog) if (isKnownCategory(e.category)) out[e.category]++;
    return out;
  }, [activityLog]);

  // Auto-select the first row when filters change.
  useEffect(() => {
    if (filtered.length === 0) {
      setSelectedId(null);
    } else if (!filtered.some((e) => e.id === selectedId)) {
      const first = filtered[0];
      if (first) setSelectedId(first.id);
    }
  }, [filtered, selectedId]);

  const selected = useMemo(
    () => filtered.find((e) => e.id === selectedId) ?? null,
    [filtered, selectedId],
  );

  const userLabel = (id?: string | null, fallbackEmail?: string | null) => {
    if (!id && !fallbackEmail) return isAr ? 'النظام' : 'System';
    if (id) {
      const u = users.find((x) => x.id === id);
      if (u) return isAr ? u.name_ar : u.name_en;
    }
    return fallbackEmail ?? (isAr ? 'مستخدم محذوف' : 'Deleted user');
  };

  const clearLabel = isAr ? 'سجل النشاط' : 'Activity log';
  const deleteDialog = <ConfirmAction open={pendingDelete !== null} onClose={() => setPendingDelete(null)}
    title={pendingDelete?.entry ? (isAr ? 'حذف سجل النشاط' : 'Delete activity entry') : (isAr ? 'حذف السجلات المحمّلة' : 'Delete loaded entries')}
    consequence={pendingDelete?.entry
      ? (isAr ? 'سيُحذف هذا السجل نهائياً. لا يمكن التراجع عن الحذف.' : 'This entry will be permanently deleted. This cannot be undone.')
      : (isAr ? `سيُحذف ${pendingDelete?.ids.length ?? 0} سجلاً محمّلاً، بما فيها السجلات المخفية بالفلاتر. تبقى السجلات الأقدم غير المحمّلة. لا يمكن التراجع عن الحذف.` : `This deletes ${pendingDelete?.ids.length ?? 0} loaded entries, including entries hidden by filters. Older entries that were not loaded remain. This cannot be undone.`)}
    actionLabel={isAr ? 'حذف السجلات المحددة' : 'Delete confirmed entries'}
    typeToConfirm={pendingDelete?.entry ? (isAr ? pendingDelete.entry.summary_ar : pendingDelete.entry.summary_en) || pendingDelete.entry.event_type : clearLabel}
    onConfirm={async () => {
      if (!pendingDelete) return;
      const result = await clearActivityLog(pendingDelete.ids);
      if (result.failed.length) {
        setPendingDelete({ ...pendingDelete, ids: result.failed });
        throw new UserFacingError(isAr ? `لم يُحذف ${result.failed.length} من السجلات؛ ما زالت هنا. أعد المحاولة لحذفها فقط.` : `${result.failed.length} entries were not deleted and remain here. Retry deletes only those entries.`);
      }
      setPendingDelete(null); setShowDetail(false); setSelectedId(null);
    }} />;
  const details = selected && <LogDetail entry={selected} isAr={isAr} userLabel={userLabel(selected.actor_user_id, selected.actor_email)}
    onDelete={() => setPendingDelete({ ids: [selected.id], entry: selected })}
    onWorkflowRunOpen={(runId) => navigate(`/workflow/logs/${runId}`)} />;
  const extraFilters = [
    ...(statusFilter !== 'all' ? [{ key: 'status', label: isAr ? STATUS_META[statusFilter].ar : STATUS_META[statusFilter].en, onRemove: () => list.setExtra('status', '') }] : []),
    ...(userFilter !== 'all' ? [{ key: 'user', label: userLabel(userFilter === '__system__' ? null : userFilter), onRemove: () => list.setExtra('user', '') }] : []),
    ...(modelFilter !== 'all' ? [{ key: 'model', label: (isAr ? models.find((model) => model.id === modelFilter)?.label_ar : models.find((model) => model.id === modelFilter)?.label_en) || (isAr ? 'النموذج المختار' : 'Selected model'), onRemove: () => list.setExtra('model', '') }] : []),
  ];

  return (
    <div className="logs-page max-w-7xl mx-auto space-y-4 min-w-0" dir={isAr ? 'rtl' : 'ltr'}>
      <PageTop title={isAr ? 'سجل النشاط' : 'Activity log'} count={filtered.length} phone={narrow}
        subtitle={isAr ? 'سجلات الدخول والتغييرات وأعمال النظام، حسب صلاحياتك.' : 'Sign-ins, changes and system activity available to your role.'} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <IconButton label={isAr ? 'تحديث' : 'Refresh'} icon={<RefreshCw aria-hidden size={18} />} disabled={refreshing} onClick={() => { void onRefresh(); }} />
        <Button tone="secondary" disabled={!activityLog.length || refreshing} icon={<Trash2 aria-hidden size={18} />}
          onClick={() => setPendingDelete({ ids: activityLog.map((entry) => entry.id) })}>{isAr ? 'حذف السجلات المحمّلة' : 'Delete loaded entries'}</Button>
      </div>
      <ListControls views={[{ key: 'all', label: isAr ? 'الكل' : 'All', count: stats.total }, ...Object.entries(CATEGORY_META).map(([key, meta]) => ({ key, label: isAr ? meta.ar : meta.en, count: stats[key as ActivityLogCategory] }))]}
        activeView={categoryFilter} onViewChange={(value) => list.setExtra('category', value === 'all' ? '' : value)}
        search={search} onSearchChange={list.setSearch} searchLabel={isAr ? 'بحث في سجل النشاط' : 'Search activity log'}
        quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} extraFilters={extraFilters}
        resultCount={filtered.length} onClearFilters={list.clear}
        moreFilters={<div className="grid gap-4">
          <LogPick label={isAr ? 'الحالة' : 'Status'} value={statusFilter} onChange={(value) => list.setExtra('status', value === 'all' ? '' : value)}
            options={[{ value: 'all', label: isAr ? 'كل الحالات' : 'All statuses' }, ...Object.entries(STATUS_META).map(([value, meta]) => ({ value, label: isAr ? meta.ar : meta.en }))]} />
          <LogPick label={isAr ? 'المستخدم' : 'User'} value={userFilter} onChange={(value) => list.setExtra('user', value === 'all' ? '' : value)}
            options={[{ value: 'all', label: isAr ? 'كل المستخدمين' : 'All users' }, { value: '__system__', label: isAr ? 'النظام' : 'System / unattributed' }, ...users.map((user) => ({ value: user.id, label: isAr ? user.name_ar : user.name_en }))]} />
          <LogPick label={isAr ? 'النموذج' : 'Model'} value={modelFilter} onChange={(value) => list.setExtra('model', value === 'all' ? '' : value)}
            options={[{ value: 'all', label: isAr ? 'كل النماذج' : 'All models' }, ...models.map((model) => ({ value: model.id, label: isAr ? model.label_ar : model.label_en }))]} />
        </div>} />
      {loadFailed && <FailureBanner placement="in-place" attempt={attempt} message={isAr ? 'تعذّر تحميل سجل النشاط. تبقى البيانات المحمّلة سابقاً؛ أعد المحاولة.' : 'Could not load activity. Previously loaded entries are kept; try again.'}
        onRetry={async () => { if (!await onRefresh()) throw new UserFacingError(isAr ? 'لم يكتمل تحميل السجل. أعد المحاولة.' : 'Activity did not load. Try again.'); }} />}
      {refreshing && activityLog.length === 0 ? <LoadingShapes variant="list" rows={5} label={isAr ? 'جارٍ تحميل سجل النشاط' : 'Loading activity log'} />
        : (!loadFailed || activityLog.length > 0) && <div className={`grid gap-4 min-w-0 ${!narrow && selected ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : ''}`}>
          <div className="min-w-0" aria-busy={refreshing}>
            <DataList rows={filtered.map((entry) => ({ ...entry }))} pageSize={50} total={filtered.length} limit={list.limit} onLimitChange={list.setLimit} resetKey={list.resetKey}
              selectedKeys={selectedId ? [selectedId] : []} sort={list.sort} onSortChange={list.setSort}
              onOpen={(entry) => { setSelectedId(entry.id); setShowDetail(narrow); }}
              empty={{ text: isAr ? 'ستظهر سجلات النشاط هنا تلقائياً عند حدوثها.' : 'Activity entries will appear here as they happen.' }} filtered={list.filtered || categoryFilter !== 'all'}
              columns={[
                { key: 'summary', label: isAr ? 'النشاط' : 'Activity', kind: 'text', primary: true, phone: 'title', value: (entry) => isAr ? entry.summary_ar : entry.summary_en },
                { key: 'category', label: isAr ? 'النوع' : 'Category', kind: 'text', phone: 'fact', render: (entry) => isAr ? categoryMeta(entry.category).ar : categoryMeta(entry.category).en },
                { key: 'actor_user_id', label: isAr ? 'المستخدم' : 'User', kind: 'text', phone: 'fact', render: (entry) => userLabel(entry.actor_user_id, entry.actor_email) },
                { key: 'created_at', label: isAr ? 'متى' : 'When', kind: 'date', phone: 'fact', render: (entry) => formatFull(new Date(entry.created_at), new Date(), isAr ? 'ar' : 'en') },
                { key: 'status', label: isAr ? 'الحالة' : 'Status', kind: 'status', phone: 'chip', value: (entry) => entry.status ? { label: isAr ? statusMeta(entry.status).ar : statusMeta(entry.status).en, tone: entry.status === 'success' ? 'success' : entry.status === 'error' ? 'danger' : 'quiet' } : null },
              ]} />
          </div>
          {!narrow && selected && <aside className="min-w-0 rounded-2xl border border-(--standard-border-14) bg-white p-4">{details}</aside>}
        </div>}
      {narrow && <Overlay open={showDetail && !!selected} onClose={() => setShowDetail(false)} title={isAr ? 'تفاصيل النشاط' : 'Activity details'} phonePresentation="sheet">
        {details}{deleteDialog}
      </Overlay>}
      {(!narrow || !showDetail) && deleteDialog}
    </div>
  );
}

function LogPick({ label, value, options, onChange }: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void }) {
  return options.length <= 7 ? <div className="grid gap-2"><span className="text-sm font-bold text-(--standard-earth)">{label}</span>
    <ChoiceButtons label={label} value={value} options={options} onChange={(next) => { if (next !== value) onChange(next); }} /></div>
    : <SearchPicker label={label} value={value} options={options} onChange={onChange} noRecent />;
}

function LogDetail({
  entry, isAr, userLabel, onDelete, onWorkflowRunOpen,
}: {
  entry: ActivityLogEntry;
  isAr: boolean;
  userLabel: string;
  onDelete: () => void;
  onWorkflowRunOpen: (runId: string) => void;
}) {
  const meta = categoryMeta(entry.category);
  const Icon = eventIcon(entry);
  const entryStatus = entry.status ? statusMeta(entry.status) : null;
  const when = new Date(entry.created_at);

  return (
    <div>
      {/* Detail header */}
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${meta.bg}`}>
            <Icon size={20} className={meta.fg} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-sm px-2 py-0.5 rounded-md font-bold ${meta.bg} ${meta.fg}`}>
                {isAr ? meta.ar : meta.en}
              </span>
              <span className="text-sm text-(--standard-earth) font-bold uppercase tracking-wide">{entry.event_type}</span>
              {entryStatus && (
                <StatusChip tone={entry.status === 'success' ? 'success' : entry.status === 'error' ? 'danger' : 'quiet'}>{isAr ? entryStatus.ar : entryStatus.en}</StatusChip>
              )}
            </div>
            <h2 className="text-base font-bold text-charcoal mt-1">
              {isAr ? entry.summary_ar : entry.summary_en}
            </h2>
          </div>
        </div>
        <IconButton onClick={onDelete} tone="quiet" icon={<Trash2 aria-hidden size={18} />} label={isAr ? 'حذف هذا السجل' : 'Delete this entry'} />
      </div>

      {/* Metadata grid */}
      <div className="grid grid-cols-2 gap-3 mb-4 text-sm">
        <DetailField label={isAr ? 'متى' : 'When'} value={formatFull(when, new Date(), isAr ? 'ar' : 'en')} />
        <DetailField label={isAr ? 'منذ' : 'Ago'} value={formatRelative(when, isAr)} />
        <DetailField label={isAr ? 'الفاعل' : 'Actor'} value={userLabel} />
        <DetailField label={isAr ? 'البريد' : 'Email'} value={entry.actor_email ?? '—'} mono />
        {entry.target_label && (
          <DetailField label={isAr ? 'الهدف' : 'Target'} value={entry.target_label} />
        )}
        {typeof entry.duration_ms === 'number' && (
          <DetailField label={isAr ? 'المدة' : 'Duration'} value={`${entry.duration_ms}ms`} />
        )}
        {entry.target_record_id && (
          <DetailField label={isAr ? 'معرف السجل' : 'Record ID'} value={entry.target_record_id} mono />
        )}
        {entry.target_model_id && (
          <DetailField label={isAr ? 'معرف النموذج' : 'Model ID'} value={entry.target_model_id} mono />
        )}
      </div>

      {/* Workflow deep-link */}
      {entry.category === 'workflow' && entry.workflow_run_id && !builderPageClosed('workflow_runs') && (
        <Button tone="secondary" onClick={() => onWorkflowRunOpen(entry.workflow_run_id!)} icon={<Zap aria-hidden size={18} />}>
          {isAr ? 'فتح تفاصيل تنفيذ سير العمل' : 'Open workflow run detail'}
          <ChevronRight aria-hidden size={16} className="rtl:rotate-180" />
        </Button>
      )}

      {/* Error block */}
      {entry.error && (
        <div className="card p-3 mb-4 bg-(--standard-danger-surface) border-(--standard-danger-surface)">
          <div className="text-sm font-bold text-(--standard-danger) uppercase tracking-wide mb-1">
            {isAr ? 'الخطأ' : 'Error'}
          </div>
          <div className="text-sm [font-family:var(--standard-font-family)] text-(--standard-danger) whitespace-pre-wrap break-all">{entry.error}</div>
        </div>
      )}

      {/* Specialized renderers per category */}
      {entry.category === 'ai_agent' && (
        <AiAgentDetail entry={entry} isAr={isAr} />
      )}
      {entry.category === 'record' && entry.event_type === 'update' && (
        <RecordDiffDetail entry={entry} isAr={isAr} />
      )}

      {/* Raw details JSON — always shown last for full transparency */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-bold text-(--standard-earth) uppercase tracking-wide">
            {isAr ? 'البيانات الكاملة' : 'Full payload'}
          </div>
        </div>
        <pre className="card p-3 bg-charcoal/2 text-sm [font-family:var(--standard-font-family)] whitespace-pre-wrap wrap-break-word text-(--standard-earth) overflow-x-auto max-h-96 overflow-y-auto">
{JSON.stringify(entry.details, null, 2)}
        </pre>
      </div>
    </div>
  );
}

function AiAgentDetail({ entry, isAr }: { entry: ActivityLogEntry; isAr: boolean }) {
  const details = entry.details as {
    iteration?: number;
    stop_reason?: string;
    message_count?: number;
    tool_calls?: Array<{ name: string; input: unknown; result: string; duration_ms: number; error?: string }>;
  };
  const toolCalls = details.tool_calls ?? [];

  return (
    <div className="mb-4">
      <div className="text-sm font-bold text-(--standard-earth) uppercase tracking-wide mb-2">
        {isAr ? 'جولة الوكيل' : 'Agent turn'}
      </div>
      <div className="grid grid-cols-3 gap-2 mb-3 text-sm">
        <DetailField label={isAr ? 'التكرار' : 'Iteration'} value={String(details.iteration ?? 0)} />
        <DetailField label={isAr ? 'سبب التوقف' : 'Stop reason'} value={details.stop_reason ?? '—'} />
        <DetailField label={isAr ? 'عدد الرسائل' : 'Messages'} value={String(details.message_count ?? 0)} />
      </div>
      {toolCalls.length > 0 && (
        <div className="space-y-3">
          <div className="text-sm font-bold text-(--standard-earth) uppercase tracking-wide">
            {isAr ? `استدعاءات الأدوات (${toolCalls.length})` : `Tool calls (${toolCalls.length})`}
          </div>
          {toolCalls.map((tc, idx) => (
            <div key={idx} className="card p-3 bg-(--standard-cream) border-(--standard-border-14)">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <Bot size={14} className="text-(--standard-earth)" />
                  <span className="text-sm font-bold text-(--standard-shade)">{tc.name}</span>
                </div>
                <span className="text-sm text-(--standard-earth) [font-family:var(--standard-font-family)]">{tc.duration_ms}ms</span>
              </div>
              <div className="text-sm font-bold text-(--standard-earth) uppercase mb-1">
                {isAr ? 'الإدخال' : 'Input'}
              </div>
              <pre className="text-sm [font-family:var(--standard-font-family)] bg-white/60 p-2 rounded-sm mb-2 whitespace-pre-wrap wrap-break-word overflow-x-auto">
{JSON.stringify(tc.input, null, 2)}
              </pre>
              <div className="text-sm font-bold text-(--standard-earth) uppercase mb-1">
                {isAr ? 'النتيجة' : 'Result'}
              </div>
              <pre className="text-sm [font-family:var(--standard-font-family)] bg-white/60 p-2 rounded-sm whitespace-pre-wrap wrap-break-word overflow-x-auto max-h-64 overflow-y-auto">
{tc.result}
              </pre>
              {tc.error && (
                <div className="text-sm [font-family:var(--standard-font-family)] text-(--standard-danger) mt-2">Error: {tc.error}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RecordDiffDetail({ entry, isAr }: { entry: ActivityLogEntry; isAr: boolean }) {
  const details = entry.details as {
    changed_fields?: Record<string, { before: unknown; after: unknown }>;
  };
  const diff = details.changed_fields ?? {};
  const keys = Object.keys(diff);
  if (keys.length === 0) return null;

  return (
    <div className="mb-4">
      <div className="text-sm font-bold text-(--standard-earth) uppercase tracking-wide mb-2">
        {isAr ? `الحقول المعدّلة (${keys.length})` : `Changed fields (${keys.length})`}
      </div>
      <div className="space-y-2">
        {keys.map((key) => {
          const change = diff[key];
          if (!change) return null;
          return (
            <div key={key} className="card p-3 bg-(--standard-cream) border-(--standard-border-14)">
              <div className="text-sm font-bold text-charcoal mb-2 [font-family:var(--standard-font-family)]">{key}</div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-sm font-bold text-(--standard-earth) uppercase mb-1">{isAr ? 'قبل' : 'Before'}</div>
                  <pre className="text-sm [font-family:var(--standard-font-family)] bg-white/60 p-2 rounded-sm whitespace-pre-wrap wrap-break-word">
{JSON.stringify(change.before, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="text-sm font-bold text-(--standard-earth) uppercase mb-1">{isAr ? 'بعد' : 'After'}</div>
                  <pre className="text-sm [font-family:var(--standard-font-family)] bg-white/60 p-2 rounded-sm whitespace-pre-wrap wrap-break-word">
{JSON.stringify(change.after, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DetailField({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-sm font-bold text-(--standard-earth) uppercase tracking-wide mb-0.5">{label}</div>
      <div className={`text-sm text-charcoal break-all ${mono ? '[font-family:var(--standard-font-family)] text-sm' : ''}`}>{value}</div>
    </div>
  );
}

function formatRelative(d: Date, isAr: boolean): string {
  const diff = Date.now() - d.getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return isAr ? `قبل ${s} ث` : `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return isAr ? `قبل ${m} د` : `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return isAr ? `قبل ${h} س` : `${h}h ago`;
  const day = Math.floor(h / 24);
  return isAr ? `قبل ${day} يوم` : `${day}d ago`;
}
