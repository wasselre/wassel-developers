/**
 * The board's first zone (board.attention.view): escalated alarms, overdue escalations, connection
 * faults and open rulings, live, whatever the period. "Nothing needs you" is said only when the
 * checks have really run; while calls and messages are not captured the screen says so.
 *
 * On the standard (L3): four counters first (red only for late work), then one group per kind, late first
 * (escalations, then overdue tasks, then rulings and faults). A group's heading counts all its items and shows the first
 * 10, then 20 more at a time (BoardGroup): one company had 349 items drawn at once. A counter leaves only its kind;
 * the person chips narrow it to that person's items (display only: the database already chose what
 * this role may see).
 */
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Unplug } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { lateWords } from '@/components/ui/standard/dates';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { HEALTH_LABELS } from '@/lib/levelZero/responses';
import type { Attention, BoardAlarm, OverdueRow } from '@/lib/salesBoard/client';
import { attentionState } from '@/lib/salesBoard/labels';
import { sortAlarms, sortOverdue } from '@/lib/salesBoard/order';
import { BoardGroup } from './BoardGroup';
import { useHas } from '@/lib/access/useAccess';
import AlarmRow from './AlarmRow';
import { alertWords, channelWords } from './alertWords';
import { BoardItem, BoardSection, Counter, Notice, useBoardWords } from './BoardParts';
import { n, when } from './boardFormat';

export type AttentionKind = 'escalations' | 'overdue' | 'rulings' | 'faults';

interface Props {
  data: Attention | null; failure: { message: string; attempt: number } | null; onRetry: () => Promise<void>;
  timeZone: string; person: string | null; kind: AttentionKind | null; onKind: (k: AttentionKind | null) => void; onChanged: () => void;
}

/**
 * What the list shows for the chosen person, so the counters, the count and the list agree (MB-BW-1). Faults have
 * no owner: they stay in for everyone.
 */
export function attentionFor(data: Attention, person: string | null) {
  const mine = (owner: { id: string } | null) => !person || owner?.id === person;
  return {
    escalations: sortAlarms(data.escalations.filter((a) => mine(a.owner))),
    overdue: sortOverdue(data.overdue.filter((o) => mine(o.assignee))),
    rulings: sortAlarms(data.rulings.filter((a) => mine(a.owner))),
    channels: data.faults.channels,
    alerts: data.faults.alerts,
  };
}
const shownCount = (v: ReturnType<typeof attentionFor>) => v.escalations.length + v.overdue.length + v.rulings.length + v.channels.length + v.alerts.length;

export function AttentionCounters({ data, person, kind, onKind }: Pick<Props, 'data' | 'person' | 'kind' | 'onKind'>) {
  const { t } = useBoardWords();
  const canRule = useHas('sales', 'board.alarms.rule');
  if (!data) return null;
  const v = attentionFor(data, person);
  const everyone = person ? t(' · for everyone', ' · للجميع') : '';
  // Each counter means something to this person (MB-UI-2): rulings only for whoever may rule, faults only beyond their own view.
  const counters: Array<{ k: AttentionKind; value: number; label: string; late: boolean }> = [
    { k: 'escalations', value: v.escalations.length, label: t('Escalated alarms', 'تنبيهات مصعّدة'), late: true },
    { k: 'overdue', value: v.overdue.length, label: t('Tasks overdue past the line', 'مهام تأخرت عن الحد'), late: true },
    ...(canRule ? [{ k: 'rulings' as const, value: v.rulings.length, label: t('Waiting for your ruling', 'بانتظار حكمك'), late: false }] : []),
    ...(data.scope !== 'own' ? [{ k: 'faults' as const, value: v.channels.length + v.alerts.length, label: `${t('Connection faults', 'أعطال الربط')}${everyone}`, late: false }] : []),
  ];
  return (
    <div className="board__counters-room"><div className="board__counters" role="group" aria-label={t('Counters', 'العدادات')}>
      {counters.map((c) => <Counter key={c.k} value={n(c.value)} label={c.label} late={c.late && c.value > 0} pressed={kind === c.k} onClick={() => onKind(kind === c.k ? null : c.k)} />)}
    </div></div>
  );
}

export default function AttentionZone({ data, failure, onRetry, timeZone, person, kind, onChanged }: Omit<Props, "onKind"> & { onKind?: Props["onKind"] }) {
  const { isAr, t } = useBoardWords();
  const navigate = useNavigate();
  const state = data ? attentionState(data, Date.now()) : null;
  const view = data ? attentionFor(data, person) : null;
  const show = (k: AttentionKind) => !kind || kind === k;
  // BW-FS-4: whoever manages connections reconnects a channel themselves, and may read the server's own error.
  const canConnect = useHas('technical', 'connections.manage');
  const alarm = (a: BoardAlarm) => <AlarmRow key={a.id} alarm={a} timeZone={timeZone} answers={data!.answers_enabled} onChanged={onChanged} />;
  const overdue = (o: OverdueRow) => {
    const late = Date.now() - Date.parse(o.due_at);
    return <BoardItem key={o.task_id} late
      chips={<StatusChip tone="danger">{lateWords(late, isAr ? 'ar' : 'en') || t('Overdue', 'متأخرة')}</StatusChip>}
      title={<>{t('Task overdue past the line', 'مهمة تأخرت عن الحد')} · <span dir="auto">{o.client_name ?? '—'}</span></>}
      ownerLabel={t('Owner', 'المسؤول')} owner={o.assignee ? (isAr ? o.assignee.ar : o.assignee.en) : t('Unassigned', 'بلا مسؤول')}
      facts={[{ key: 'due', label: <>{t('Due', 'موعدها')} <bdi>{when(o.due_at, timeZone, isAr)}</bdi></> }]}
      actions={<Button tone="secondary" icon={<ArrowUpRight aria-hidden="true" />} onClick={() => navigate(`/model/followups/${o.task_id}`)}>{t('Open the task', 'افتح المهمة')}</Button>} />;
  };
  const channel = (h: Attention['faults']['channels'][number]) => {
      const words = channelWords(h.status, isAr, canConnect);
      const settings = canConnect && /wa|whatsapp/i.test(h.channel_key) ? '/whatsapp-workspace/lines' : null;
      return <BoardItem key={`ch-${h.channel_key}`}
        chips={<StatusChip tone="danger">{HEALTH_LABELS[h.status][isAr ? 1 : 0]}</StatusChip>}
        title={<span className="inline-flex items-center gap-2"><Unplug size={20} aria-hidden="true" />{isAr ? h.label_ar : h.label_en}</span>}
        reason={<>{words.what} {words.todo}{canConnect && h.error && (
          <details className="board__details"><summary>{t('Technical details', 'تفاصيل تقنية')}</summary><bdi dir="ltr">{h.error}</bdi></details>
        )}</>}
        ownerLabel={t('Owner', 'المسؤول')}
        facts={[...(person ? [{ key: 'all', label: <strong>{t('For everyone', 'للجميع')}</strong> }] : []), ...(h.last_ok_at ? [{ key: 'ok', label: <>{t('last good update', 'آخر تحديث')} <bdi>{when(h.last_ok_at, timeZone, isAr)}</bdi></> }] : [])]}
        actions={settings ? <Button tone="secondary" icon={<ArrowUpRight aria-hidden="true" />} onClick={() => navigate(settings)}>{t('Open WhatsApp lines', 'افتح خطوط واتساب')}</Button> : undefined} />;
  };
    // UI-SI-07 / BW-FS-4: the alert in plain words, what to do and where; never its code.
  const alert = (a: Attention['faults']['alerts'][number]) => { const words = alertWords(a.kind, isAr, a.detail); return <BoardItem key={`al-${a.id}`}
      title={<span className="inline-flex items-center gap-2"><Unplug size={20} aria-hidden="true" />{t('System alert', 'تنبيه نظام')}</span>}
      reason={<>{words.what} {words.todo}</>}
      ownerLabel={t('Owner', 'المسؤول')}
      facts={[...(person ? [{ key: 'all', label: <strong>{t('For everyone', 'للجميع')}</strong> }] : []), { key: 'at', label: <bdi>{when(a.created_at, timeZone, isAr)}</bdi> }]}
      actions={words.link ? <Button tone="secondary" icon={<ArrowUpRight aria-hidden="true" />} onClick={() => navigate(words.link!.to)}>{words.link.label}</Button> : undefined} />; };
  const shown = view ? (['escalations', 'overdue', 'rulings', 'faults'] as const).filter((k) => show(k) && (k === 'faults' ? view.channels.length + view.alerts.length : view[k].length) > 0) : [];
  const groups = view && <>
    {shown.includes('escalations') && <BoardGroup group="escalations" title={t('Escalated alarms', 'تنبيهات مصعّدة')} items={view.escalations} itemKey={(a) => a.id} renderItem={alarm} />}
    {shown.includes('overdue') && <BoardGroup group="overdue" title={t('Tasks overdue past the line', 'مهام تأخرت عن الحد')} items={view.overdue} itemKey={(o) => o.task_id} renderItem={overdue} />}
    {shown.includes('rulings') && <BoardGroup group="rulings" title={t('Waiting for a ruling', 'بانتظار الحكم')} items={view.rulings} itemKey={(a) => a.id} renderItem={alarm} />}
    {shown.includes('faults') && <BoardGroup group="faults" title={t('Connection faults', 'أعطال الربط')}
      items={[...view.channels.map((h) => ({ key: `ch-${h.channel_key}`, draw: () => channel(h) })), ...view.alerts.map((a) => ({ key: `al-${a.id}`, draw: () => alert(a) }))]} itemKey={(f) => f.key} renderItem={(f) => f.draw()} />}
  </>;

  return (
    <BoardSection title={t('What needs you now', 'ما يحتاجك الآن')} label={t('What needs you now', 'ما يحتاجك الآن')}
      meta={view && state === 'needs_you' ? t(`${n(shownCount(view))} items`, `${n(shownCount(view))} عنصر`) : undefined}>
      {failure && <FailedState message={failure.message} attempt={failure.attempt} onRetry={onRetry} />}
      {!data && !failure && <LoadingShapes variant="list" rows={3} label={t('Loading what needs you', 'جارٍ تحميل ما يحتاجك')} />}
      {data && !data.capture_enabled && <Notice>{t('Calls and messages are not being captured, so nothing here covers them.', 'تسجيل المكالمات والرسائل متوقف، فلا يشملها شيء هنا.')}</Notice>}
      {state === 'nothing' && <Notice tone="success" role="status">{t('Nothing needs you', 'لا شيء يحتاجك الآن')}</Notice>}
      {state === 'not_checked' && <Notice>{t('The checks have not run recently, so this may be missing something.', 'لم تعمل الفحوصات مؤخراً، فقد يفوت هذا العرض شيء.')}</Notice>}
      {data && state === 'needs_you' && (shown.length
        ? groups
        : <p className="board__meta">{t('Nothing here for this choice. Clear the counter or the person to see the rest.', 'لا شيء هنا لهذا الاختيار. ألغِ العداد أو الشخص لترى الباقي.')}</p>)}
    </BoardSection>
  );
}
