/** The database supplies all counts and their visibility; this home orders the existing queues, never recalculates them. */
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { workspacePageGrant } from '@/lib/access/pages';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { PageTop } from '@/components/ui/standard/PageTop';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { number } from '@/components/ui/standard/format';
import { useHrPageRead } from './availabilityDesign';
import { hrDay } from './standard';
import { useT } from './parts';
import './availabilityStandard.css';
const CARDS: Array<{ key: string; section: string; ar: string; en: string; warn?: boolean }> = [
  { key: 'leave_to_approve', section: 'time-leave', ar: 'إجازات تنتظر اعتمادك', en: 'Leave waiting for your approval' },
  { key: 'leave_to_validate', section: 'time-leave', ar: 'إجازات تنتظر مراجعة الموارد البشرية', en: 'Leave waiting for HR to check' },
  { key: 'time_to_approve', section: 'time-leave', ar: 'أوقات وتصحيحات تنتظر اعتمادك', en: 'Time and corrections waiting for you' },
  { key: 'jobs_to_approve', section: 'jobs', ar: 'وظائف تنتظر اعتماد ميزانيتها', en: 'Jobs waiting for budget approval' },
  { key: 'cases_open', section: 'jobs', ar: 'قوائم انضمام ومغادرة مفتوحة', en: 'Open joining and leaving checklists' },
  { key: 'tasks_overdue', section: 'jobs', ar: 'بنود متأخرة في القوائم', en: 'Checklist items past their date', warn: true },
  { key: 'reviews_back', section: 'jobs', ar: 'مراجعات قانونية عادت بملاحظات', en: 'Legal reviews back with changes', warn: true },
  { key: 'packs_to_receive', section: 'pay', ar: 'حزم رواتب تنتظر استلامك', en: 'Pay packs waiting for your receipt' },
  { key: 'cover_needed', section: 'availability', ar: 'غيابات تحتاج تغطية', en: 'Absences that need cover' },
  { key: 'ids_expiring', section: 'people', ar: 'هويات تنتهي خلال 60 يوماً', en: 'IDs expiring within 60 days', warn: true },
  { key: 'access_requests', section: 'access', ar: 'طلبات دخول تنتظر الفريق والصلاحيات', en: 'Access requests for Team & Access' },
  { key: 'my_tasks', section: 'my', ar: 'بنود أُسندت إليك', en: 'Items given to you' },
  { key: 'my_leave_waiting', section: 'my', ar: 'طلبات إجازتك بانتظار الاعتماد', en: 'Your leave requests waiting' },
];

export default function TodayPage({ onOpen }: { onOpen: (section: string) => void }) {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`), access = useAccessStore((state) => state.me);
  const authority = JSON.stringify([access?.user_id, access?.is_owner, access?.workspaces.map((workspace) => [workspace.id, workspace.member, workspace.permissions])]);
  return <TodayForActor key={`${actor}:${authority}`} onOpen={onOpen} />;
}
function TodayForActor({ onOpen }: { onOpen: (section: string) => void }) {
  const language = useStandardLanguage(), ar = language === 'ar', t = useT(), phone = useNarrowScreen(), canOpen = !!useAppStore.getState().authUid && useAccessStore.getState().me?.user_id === useAppStore.getState().currentUserId && workspacePageGrant(useAccessStore.getState().me, 'hr_today');
  const read = useHrPageRead((api) => api.today(), 'today', canOpen), data = read.data;
  const shown = CARDS.filter((card) => data && typeof data[card.key] === 'number' && Number(data[card.key]) > 0).sort((a, b) => Number(b.key === 'tasks_overdue') - Number(a.key === 'tasks_overdue'));
  // At most four counters (L3.1). Every other server queue remains an actionable list row.
  const counters = shown.slice(0, 4), rows = shown.slice(4).map((card) => ({ ...card, id: card.key }));
  return <section className="hr-availability-standard" aria-label={t('اليوم', 'Today')}><PageTop title={t('اليوم', 'Today')} phone={phone} subtitle={data?.today ? hrDay(data.today, language) : undefined} utilities={<Button tone="quiet" busy={read.loading} onClick={() => { void read.reload(); }}>{t('تحديث', 'Refresh')}</Button>} />
    {phone && <div className="hr-availability-actions"><Button tone="quiet" busy={read.loading} onClick={() => { void read.reload(); }}>{t('تحديث', 'Refresh')}</Button></div>}
    {!canOpen && <NoAccessState />}{read.error && <FailureBanner message={read.error} attempt={read.attempt} onClose={read.closeError} onRetry={read.retry} />}{read.loading && !data && <LoadingShapes variant="cards" />}
    {data?.enabled === false && <p>{t('مساحة الموارد البشرية متوقفة؛ القراءة متاحة والتغييرات تنتظر تشغيلها.', 'HR is switched off: you can read, and changes wait until it is switched on.')}</p>}
    {!!counters.length && <ul className="hr-today-counters">{counters.map((card) => <li key={card.key}><Button tone="secondary" fullWidth className={card.key === 'tasks_overdue' ? 'hr-today-counter hr-today-counter--late' : 'hr-today-counter'} onClick={() => onOpen(card.section)}><span className="hr-today-counter__contents"><span>{ar ? card.ar : card.en}</span><strong>{number(Number(data![card.key]))}</strong>{card.key === 'tasks_overdue' && <StatusChip tone="danger">{t('تجاوز الموعد', 'Past the due date')}</StatusChip>}</span></Button></li>)}</ul>}
    {data && <DataList rows={rows} columns={[
      { key: 'label', label: t('ما ينتظرك', 'What is waiting'), kind: 'text', primary: true, phone: 'title', value: (row) => ar ? row.ar : row.en },
      { key: 'count', label: t('بانتظارك', 'Waiting'), kind: 'number', phone: 'fact', value: (row) => Number(data[row.key]) },
    ]} onOpen={(row) => onOpen(row.section)} empty={{ text: counters.length ? t('هذه كل البنود التي تنتظرك.', 'These are all the items waiting for you.') : t('لا شيء ينتظرك اليوم.', 'Nothing is waiting for you today.') }} />}
  </section>;
}
