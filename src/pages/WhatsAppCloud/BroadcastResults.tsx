// A broadcast's results, one row per customer (docs/whatsapp/workspace.md, «الحملات»): how many it reached, read and
// answered, then each recipient with what happened, when, and why it did not reach them. Opens from «النتائج».
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { DataList, type DataRow } from '@/components/ui/standard/DataList';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ListControls, type ListView } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { formatFull } from '@/components/ui/standard/dates';
import { useCanAccessPage, usePermission } from '@/hooks/usePermission';
import { useAppStore } from '@/stores/appStore';
import { count } from './format';
import { broadcastRecipients, broadcastReport } from '@/lib/whatsappCloud/data';
import {
  recipientMoment, recipientNumber, recipientReason,
  type BroadcastRecipient, type BroadcastReport, type ResultGroup,
} from '@/lib/whatsappCloud/broadcastResults';

const PAGE = 50;

/** What happened to one recipient, as its chip says it. */
const STATE: Record<BroadcastRecipient['status'], [string, string, StatusTone]> = {
  pending: ['Waiting', 'بالانتظار', 'quiet'], sending: ['Sending', 'قيد الإرسال', 'quiet'], sent: ['Sent', 'أُرسلت', 'sand'],
  delivered: ['Delivered', 'وصلت', 'success'], read: ['Read', 'قُرئت', 'success'], failed: ['Not delivered', 'لم تصل', 'danger'],
  skipped: ['Not sent', 'لم تُرسل', 'quiet'],
};

type Row = BroadcastRecipient & DataRow;

/** A whole percentage of the reached, or undefined while nothing reached anyone (the box then shows «—»). */
function share(part: number, whole: number): number | undefined {
  return whole > 0 ? Math.round((part / whole) * 100) : undefined;
}

function noteFor(row: Row, ar: boolean, when: (at: string | null) => string): string {
  const reason = recipientReason(row, ar);
  if (reason) return reason;
  return row.replied_at ? (ar ? `كتب بعدها: ${when(row.replied_at)}` : `Wrote back: ${when(row.replied_at)}`) : '';
}

export default function BroadcastResults({ broadcast, onClose }: {
  broadcast: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const ar = useAppStore((state) => state.language === 'ar');
  const t = (en: string, arText: string) => ar ? arText : en;
  // A row opens its conversation only for someone who may open the WhatsApp workspace's chats.
  const chatsModelId = useAppStore((state) => state.models.find((model) => model.name === 'chats')?.id ?? '');
  const canViewChats = usePermission(chatsModelId, 'view');
  const opensChats = useCanAccessPage('whatsapp_inbox') && !!chatsModelId && canViewChats;

  const [report, setReport] = useState<BroadcastReport | null>(null);
  const [group, setGroup] = useState<ResultGroup>('all');
  const [search, setSearch] = useState('');
  const [words, setWords] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const asked = useRef(0);
  const id = broadcast?.id ?? null;

  // The search waits for a pause in typing.
  useEffect(() => {
    const timer = window.setTimeout(() => setWords(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    if (!id) return;
    const mine = ++asked.current;
    setStatus('loading');
    try {
      const [figures, first] = await Promise.all([broadcastReport(id), broadcastRecipients(id, group, words, 0, PAGE)]);
      if (mine !== asked.current) return;
      setReport(figures);
      setRows(first.rows.map((row) => ({ ...row, id: row.chat_wid })));
      setTotal(first.total);
      setLimit(PAGE);
      setStatus('ready');
    } catch (error) {
      if (mine !== asked.current) return;
      console.error('[broadcasts] results:', error);
      setStatus('failed');
      setAttempt((value) => value + 1);
      throw error;
    }
  }, [id, group, words]);

  useEffect(() => { void load().catch(() => undefined); }, [load]);
  // A new broadcast starts on «الكل» with an empty search.
  useEffect(() => { setGroup('all'); setSearch(''); setWords(''); setReport(null); setRows([]); setTotal(0); }, [id]);

  // More rows as the list asks for them (its «عرض المزيد», or the end coming into view).
  const more = async (next: number) => {
    setLimit(next);
    if (!id || next <= rows.length || rows.length >= total) return;
    const mine = asked.current;
    try {
      const page = await broadcastRecipients(id, group, words, rows.length, Math.min(200, next - rows.length));
      if (mine !== asked.current) return;
      setRows((current) => {
        const seen = new Set(current.map((row) => row.id));
        return [...current, ...page.rows.filter((row) => !seen.has(row.chat_wid)).map((row) => ({ ...row, id: row.chat_wid }))];
      });
    } catch (error) {
      console.error('[broadcasts] more results:', error);
      setStatus('failed');
      setAttempt((value) => value + 1);
    }
  };

  const views: ListView[] = useMemo(() => {
    const r = report;
    const all: Array<[ResultGroup, string, string, number | undefined, boolean]> = [
      ['all', 'All', 'الكل', r?.total, true],
      ['waiting', 'Waiting', 'بالانتظار', r?.waiting, !!r?.waiting],
      ['reached', 'Sent', 'أُرسلت', r?.reached, true],
      ['delivered', 'Delivered', 'وصلت', r?.delivered, true],
      ['read', 'Read', 'قُرئت', r?.read, true],
      ['replied', 'Replied', 'ردّوا', r?.replied, true],
      ['failed', 'Not delivered', 'لم تصل', r?.failed, true],
      ['skipped', 'Not sent', 'لم تُرسل', r?.skipped, !!r?.skipped],
    ];
    return all.filter(([key, , , , shown]) => shown || key === group).map(([key, en, arText, count]) => ({ key, label: ar ? arText : en, count }));
  }, [report, ar, group]);

  const figures = report && [
    { key: 'delivered', label: t('Delivered (%)', 'الوصول (%)'), value: share(report.delivered, report.reached), hint: t(`${count(report.delivered, ar)} of ${count(report.reached, ar)} sent`, `${count(report.delivered, ar)} من ${count(report.reached, ar)}`) },
    { key: 'read', label: t('Read (%)', 'القراءة (%)'), value: share(report.read, report.reached), hint: t(`${count(report.read, ar)} read it`, `قرأها ${count(report.read, ar)}`) },
    { key: 'replied', label: t('Replied (%)', 'الرد (%)'), value: share(report.replied, report.reached), hint: t(`${count(report.replied, ar)} wrote back`, `كتب بعدها ${count(report.replied, ar)}`) },
    { key: 'failed', label: t('Not delivered', 'لم تصل'), value: report.failed, tone: report.failed > 0 ? 'danger' as const : 'default' as const,
      hint: report.skipped > 0 ? t(`${count(report.skipped, ar)} more not sent`, `ولم تُرسل إلى ${count(report.skipped, ar)}`) : undefined },
  ];

  const when = (value: string | null) => value ? formatFull(new Date(value), new Date(), ar ? 'ar' : 'en') : '';
  const note = (row: Row) => noteFor(row, ar, when);
  const filtered = group !== 'all' || !!words;
  const title = broadcast ? t(`Results: ${broadcast.name}`, `نتائج: ${broadcast.name}`) : t('Results', 'النتائج');

  return (
    <Overlay open={!!broadcast} onClose={onClose} title={title} size="wide" phonePresentation="full-screen">
      <div className="broadcast-results grid min-w-0 gap-4" dir={ar ? 'rtl' : 'ltr'}>
        {status === 'failed' && !report
          ? <FailedState message={t('The results could not be loaded. Nothing changed. Try again.', 'تعذّر تحميل النتائج. لم يتغيّر شيء. أعد المحاولة.')} attempt={attempt} onRetry={load} />
          : !report
            ? <LoadingShapes variant="list" rows={4} delay={0} label={t('Loading results', 'جارٍ تحميل النتائج')} />
            : <>
              {figures && <KeyFigures label={t('How the broadcast did', 'أداء الرسالة')} items={figures} />}
              <p className="broadcasts-quiet">{t('Replied counts customers who wrote in the conversation after it reached them.', '«ردّوا»: من كتب في المحادثة بعد أن وصلته الرسالة.')}</p>
              <ListControls views={views} activeView={group} onViewChange={(key) => setGroup(key as ResultGroup)} viewsLabel={t('Result groups', 'مجموعات النتائج')}
                search={search} onSearchChange={setSearch} searchLabel={t('Search recipients', 'البحث في المستلمين')} searchPlaceholder={t('Name or number', 'الاسم أو الرقم')}
                quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} resultCount={total} totalShownElsewhere
                onClearFilters={() => { setGroup('all'); setSearch(''); setWords(''); }} stacked
                // Every group stays in the row on a phone: ListControls' «المزيد» sheet cannot open over this sheet
                // (the shared Overlay opens one sheet at a time unless the inner one replaces).
                phoneViews={views.length} />
              {status === 'failed' && <FailedState message={t('The list could not be loaded. Nothing changed. Try again.', 'تعذّر تحميل القائمة. لم يتغيّر شيء. أعد المحاولة.')} attempt={attempt} onRetry={load} />}
              {status === 'loading' && rows.length === 0
                ? <LoadingShapes variant="list" rows={4} delay={0} label={t('Loading recipients', 'جارٍ تحميل المستلمين')} />
                : status !== 'failed' && <DataList<Row> rows={rows} total={total} pageSize={PAGE} limit={limit} onLimitChange={(next) => { void more(next); }}
                  resetKey={`${id}|${group}|${words}`} filtered={filtered} totalShownElsewhere
                  empty={{ text: t('No recipients yet. They appear here once the broadcast is scheduled.', 'لا مستلمين بعد. يظهرون هنا بعد جدولة الرسالة.') }}
                  rowActions={opensChats ? (row) => row.chat_record_id ? [{
                    key: 'chat', label: t(`Open the conversation with ${row.name ?? recipientNumber(row.chat_wid)}`, `فتح المحادثة مع ${row.name ?? recipientNumber(row.chat_wid)}`),
                    text: t('Conversation', 'المحادثة'), icon: <MessageCircle size={20} aria-hidden="true" />, href: `/whatsapp-workspace/inbox/${row.chat_record_id}`,
                  }] : [] : undefined}
                  rowActionsLabel={t('Conversation', 'المحادثة')}
                  columns={[
                    { key: 'name', primary: true, kind: 'text', phone: 'title', label: t('Customer', 'العميل'), value: (row) => row.name ?? recipientNumber(row.chat_wid) },
                    { key: 'status', kind: 'text', phone: 'chip', label: t('State', 'الحالة'),
                      render: (row) => <StatusChip tone={STATE[row.status][2]}>{ar ? STATE[row.status][1] : STATE[row.status][0]}</StatusChip> },
                    { key: 'number', kind: 'text', phone: 'fact', label: t('Number', 'الرقم'), value: (row) => recipientNumber(row.chat_wid),
                      render: (row) => <bdi dir="ltr">{recipientNumber(row.chat_wid)}</bdi> },
                    { key: 'when', kind: 'text', phone: 'fact', label: t('When', 'متى'), value: (row) => recipientMoment(row) ?? '', render: (row) => when(recipientMoment(row)) },
                    // One note, so a phone card keeps its three facts: why it was not reached, or when they wrote back.
                    { key: 'note', kind: 'text', phone: 'fact', label: t('Note', 'ملاحظة'), value: (row) => note(row) || '—' },
                  ]} />}
            </>}
      </div>
    </Overlay>
  );
}
