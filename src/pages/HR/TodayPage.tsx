/**
 * HR → «اليوم»: what waits for the signed-in person, counted by the database and only for the
 * keys they hold (app_hr_today).
 */
import { Empty, Heading, Loading, Note, Refusal, useHrLoad, useIsAr, useT } from './parts';
import { dayText, numberText } from '@/lib/hr/format';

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
  { key: 'ids_expiring', section: 'people', ar: 'هويات تنتهي خلال ٦٠ يوماً', en: 'IDs expiring within 60 days', warn: true },
  { key: 'access_requests', section: 'access', ar: 'طلبات دخول تنتظر الفريق والصلاحيات', en: 'Access requests for Team & Access' },
  { key: 'my_tasks', section: 'my', ar: 'بنود أُسندت إليك', en: 'Items given to you' },
  { key: 'my_leave_waiting', section: 'my', ar: 'طلبات إجازتك بانتظار الاعتماد', en: 'Your leave requests waiting' },
];

export default function TodayPage({ onOpen }: { onOpen: (section: string) => void }) {
  const isAr = useIsAr();
  const t = useT();
  const { data, error, loading, reload } = useHrLoad((a) => a.today(), []);
  const shown = CARDS.filter((c) => data && typeof data[c.key] === 'number');
  return <section className="space-y-4" aria-label={t('اليوم', 'Today')}>
    <Heading title={t('اليوم', 'Today')} text={data ? dayText(String(data.today), isAr) : undefined} onReload={() => void reload()} loading={loading} />
    {data && data.enabled === false && <Note tone="warn">{t('مساحة الموارد البشرية متوقفة؛ القراءة متاحة والتغييرات تنتظر تشغيلها.', 'HR is switched off: you can read, and changes wait until it is switched on.')}</Note>}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && shown.every((c) => !data[c.key]) && <Empty text={t('لا شيء ينتظرك اليوم.', 'Nothing is waiting for you today.')} />}
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {shown.filter((c) => Number(data?.[c.key]) > 0).map((c) => <li key={c.key}>
        <button type="button" onClick={() => onOpen(c.section)}
          className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-start ${c.warn ? 'border-amber-200 bg-amber-50' : 'border-[#e3ccb866] bg-white'}`}>
          <span className="text-sm">{isAr ? c.ar : c.en}</span>
          <strong className="text-lg text-[#6B4226]">{numberText(Number(data?.[c.key]), isAr)}</strong>
        </button>
      </li>)}
    </ul>
  </section>;
}
