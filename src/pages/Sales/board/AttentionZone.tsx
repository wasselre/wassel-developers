/**
 * The board's first zone (board.attention.view): escalated alarms, overdue escalations, connection
 * faults and open rulings, live, whatever the period. "Nothing needs you" is said only when the
 * checks have really run; while calls and messages are not captured the screen says so.
 *
 * On the standard (L3): four counters first (red only for late work), then one list, late first
 * (escalations, then overdue tasks, then rulings and faults). A counter filters the list to its kind;
 * the person chips narrow it to that person's items (display only: the database already chose what
 * this role may see).
 */
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Unplug } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { HEALTH_LABELS } from '@/lib/levelZero/responses';
import type { Attention, BoardAlarm, OverdueRow } from '@/lib/salesBoard/client';
import { attentionCount, attentionState } from '@/lib/salesBoard/labels';
import AlarmRow from './AlarmRow';
import { BoardItem, BoardSection, Counter, Notice, useBoardWords } from './BoardParts';
import { n, when } from './boardFormat';

export type AttentionKind = 'escalations' | 'overdue' | 'rulings' | 'faults';

interface Props {
  data: Attention | null; failure: { message: string; attempt: number } | null; onRetry: () => Promise<void>;
  timeZone: string; person: string | null; kind: AttentionKind | null; onKind: (k: AttentionKind | null) => void; onChanged: () => void;
}

export function AttentionCounters({ data, kind, onKind }: Pick<Props, 'data' | 'kind' | 'onKind'>) {
  const { t } = useBoardWords();
  if (!data) return null;
  const counters: Array<{ k: AttentionKind; value: number; label: string; late: boolean }> = [
    { k: 'escalations', value: data.escalations.length, label: t('Escalated alarms', 'تنبيهات مصعّدة'), late: true },
    { k: 'overdue', value: data.overdue.length, label: t('Tasks overdue past the line', 'مهام تأخرت عن الحد'), late: true },
    { k: 'rulings', value: data.rulings.length, label: t('Waiting for your ruling', 'بانتظار حكمك'), late: false },
    { k: 'faults', value: data.faults.channels.length + data.faults.alerts.length, label: t('Connection faults', 'أعطال الربط'), late: false },
  ];
  return (
    <div className="board__counters" role="group" aria-label={t('Counters', 'العدادات')}>
      {counters.map((c) => <Counter key={c.k} value={n(c.value)} label={c.label} late={c.late && c.value > 0} pressed={kind === c.k} onClick={() => onKind(kind === c.k ? null : c.k)} />)}
    </div>
  );
}

export default function AttentionZone({ data, failure, onRetry, timeZone, person, kind, onChanged }: Omit<Props, "onKind"> & { onKind?: Props["onKind"] }) {
  const { isAr, t } = useBoardWords();
  const navigate = useNavigate();
  const state = data ? attentionState(data, Date.now()) : null;
  const mine = (owner: { id: string } | null) => !person || owner?.id === person;
  const show = (k: AttentionKind) => !kind || kind === k;
  const alarm = (a: BoardAlarm) => <AlarmRow key={a.id} alarm={a} timeZone={timeZone} answers={data!.answers_enabled} onChanged={onChanged} />;
  const overdue = (o: OverdueRow) => {
    const late = Date.now() - Date.parse(o.due_at);
    return <BoardItem key={o.task_id} late
      chips={<StatusChip tone="danger" late={late > 0 ? late : undefined}>{t('Overdue', 'متأخرة')}</StatusChip>}
      title={<>{t('Task overdue past the line', 'مهمة تأخرت عن الحد')} · <span dir="auto">{o.client_name ?? '—'}</span></>}
      ownerLabel={t('Owner', 'المسؤول')} owner={o.assignee ? (isAr ? o.assignee.ar : o.assignee.en) : t('Unassigned', 'بلا مسؤول')}
      facts={[{ key: 'due', label: <>{t('Due', 'موعدها')} <bdi>{when(o.due_at, timeZone, isAr)}</bdi></> }]}
      actions={<Button tone="secondary" icon={<ArrowUpRight aria-hidden="true" />} onClick={() => navigate(`/model/followups/${o.task_id}`)}>{t('Open the task', 'افتح المهمة')}</Button>} />;
  };
  const items = data ? [
    ...(show('escalations') ? data.escalations.filter((a) => mine(a.owner)).map(alarm) : []),
    ...(show('overdue') ? data.overdue.filter((o) => mine(o.assignee)).map(overdue) : []),
    ...(show('rulings') ? data.rulings.filter((a) => mine(a.owner)).map(alarm) : []),
    ...(show('faults') ? data.faults.channels.map((h) => <BoardItem key={`ch-${h.channel_key}`}
      chips={<StatusChip tone="danger">{HEALTH_LABELS[h.status][isAr ? 1 : 0]}</StatusChip>}
      title={<span className="inline-flex items-center gap-2"><Unplug size={20} aria-hidden="true" />{isAr ? h.label_ar : h.label_en}</span>}
      ownerLabel={t('Owner', 'المسؤول')}
      facts={[...(h.last_ok_at ? [{ key: 'ok', label: <>{t('last good update', 'آخر تحديث')} <bdi>{when(h.last_ok_at, timeZone, isAr)}</bdi></> }] : []),
        ...(h.error ? [{ key: 'err', label: <bdi dir="ltr">{h.error}</bdi> }] : [])]} />) : []),
    ...(show('faults') ? data.faults.alerts.map((a) => <BoardItem key={`al-${a.id}`}
      title={<span className="inline-flex items-center gap-2"><Unplug size={20} aria-hidden="true" />{t('System alert', 'تنبيه نظام')}</span>}
      ownerLabel={t('Owner', 'المسؤول')}
      facts={[{ key: 'kind', label: <bdi dir="ltr">{a.kind}</bdi> }, { key: 'at', label: <bdi>{when(a.created_at, timeZone, isAr)}</bdi> }]} />) : []),
  ] : [];

  return (
    <BoardSection title={t('What needs you now', 'ما يحتاجك الآن')} label={t('What needs you now', 'ما يحتاجك الآن')}
      meta={data && state === 'needs_you' ? t(`${n(attentionCount(data))} items`, `${n(attentionCount(data))} عنصر`) : undefined}>
      {failure && <FailedState message={failure.message} attempt={failure.attempt} onRetry={onRetry} />}
      {!data && !failure && <LoadingShapes variant="list" rows={3} label={t('Loading what needs you', 'جارٍ تحميل ما يحتاجك')} />}
      {data && !data.capture_enabled && <Notice>{t('Calls and messages are not being captured, so nothing here covers them.', 'تسجيل المكالمات والرسائل متوقف، فلا يشملها شيء هنا.')}</Notice>}
      {state === 'nothing' && <Notice tone="success" role="status">{t('Nothing needs you', 'لا شيء يحتاجك الآن')}</Notice>}
      {state === 'not_checked' && <Notice>{t('The checks have not run recently, so this may be missing something.', 'لم تعمل الفحوصات مؤخراً، فقد يفوت هذا العرض شيء.')}</Notice>}
      {data && state === 'needs_you' && (items.length
        ? <ul className="board__items">{items}</ul>
        : <p className="board__meta">{t('Nothing here for this choice. Clear the counter or the person to see the rest.', 'لا شيء هنا لهذا الاختيار. ألغِ العداد أو الشخص لترى الباقي.')}</p>)}
    </BoardSection>
  );
}
