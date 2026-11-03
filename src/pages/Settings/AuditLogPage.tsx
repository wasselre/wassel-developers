/**
 * Audit Log page. One list, newest first, of two logs:
 *  - account changes (the `audit_log` table: users, profiles and roles);
 *  - workspace changes (`app_access_audit`: each workspace's roles, members, teams and
 *    settings, the same rows its General tab shows).
 * Row security decides what each person reads: account changes for admins, a workspace's
 * changes for whoever may configure it. Filterable by log and free-text search on who made the
 * change and what it was about.
 *
 * Pagination: "Load more" reads the next 100 rows of each log; auditLog.ts keeps the merged
 * order honest across pages.
 *
 * The page does NOT show full before/after JSON inline — it'd be too
 * dense. A row click expands to show the diff. Plain values only; we
 * pretty-print but don't try to be smart about JSON shapes.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { supabase } from '@/lib/supabase';
import { ChevronDown, ChevronRight, Loader2, Search, ScrollText } from 'lucide-react';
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
  action: 'created' | 'updated' | 'deleted' | 'deactivated' | 'activated';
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

export default function AuditLogPage() {
  const { language, addToast, users } = useAppStore();
  const isAr = language === 'ar';

  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceRow[]>([]);
  const [more, setMore] = useState<Record<AuditSource, boolean>>({ accounts: false, workspaces: false });
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | AuditSource>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  /** The next page of one log after `from` rows. A failure is shown, and that log stops loading. */
  const readPage = useCallback(async (source: AuditSource, from: number) => {
    if (!supabase) return { rows: [], more: false };
    const { data, error } = source === 'accounts'
      ? await supabase.from('audit_log').select('*').order('at', { ascending: false }).range(from, from + PAGE_SIZE - 1)
      : await supabase.from('app_access_audit').select('id, at, actor_user_id, action, payload, workspace:app_workspaces(name_en, name_ar)')
          .order('at', { ascending: false }).range(from, from + PAGE_SIZE - 1);
    if (error) {
      addToast(error.message, 'error');
      return { rows: [], more: false };
    }
    const rows = data ?? [];
    return { rows, more: rows.length === PAGE_SIZE };
  }, [addToast]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const [a, w] = await Promise.all([readPage('accounts', 0), readPage('workspaces', 0)]);
      if (cancelled) return;
      setAccounts(a.rows as AccountRow[]);
      setWorkspaces(w.rows as WorkspaceRow[]);
      setMore({ accounts: a.more, workspaces: w.more });
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [readPage]);

  const shownSources = useMemo(() => (filter === 'all' ? SOURCES : [filter]), [filter]);

  const handleLoadMore = async () => {
    if (loading) return;
    setLoading(true);
    const [a, w] = await Promise.all([
      more.accounts && shownSources.includes('accounts') ? readPage('accounts', accounts.length) : null,
      more.workspaces && shownSources.includes('workspaces') ? readPage('workspaces', workspaces.length) : null,
    ]);
    if (a) setAccounts((rows) => [...rows, ...(a.rows as AccountRow[])]);
    if (w) setWorkspaces((rows) => [...rows, ...(w.rows as WorkspaceRow[])]);
    setMore((m) => ({ accounts: a ? a.more : m.accounts, workspaces: w ? w.more : m.workspaces }));
    setLoading(false);
  };

  const entries = useMemo(() => {
    const someone = isAr ? 'شخص' : 'Someone';
    const person = (id: string | null) => {
      const u = id ? users.find((x) => x.id === id) : undefined;
      return u ? (isAr ? u.name_ar || u.name_en : u.name_en || u.name_ar) || u.email : someone;
    };
    const fromAccounts: Entry[] = accounts.map((r) => ({
      key: `a${r.id}`, source: 'accounts', at: r.at, tone: r.action, verb: actionWord(r.action, isAr),
      kind: entityWord(r.entity_type, isAr), subject: r.entity_label || r.entity_id, actor: r.actor_email ?? '—',
      details: [[isAr ? 'قبل' : 'Before', r.before], [isAr ? 'بعد' : 'After', r.after]],
    }));
    const fromWorkspaces: Entry[] = workspaces.map((r) => {
      const tone = workspaceTone(r.action);
      return {
        key: `w${r.id}`, source: 'workspaces', at: r.at, tone, verb: actionWord(tone, isAr),
        kind: r.workspace ? (isAr ? r.workspace.name_ar || r.workspace.name_en : r.workspace.name_en || r.workspace.name_ar) : (isAr ? 'مساحة عمل' : 'Workspace'),
        subject: auditActionLabel(r.action, isAr), actor: person(r.actor_user_id),
        details: [[isAr ? 'التفاصيل' : 'Details', r.payload]],
      };
    });
    return inOrder([...fromAccounts, ...fromWorkspaces], more, shownSources);
  }, [accounts, workspaces, more, shownSources, users, isAr]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => [e.actor, e.subject, e.kind].some((s) => s.toLowerCase().includes(q)));
  }, [entries, query]);

  const hasMore = shownSources.some((s) => more[s]);

  const toggleExpand = (key: string) => {
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <BackToSettings className="mb-0!" />
      <div className="flex items-center gap-3">
        <ScrollText size={22} className="text-copper" />
        <h1 className="text-xl font-bold text-chocolate">
          {isAr ? 'سجل المراجعة' : 'Audit Log'}
        </h1>
      </div>

      {/* Filter row */}
      <div className="card p-3 flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-1">
          {(['all', 'accounts', 'workspaces'] as const).map((k) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                filter === k
                  ? 'bg-copper text-white'
                  : 'bg-sand/15 text-charcoal hover:bg-sand/25'
              }`}
            >
              {k === 'all'
                ? isAr ? 'الكل' : 'All'
                : k === 'accounts'
                ? isAr ? 'الحسابات' : 'Accounts'
                : isAr ? 'مساحات العمل' : 'Workspaces'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <Search size={14} className="text-charcoal/40" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isAr ? 'بحث (من أجرى التغيير أو موضوعه)' : 'Search (who made the change, or what it was about)'}
            className="form-input text-sm flex-1"
          />
        </div>
      </div>

      {/* List */}
      <div className="card overflow-hidden">
        {loading && entries.length === 0 ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 size={20} className="animate-spin text-copper" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12 text-charcoal/40 text-sm">
            {isAr ? 'لا توجد سجلات' : 'No entries yet'}
          </div>
        ) : (
          <div className="divide-y divide-sand/20">
            {filtered.map((entry) => (
              <AuditEntryRow
                key={entry.key}
                entry={entry}
                isAr={isAr}
                expanded={expanded.has(entry.key)}
                onToggle={() => toggleExpand(entry.key)}
              />
            ))}
          </div>
        )}

        {hasMore && (
          <div className="border-t border-sand/20 p-3 flex justify-center">
            <button
              onClick={() => void handleLoadMore()}
              className="text-sm text-copper hover:text-terracotta font-bold"
              disabled={loading}
            >
              {loading
                ? isAr ? 'جاري التحميل…' : 'Loading…'
                : isAr ? 'تحميل المزيد' : 'Load more'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function actionWord(action: AccountRow['action'], isAr: boolean): string {
  if (!isAr) return action;
  switch (action) {
    case 'created': return 'إنشاء';
    case 'updated': return 'تعديل';
    case 'deleted': return 'حذف';
    case 'deactivated': return 'تعطيل';
    case 'activated': return 'تفعيل';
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

function AuditEntryRow({
  entry,
  isAr,
  expanded,
  onToggle,
}: {
  entry: Entry;
  isAr: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const date = new Date(entry.at);
  const when = date.toLocaleString(isAr ? 'ar-SA' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const actionColor = (() => {
    switch (entry.tone) {
      case 'created':
      case 'activated':
        return 'text-green-700 bg-green-50 border-green-200';
      case 'deleted':
      case 'deactivated':
        return 'text-red-700 bg-red-50 border-red-200';
      default:
        return 'text-blue-700 bg-blue-50 border-blue-200';
    }
  })();

  return (
    <div>
      <button
        onClick={onToggle}
        className="w-full text-start px-4 py-3 hover:bg-cream/50 flex items-center gap-3"
      >
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} className="rtl:rotate-180" />}
        <span className={`text-[10px] font-bold uppercase border rounded-sm px-1.5 py-0.5 ${actionColor}`}>
          {entry.verb}
        </span>
        <span className="text-[11px] text-charcoal/50 font-bold">{entry.kind}</span>
        <span className="text-sm text-charcoal flex-1 truncate">{entry.subject}</span>
        <span className="text-xs text-charcoal/60 hidden sm:inline">{entry.actor}</span>
        <span className="text-xs text-charcoal/40">{when}</span>
      </button>
      {expanded && (
        <div className="px-12 pb-3 space-y-2">
          {entry.details.map(([label, value]) => <DiffBlock key={label} label={label} value={value} />)}
        </div>
      )}
    </div>
  );
}

function DiffBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-wider text-charcoal/50 mb-1">
        {label}
      </div>
      <pre className="text-[11px] bg-sand/5 border border-sand/20 rounded-sm p-2 overflow-x-auto whitespace-pre-wrap break-all max-h-48 overflow-y-auto">
        {value === null || value === undefined ? '—' : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}
