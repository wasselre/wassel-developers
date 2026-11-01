/**
 * The manager's tools that lived on the old overview: today's allocations per person, retrying
 * unassigned work, and the WhatsApp project assistant's settings. They open as they did: the
 * old overview's page key, then what app_sales_settings says the person may manage.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import Modal from '@/components/ui/Modal';
import { loadSalesSettings, salesRpc, type SalesSettings } from '@/lib/appSales/client';
import { riyadhDay } from '@/lib/appSales/routing';

const ProjectAgentSettings = lazy(() => import('@/pages/Settings/WhatsAppAiPage'));

export default function BoardTools({ isAr }: { isAr: boolean }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const { models, records, users, currentUserId } = useAppStore();
  const [settings, setSettings] = useState<SalesSettings | null>(null);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [drill, setDrill] = useState<{ title: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setSettings(null); setError('');
    void loadSalesSettings(currentUserId ?? '').then((v) => { if (!cancelled) setSettings(v); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, [currentUserId]);
  if (error) return <p className="app-notice">{t('Routing settings unavailable: ', 'إعدادات التوزيع غير متاحة: ')}{error}</p>;
  if (!settings?.is_manager) return null;
  const followups = records[models.find((m) => m.name === 'followups')?.id ?? ''] ?? [];
  const byId = new Map(followups.map((r) => [r.id, r]));
  const today = settings.working_day ?? riyadhDay();
  const allocations = settings.allocations.filter((a) => a.working_day === today && (settings.policy.cancelled_tasks_count || byId.get(a.task_id)?.data.followup_status !== 'cancelled'));
  const perAgent = new Map<string | null, Set<string>>();
  for (const a of allocations) { const ids = perAgent.get(a.agent_id) ?? new Set<string>(); ids.add(a.task_id); perAgent.set(a.agent_id, ids); }
  const overflow = new Set(allocations.filter((a) => ['overflow', 'everyone_full'].includes(a.reason)).map((a) => a.task_id));
  const retry = async () => {
    setRetrying(true);
    try { await salesRpc('app_sales_retry_unassigned'); setSettings(await loadSalesSettings(currentUserId ?? '')); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setRetrying(false); }
  };
  const name = (id: string) => { const u = users.find((x) => x.id === id); return (isAr ? u?.name_ar : u?.name_en) ?? id; };
  return (
    <>
      <section className="app-panel">
        <button type="button" className="app-secondary" disabled={retrying} onClick={() => void retry()}>{t('Retry unassigned work', 'إعادة توزيع المهام غير المعيّنة')}</button>
        <h3>{t('Daily allocations', 'التخصيص اليومي')}</h3>
        <p>{t('Includes completed tasks. Rescheduling keeps the original allocation day.', 'تشمل المهام المكتملة. تغيير موعد المهمة لا ينقل احتسابها إلى يوم آخر.')}</p>
        {overflow.size > 0 && <button type="button" className="app-secondary" onClick={() => setDrill({ title: t('Allocated outside the usual routing', 'تخصيص خارج التوزيع المعتاد'), ids: overflow })}>{t(`Outside the usual routing: ${overflow.size}`, `خارج التوزيع المعتاد: ${overflow.size}`)}</button>}
        {!settings.workload_agents.length ? <p className="app-muted">{t('Add people and their roles in Sales Settings → Members.', 'أضف الأعضاء وأدوارهم من إعدادات المبيعات ← الأعضاء.')}</p>
          : settings.workload_agents.map((a) => {
            const ids = perAgent.get(a.user_id) ?? new Set<string>();
            return <button key={a.user_id} type="button" className="app-load-row w-full" onClick={() => setDrill({ title: name(a.user_id), ids })}>
              <strong>{name(a.user_id)}</strong>
              <span className="app-load-bar"><i style={{ width: `${Math.min(100, a.capacity_per_day && a.capacity_per_day > 0 ? ids.size / a.capacity_per_day * 100 : 0)}%` }} /></span>
              <span>{ids.size} / {a.capacity_per_day ?? t('Not set', 'غير محددة')}</span>
              <span className="app-chip">{a.available ? t('Available', 'متاح') : t('Unavailable', 'غير متاح')}</span>
            </button>;
          })}
      </section>
      <section className="app-panel">
        <button type="button" className="app-secondary" aria-expanded={agentOpen} onClick={() => setAgentOpen((v) => !v)}>{t('Configure & review the WhatsApp project assistant', 'إعداد ومراجعة مساعد واتساب المشاريع')}</button>
        {agentOpen && <div className="mt-5"><Suspense fallback={<p>{t('Loading…', 'جارٍ التحميل…')}</p>}><ProjectAgentSettings /></Suspense></div>}
      </section>
      {drill && <Modal open onClose={() => setDrill(null)} title={drill.title} maxWidth="max-w-3xl">
        <div className="app-record-list">{[...drill.ids].map((id) => { const r = byId.get(id); return r ? <button key={id} type="button" onClick={() => navigate(`/model/followups/${id}`)}><span><strong>{String(r.data.client_name ?? id)}</strong><small>{String(r.data.scheduled_datetime ?? '')}</small></span><ArrowUpRight size={16} /></button> : null; })}
          {!drill.ids.size && <p>{t('No records behind this figure.', 'لا توجد سجلات لهذا الرقم.')}</p>}</div>
      </Modal>}
    </>
  );
}
