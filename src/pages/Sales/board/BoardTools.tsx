/**
 * The manager's tools that lived on the old overview: today's allocations per person, retrying
 * unassigned work, and the WhatsApp project assistant's settings. They open as they did: the
 * old overview's page key, then what app_sales_settings says the person may manage.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { loadSalesSettings, salesRpc, type SalesSettings } from '@/lib/appSales/client';
import { riyadhDay } from '@/lib/appSales/routing';
import { BoardItem, BoardSection, useBoardWords } from './BoardParts';
import { latin, n, when } from './boardFormat';

const ProjectAgentSettings = lazy(() => import('@/pages/Settings/WhatsAppAiPage'));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function BoardTools() {
  const { isAr, t } = useBoardWords();
  const navigate = useNavigate();
  const { models, records, users, currentUserId } = useAppStore();
  const [settings, setSettings] = useState<SalesSettings | null>(null);
  const [error, setError] = useState('');
  const [retryFailure, setRetryFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [drill, setDrill] = useState<{ title: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setSettings(null); setError('');
    void loadSalesSettings(currentUserId ?? '').then((v) => { if (!cancelled) setSettings(v); })
      .catch((e) => { if (!cancelled) setError(message(e)); });
    return () => { cancelled = true; };
  }, [currentUserId]);
  if (error) return <p className="board__notice">{t('Routing settings unavailable: ', 'إعدادات التوزيع غير متاحة: ')}{error}</p>;
  if (!settings?.is_manager) return null;
  const followups = records[models.find((m) => m.name === 'followups')?.id ?? ''] ?? [];
  const byId = new Map(followups.map((r) => [r.id, r]));
  const today = settings.working_day ?? riyadhDay();
  const allocations = settings.allocations.filter((a) => a.working_day === today && (settings.policy.cancelled_tasks_count || byId.get(a.task_id)?.data.followup_status !== 'cancelled'));
  const perAgent = new Map<string | null, Set<string>>();
  for (const a of allocations) { const ids = perAgent.get(a.agent_id) ?? new Set<string>(); ids.add(a.task_id); perAgent.set(a.agent_id, ids); }
  const agentOf = new Map(allocations.map((a) => [a.task_id, a.agent_id]));
  const overflow = new Set(allocations.filter((a) => ['overflow', 'everyone_full'].includes(a.reason)).map((a) => a.task_id));
  const retry = async () => {
    setRetrying(true);
    try { await salesRpc('app_sales_retry_unassigned'); setSettings(await loadSalesSettings(currentUserId ?? '')); setRetryFailure(null); }
    catch (e) { setRetryFailure((f) => ({ message: t(`Unassigned work was not retried: ${message(e)}. Nothing changed.`, `لم تُعد محاولة التوزيع: ${message(e)}. لم يتغير شيء.`), attempt: (f?.attempt ?? 0) + 1 })); }
    finally { setRetrying(false); }
  };
  const name = (id: string) => { const u = users.find((x) => x.id === id); return (isAr ? u?.name_ar || u?.name_en : u?.name_en || u?.name_ar) || t('Former employee', 'موظف سابق'); };
  return (
    <>
      <BoardSection title={t('Daily allocations', 'التخصيص اليومي')} label={t('Daily allocations', 'التخصيص اليومي')}>
        <p className="board__meta">{t('Includes completed tasks. Rescheduling keeps the original allocation day.', 'تشمل المهام المكتملة. تغيير موعد المهمة لا ينقل احتسابها إلى يوم آخر.')}</p>
        {retryFailure && <FailureBanner message={retryFailure.message} attempt={retryFailure.attempt} onRetry={retry} onClose={() => setRetryFailure(null)} />}
        <div className="board__actions">
          <Button tone="secondary" busy={retrying} onClick={() => void retry()}>{t('Retry unassigned work', 'إعادة توزيع المهام غير المعيّنة')}</Button>
          {overflow.size > 0 && <Button tone="secondary" onClick={() => setDrill({ title: t('Allocated outside the usual routing', 'تخصيص خارج التوزيع المعتاد'), ids: overflow })}>{t(`Outside the usual routing: ${n(overflow.size)}`, `خارج التوزيع المعتاد: ${n(overflow.size)}`)}</Button>}
        </div>
        {!settings.workload_agents.length ? <p className="board__meta">{t('Add people and their roles in Sales Settings → Members.', 'أضف الأعضاء وأدوارهم من إعدادات المبيعات ← الأعضاء.')}</p>
          : <div className="board__section">{settings.workload_agents.map((a) => {
            const ids = perAgent.get(a.user_id) ?? new Set<string>();
            return <button key={a.user_id} type="button" className="board__load-row" onClick={() => setDrill({ title: name(a.user_id), ids })}>
              <strong dir="auto">{name(a.user_id)}</strong>
              <span className="board__bar" aria-hidden="true"><i style={{ width: `${Math.min(100, a.capacity_per_day && a.capacity_per_day > 0 ? ids.size / a.capacity_per_day * 100 : 0)}%` }} /></span>
              <Num>{n(ids.size)} / {a.capacity_per_day == null ? t('Not set', 'غير محددة') : n(a.capacity_per_day)}</Num>
              <StatusChip tone={a.available ? 'success' : 'quiet'}>{a.available ? t('Available', 'متاح') : t('Unavailable', 'غير متاح')}</StatusChip>
            </button>;
          })}</div>}
      </BoardSection>
      <BoardSection title={t('WhatsApp project assistant', 'مساعد واتساب المشاريع')}>
        <span className="board__wrap"><Button tone="secondary" aria-expanded={agentOpen} onClick={() => setAgentOpen((v) => !v)}>{t('Configure & review the WhatsApp project assistant', 'إعداد ومراجعة مساعد واتساب المشاريع')}</Button></span>
        {agentOpen && <div className="board__card"><Suspense fallback={<LoadingShapes variant="form" label={t('Loading…', 'جارٍ التحميل…')} />}><ProjectAgentSettings /></Suspense></div>}
      </BoardSection>
      <Overlay open={!!drill} onClose={() => setDrill(null)} title={drill?.title ?? ''}>
        {drill && (drill.ids.size
          ? <ul className="board__items">{[...drill.ids].map((id) => { const r = byId.get(id); return r ? <BoardItem key={id}
            title={<span dir="auto">{String(r.data.client_name ?? id)}</span>}
            ownerLabel={t('Assignee', 'المسؤول')} owner={agentOf.get(id) ? name(agentOf.get(id)!) : t('Unassigned', 'بلا مسؤول')}
            facts={r.data.scheduled_datetime ? [{ key: 'at', label: <bdi>{Number.isNaN(Date.parse(String(r.data.scheduled_datetime))) ? latin(String(r.data.scheduled_datetime)) : when(String(r.data.scheduled_datetime), 'Asia/Riyadh', isAr)}</bdi> }] : []}
            actions={<Button tone="secondary" icon={<ArrowUpRight aria-hidden="true" />} onClick={() => navigate(`/model/followups/${id}`)}>{t('Open the task', 'افتح المهمة')}</Button>} /> : null; })}</ul>
          : <p className="board__meta">{t('No records behind this figure.', 'لا توجد سجلات لهذا الرقم.')}</p>)}
      </Overlay>
    </>
  );
}
