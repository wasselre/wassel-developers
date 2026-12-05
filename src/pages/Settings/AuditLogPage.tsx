/** Company audit: same two RLS-bound read streams, honest pagination, standard accessible list and details. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { supabase } from '@/lib/supabase';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { PageTop } from '@/components/ui/standard/PageTop';
import { DataList } from '@/components/ui/standard/DataList';
import { ListControls } from '@/components/ui/standard/ListControls';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Overlay } from '@/components/ui/standard/Overlay';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { formatFull } from '@/components/ui/standard/dates';
import BackToSettings from './components/BackToSettings';
import { auditActionLabel } from './Workspaces/auditActions';
import { inOrder, workspaceTone, type AuditSource } from './auditLog';

interface AccountRow {
  id: number;
  actor_auth_uid: string | null;
  actor_email: string | null;
  entity_type: 'user' | 'profile' | 'role';
  entity_id: string;
  entity_label: string | null;
  action: 'created' | 'updated' | 'deleted' | 'deactivated' | 'activated' | 'redacted';
  before: unknown;
  after: unknown;
  at: string;
}

interface WorkspaceRow {
  id: number;
  at: string;
  actor_user_id: string | null;
  action: string;
  payload: unknown;
  workspace: { name_en: string; name_ar: string } | null;
}

/** One line of the merged list. */
interface Entry {
  key: string;
  source: AuditSource;
  at: string;
  tone: AccountRow['action'];
  verb: string;
  kind: string;
  subject: string;
  actor: string;
  details: [label: string, value: unknown][];
}

const PAGE_SIZE = 100;
const SOURCES: AuditSource[] = ['accounts', 'workspaces'];

type ReadTask = { source: AuditSource; from: number };

export default function AuditLogPage() {
  const identity = useAppStore((state) => state.authUid);
  return <AuditStreams key={identity ?? 'signed-out'} />;
}

function AuditStreams() {
  const { language, users } = useAppStore();
  const isAr = language === 'ar';
  const narrow = useNarrowScreen();
  const list = useListState('audit', { extras: ['source'], pageSize: 100 });
  const filter = list.extras.source === 'accounts' || list.extras.source === 'workspaces' ? list.extras.source : 'all';
  const shownSources: AuditSource[] = filter === 'all' ? SOURCES : [filter];
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceRow[]>([]);
  const [more, setMore] = useState<Record<AuditSource, boolean>>({ accounts: false, workspaces: false });
  const [ready, setReady] = useState<Record<AuditSource, boolean>>({ accounts: false, workspaces: false });
  const [loading, setLoading] = useState(true);
  const [failedTasks, setFailedTasks] = useState<ReadTask[]>([]);
  const [deniedSources, setDeniedSources] = useState<AuditSource[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<Entry | null>(null);
  const busy = useRef(false);
  const request = useRef(0);

  // A refused stream keeps its cursor and rows. Retrying it must neither duplicate the other stream nor say end-of-log.
  const readSources = useCallback(async (tasks: ReadTask[]): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true; const id = ++request.current;
    setLoading(true); setAttempt((n) => n + 1);
    const results = await Promise.allSettled(tasks.map(async (task) => {
      if (!supabase) throw new Error('Audit source unavailable');
      const { data, error } = task.source === 'accounts'
        ? await supabase.from('audit_log').select('*').order('at', { ascending: false }).order('id', { ascending: false }).range(task.from, task.from + PAGE_SIZE - 1)
        : await supabase.from('app_access_audit').select('id, at, actor_user_id, action, payload, workspace:app_workspaces(name_en, name_ar)')
          .order('at', { ascending: false }).order('id', { ascending: false }).range(task.from, task.from + PAGE_SIZE - 1);
      if (error) throw error;
      if (data === null) throw new Error('Audit source unavailable');
      return data;
    }));
    if (request.current !== id) return false;
    const failed: ReadTask[] = [];
    const denied: AuditSource[] = [];
    results.forEach((result, index) => {
      const task = tasks[index]!;
      if (result.status === 'rejected') {
        failed.push(task);
        const reason = result.reason as { code?: string; message?: string } | null;
        if (reason?.code === '42501' || /permission_required/.test(reason?.message ?? '')) denied.push(task.source);
        return;
      }
      const rows = result.value;
      if (task.source === 'accounts') setAccounts((old) => task.from === 0 ? rows as AccountRow[] : [...old, ...rows as AccountRow[]].filter((row, i, all) => all.findIndex((other) => other.id === row.id) === i));
      else setWorkspaces((old) => task.from === 0 ? rows as WorkspaceRow[] : [...old, ...rows as WorkspaceRow[]].filter((row, i, all) => all.findIndex((other) => other.id === row.id) === i));
      setMore((old) => ({ ...old, [task.source]: rows.length === PAGE_SIZE }));
      setReady((old) => ({ ...old, [task.source]: true }));
    });
    setDeniedSources((previous) => [...previous.filter((source) => !tasks.some((task) => task.source === source)), ...denied]);
    setFailedTasks((previous) => [...previous.filter((task) => !tasks.some((attempted) => attempted.source === task.source)), ...failed]);
    setLoading(false); busy.current = false;
    return failed.length === 0;
  }, []);
  useEffect(() => {
    void readSources(SOURCES.map((source) => ({ source, from: 0 })));
    return () => { request.current += 1; busy.current = false; };
  }, [readSources]);

  const entries = useMemo(() => {
    const someone = isAr ? 'شخص' : 'Someone';
    const person = (id: string | null) => {
      const user = id ? users.find((candidate) => candidate.id === id) : undefined;
      return user ? (isAr ? user.name_ar || user.name_en : user.name_en || user.name_ar) || user.email : someone;
    };
    // The database writes these rows; a change made with no one signed in (a script, a job) has the actor "system".
    const system = isAr ? 'النظام' : 'System';
    const fromAccounts: Entry[] = accounts.map((row) => ({
      key: `a${row.id}`, source: 'accounts', at: row.at, tone: row.action, verb: actionWord(row.action, isAr),
      kind: entityWord(row.entity_type, isAr), subject: row.entity_label || row.entity_id,
      actor: row.actor_auth_uid === null && row.actor_email === 'system' ? system : row.actor_email ?? '—',
      details: [[isAr ? 'قبل' : 'Before', row.before], [isAr ? 'بعد' : 'After', row.after]],
    }));
    const fromWorkspaces: Entry[] = workspaces.map((row) => {
      const tone = workspaceTone(row.action);
      return { key: `w${row.id}`, source: 'workspaces', at: row.at, tone, verb: actionWord(tone, isAr),
        kind: row.workspace ? (isAr ? row.workspace.name_ar || row.workspace.name_en : row.workspace.name_en || row.workspace.name_ar) : (isAr ? 'مساحة عمل' : 'Workspace'),
        subject: auditActionLabel(row.action, isAr), actor: person(row.actor_user_id), details: [[isAr ? 'التفاصيل' : 'Details', row.payload]] };
    });
    return inOrder([...fromAccounts, ...fromWorkspaces], more, filter === 'all' ? SOURCES : [filter]);
  }, [accounts, workspaces, more, filter, users, isAr]);
  const filtered = useMemo(() => {
    const query = list.search.trim().toLowerCase();
    return query ? entries.filter((entry) => [entry.actor, entry.subject, entry.kind].some((text) => text.toLowerCase().includes(query))) : entries;
  }, [entries, list.search]);
  const incomplete = shownSources.some((source) => !ready[source] || deniedSources.includes(source));
  const hasMore = shownSources.some((source) => more[source]);
  const retryTasks = failedTasks.filter((task) => !deniedSources.includes(task.source));
  const deniedSelection = shownSources.some((source) => deniedSources.includes(source));
  const failure = isAr ? 'تعذّر تحميل بعض سجلات المراجعة. تبقى السجلات المحمّلة؛ أعد المحاولة لاستكمالها.' : 'Some audit entries could not load. Loaded entries are kept; try again to complete the list.';
  const loadOlder = () => readSources(shownSources.filter((source) => more[source]).map((source) => ({ source, from: source === 'accounts' ? accounts.length : workspaces.length })));

  return <div className="space-y-4 min-w-0" dir={isAr ? 'rtl' : 'ltr'}>
    <BackToSettings />
    <PageTop title={isAr ? 'سجل المراجعة' : 'Audit log'} phone={narrow} count={filtered.length}
      subtitle={isAr ? 'تغييرات الحسابات ومساحات العمل التي تتيح صلاحياتك قراءتها.' : 'Account and workspace changes your permissions allow you to read.'} />
    <div className="flex justify-end"><IconButton label={isAr ? 'تحديث' : 'Refresh'} icon={<RefreshCw aria-hidden size={20} />} disabled={loading}
      onClick={() => { void readSources(SOURCES.map((source) => ({ source, from: 0 }))); }} /></div>
    <ListControls views={[{ key: 'all', label: isAr ? 'الكل' : 'All', count: accounts.length + workspaces.length },
      { key: 'accounts', label: isAr ? 'الحسابات' : 'Accounts', count: accounts.length }, { key: 'workspaces', label: isAr ? 'مساحات العمل' : 'Workspaces', count: workspaces.length }]}
      activeView={filter} onViewChange={(value) => list.setExtra('source', value === 'all' ? '' : value)} search={list.search} onSearchChange={list.setSearch}
      searchLabel={isAr ? 'بحث في سجل المراجعة' : 'Search audit log'} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined}
      resultCount={filtered.length} onClearFilters={list.clear} />
    {retryTasks.length > 0 && <FailureBanner placement="in-place" message={failure} attempt={attempt}
      onRetry={async () => { if (!await readSources(retryTasks)) throw new UserFacingError(failure); }} />}
    {deniedSelection && <NoAccessState message={isAr ? 'لا تملك صلاحية قراءة بعض السجلات المختارة. اختر سجلاً متاحاً أو اطلب من مدير النظام منحك الوصول.' : 'You do not have access to some selected logs. Choose an available log or ask a system administrator for access.'} />}
    {incomplete ? (loading && <LoadingShapes variant="list" rows={5} label={isAr ? 'جارٍ تحميل سجل المراجعة' : 'Loading audit log'} />)
      : <DataList rows={filtered.map((entry) => ({ ...entry, id: entry.key }))} pageSize={100} limit={list.limit} total={filtered.length}
        onLimitChange={list.setLimit} resetKey={list.resetKey} sort={list.sort} onSortChange={list.setSort} onOpen={(entry) => setSelected(entry)}
        filtered={list.filtered || filter !== 'all'} empty={{ text: isAr ? 'ستظهر تغييرات الحسابات ومساحات العمل هنا عند حدوثها.' : 'Account and workspace changes will appear here as they happen.' }}
        columns={[
          { key: 'subject', primary: true, kind: 'text', phone: 'title', label: isAr ? 'التغيير' : 'Change' },
          { key: 'verb', kind: 'text', phone: 'chip', label: isAr ? 'الإجراء' : 'Action', render: (entry) => <StatusChip tone="sand">{entry.verb}</StatusChip> },
          { key: 'kind', kind: 'text', phone: 'fact', label: isAr ? 'النوع' : 'Kind' },
          { key: 'actor', kind: 'text', phone: 'fact', label: isAr ? 'من أجرى التغيير' : 'Changed by' },
          { key: 'at', kind: 'date', phone: 'fact', label: isAr ? 'متى' : 'When', render: (entry) => formatFull(new Date(entry.at), new Date(), isAr ? 'ar' : 'en') },
        ]} />}
    {hasMore && !incomplete && list.limit >= filtered.length && <Button tone="secondary" busy={loading} onClick={() => { void loadOlder(); }}>
      {isAr ? 'تحميل سجلات أقدم' : 'Load older entries'}
    </Button>}
    <Overlay open={selected !== null} onClose={() => setSelected(null)} title={isAr ? 'تفاصيل التغيير' : 'Change details'} size="wide" phonePresentation="sheet">
      {selected && <div className="grid gap-4 min-w-0">
        <h2 className="text-xl font-bold break-words text-(--standard-shade)">{selected.subject}</h2>
        <p className="text-base break-words text-(--standard-earth)">{selected.actor} · {formatFull(new Date(selected.at), new Date(), isAr ? 'ar' : 'en')}</p>
        {selected.details.map(([label, value]) => <section key={label} className="grid gap-2 min-w-0"><h3 className="text-base font-bold text-(--standard-earth)">{label}</h3>
          <pre className="[font-family:var(--standard-font-family)] text-sm leading-relaxed whitespace-pre-wrap break-all rounded-xl border border-(--standard-border-14) bg-(--standard-cream) p-4 max-h-96 overflow-y-auto" dir="ltr">{value === null || value === undefined ? '—' : JSON.stringify(value, null, 2)}</pre>
        </section>)}
      </div>}
    </Overlay>
  </div>;
}

function actionWord(action: AccountRow['action'], isAr: boolean): string {
  if (!isAr) return action;
  switch (action) {
    case 'created': return 'إنشاء';
    case 'updated': return 'تعديل';
    case 'deleted': return 'حذف';
    case 'deactivated': return 'تعطيل';
    case 'activated': return 'تفعيل';
    case 'redacted': return 'حجب البيانات';
  }
}

function entityWord(type: AccountRow['entity_type'], isAr: boolean): string {
  if (!isAr) return type;
  switch (type) {
    case 'user': return 'مستخدم';
    case 'profile': return 'ملف';
    case 'role': return 'دور';
  }
}
