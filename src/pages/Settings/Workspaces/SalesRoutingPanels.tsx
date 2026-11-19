/**
 * Sales routing settings that used to live on the legacy Sales settings page
 * (moved 2026-10-11, migration 20261011090000): per person, whether new work is
 * routed to them and their project teams (Members tab); the project interest
 * signals and the two routing rules (General tab). Saved through
 * app_sales_routing_save, which checks permissions and writes the audit log;
 * roles, membership and capacity are never touched from here.
 */
import { useCallback, useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { loadSalesRouting, saveSalesRouting } from '@/lib/access/client';
import { scopeRank } from '@/lib/access/types';
import type { SalesInterestSignal, SalesRouting, SalesRoutingAction, WorkspaceConfig } from '@/lib/access/types';
import { Button, Empty, Panel, inputClass, nameOf, useIsAr } from './ui';
import { Messages } from './SchedulePanels';
import { WsSelect } from './WorkspaceStandard';

export function useSalesRouting(workspaceId: string | null) {
  const isAr = useIsAr();
  const [routing, setRouting] = useState<SalesRouting | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setRouting(null); setError('');
    if (workspaceId) loadSalesRouting(workspaceId).then((r) => live && setRouting(r)).catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
  }, [workspaceId]);
  const save = useCallback(async (action: SalesRoutingAction, payload: Record<string, unknown>) => {
    if (!workspaceId) return false;
    setBusy(true); setError(''); setNotice('');
    try { setRouting(await saveSalesRouting(workspaceId, action, payload)); setNotice(isAr ? 'تم الحفظ.' : 'Saved.'); return true; }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; }
    finally { setBusy(false); }
  }, [workspaceId, isAr]);
  return { routing, error, notice, busy, save };
}

/** Members tab: whether new work is routed to this person, and their project teams. */
export function MemberRoutingPanel({ userId, config }: { userId: string; config: WorkspaceConfig }) {
  const isAr = useIsAr();
  const { routing, error, notice, busy, save } = useSalesRouting(config.workspace.id);
  const canManage = scopeRank(config.my_permissions['workspace.members.manage']) > 0;
  const member = config.members.find((m) => m.user_id === userId);
  const saved = routing?.members.find((m) => m.user_id === userId);
  const [available, setAvailable] = useState(true);
  const [projects, setProjects] = useState<string[]>([]);
  useEffect(() => { if (saved) { setAvailable(saved.available); setProjects(saved.project_ids); } }, [saved]);
  if (!member) return null;
  const changed = !!saved && (saved.available !== available || [...saved.project_ids].sort().join() !== [...projects].sort().join());
  return (
    <Panel title={`${nameOf(isAr, member)} — ${isAr ? 'العملاء الجدد والمشاريع' : 'new leads and projects'}`}
      hint={isAr ? 'التوزيع يبدأ بمالك العميل، ثم فريق مشروع العميل، ثم الأقل انشغالاً — ضمن الطاقة اليومية.'
        : 'Routing goes to the client’s owner first, then the client’s project team, then the least busy — within daily capacity.'}
      actions={canManage ? <Button disabled={busy || !changed} onClick={() => void save('member_routing_save', { user_id: userId, available, project_ids: projects })}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button> : undefined}>
      <Messages error={error} notice={notice} />
      {!routing ? <p role="status" className="text-sm text-(--standard-earth)">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p> : <div className="grid gap-4">
        <label className="flex items-start gap-2 text-base">
          <input type="checkbox" className="mt-0.5" checked={available} disabled={!canManage} onChange={(e) => setAvailable(e.target.checked)} />
          <span><b className="text-charcoal">{isAr ? 'يستقبل عملاً جديداً' : 'Takes new work'}</b>
            <span className="block text-sm text-(--standard-earth)">{isAr ? 'عند الإيقاف لا يُوزَّع عليه أي عمل جديد — حتى لعملائه — حتى يُعاد تشغيله. مناسب لمن يغيب فترة.'
              : 'When off, no new work is routed to them — not even for their own clients — until it is back on. For someone away for a while.'}</span></span>
        </label>
        <div className="grid gap-1.5">
          <span className="text-sm font-bold text-(--standard-earth)">{isAr ? 'فرق المشاريع' : 'Project teams'}</span>
          {!routing.projects.length ? <p className="text-sm text-(--standard-earth)">{isAr ? 'أضف مشاريع للمحفظة لتحديد فريق كل مشروع.' : 'Add portfolio projects to set up project teams.'}</p> : (
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {routing.projects.map((p) => (
                <label key={p.id} className="flex items-center gap-1.5 text-base">
                  <input type="checkbox" checked={projects.includes(p.id)} disabled={!canManage}
                    onChange={(e) => setProjects(e.target.checked ? [...projects, p.id] : projects.filter((x) => x !== p.id))} />{p.name}
                </label>
              ))}
            </div>
          )}
          <p className="text-sm text-(--standard-earth)">{isAr ? 'عملاء هذه المشاريع الجدد يذهبون إليه قبل البقية.' : 'New clients interested in these projects go to them before others.'}</p>
        </div>
      </div>}
    </Panel>
  );
}

const SIGNALS: Array<[SalesInterestSignal['signal'], string, string]> = [['form', 'Lead form', 'نموذج'], ['campaign', 'Campaign', 'حملة'], ['ad', 'Ad', 'إعلان']];

/** General tab: lead form / campaign / ad → project, and the two routing rules. */
export function SalesInterestPanel({ config }: { config: WorkspaceConfig }) {
  const isAr = useIsAr();
  const { routing, error, notice, busy, save } = useSalesRouting(config.workspace.id);
  const canManage = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  const [rows, setRows] = useState<SalesInterestSignal[]>([]);
  const [unknown, setUnknown] = useState<SalesRouting['policy']['unknown_project']>('any_available');
  const [cancelled, setCancelled] = useState(true);
  const [creatorKeeps, setCreatorKeeps] = useState(true);
  useEffect(() => {
    if (!routing) return;
    setRows(routing.mappings); setUnknown(routing.policy.unknown_project); setCancelled(routing.policy.cancelled_tasks_count);
    setCreatorKeeps(routing.policy.creator_keeps_client !== false);
  }, [routing]);
  const patch = (i: number, p: Partial<SalesInterestSignal>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const incomplete = rows.some((r) => !r.value.trim() || !r.project_id);
  return (
    <Panel title={isAr ? 'اهتمام العميل بالمشروع والتوزيع' : 'Project interest and routing'}
      hint={isAr ? 'الاهتمام الذي يسجله العميل صراحة هو المعتمد. إشارات الحملة والنموذج تحدد المشروع، وتعارضها يظهر للمراجعة. تبقى بيانات الحملة الأصلية محفوظة.'
        : 'Interest the client states explicitly wins. Campaign and form signals set the project; conflicting signals are flagged for review. Original attribution stays in history.'}
      actions={canManage ? <Button disabled={busy || !routing || incomplete} onClick={() => void save('interest_save', { mappings: rows.map((r) => ({ ...r, value: r.value.trim() })), unknown_project: unknown, cancelled_tasks_count: cancelled, creator_keeps_client: creatorKeeps })}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button> : undefined}>
      <Messages error={error} notice={notice} />
      {!routing ? <p role="status" className="text-sm text-(--standard-earth)">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p> : <div className="grid gap-4">
        <div className="grid gap-2">
          <span className="text-sm font-bold text-(--standard-earth)">{isAr ? 'إشارات المشروع' : 'Project signals'}</span>
          {!rows.length ? <Empty>{isAr ? 'لا إشارات بعد — يُحدد المشروع مما يختاره العميل فقط.' : 'No signals yet — the project comes only from what the client chooses.'}</Empty> : rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 sm:grid-cols-[110px_1fr_1fr_auto] gap-2 items-center">
              <WsSelect label={isAr ? 'المصدر' : 'Source'} value={r.signal} disabled={!canManage} onChange={(e) => patch(i, { signal: e.target.value as SalesInterestSignal['signal'] })} hideLabel>
                {SIGNALS.map(([k, en, ar]) => <option key={k} value={k}>{isAr ? ar : en}</option>)}
              </WsSelect>
              <input aria-label={isAr ? 'رقم النموذج أو الحملة أو الإعلان' : 'Form, campaign or ad ID'} className={inputClass} dir="ltr" placeholder={isAr ? 'المعرّف' : 'ID'} value={r.value} disabled={!canManage} onChange={(e) => patch(i, { value: e.target.value })} />
              <WsSelect label={isAr ? 'المشروع' : 'Project'} value={r.project_id} disabled={!canManage} onChange={(e) => patch(i, { project_id: e.target.value })} hideLabel>
                <option value="">{isAr ? 'اختر المشروع' : 'Choose the project'}</option>
                {routing.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </WsSelect>
              {canManage ? <Button tone="danger" label={isAr ? 'حذف' : 'Remove'} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={15} /></Button> : <span />}
            </div>
          ))}
          {canManage && <div><Button tone="secondary" disabled={!routing.projects.length} onClick={() => setRows([...rows, { signal: 'form', value: '', project_id: '' }])}><Plus size={15} />{isAr ? 'إضافة إشارة' : 'Add a signal'}</Button></div>}
          {incomplete && <p className="text-base font-bold text-(--standard-earth)">{isAr ? 'أكمل المعرّف والمشروع لكل إشارة قبل الحفظ.' : 'Fill in the ID and project of every signal before saving.'}</p>}
        </div>
        <div className="grid sm:grid-cols-2 gap-3 border-t border-sand/50 pt-4">
          <WsSelect label={isAr ? 'عميل بلا مشروع معروف' : 'A client with no known project'} value={unknown} disabled={!canManage} onChange={(e) => setUnknown(e.target.value as typeof unknown)}>
              <option value="any_available">{isAr ? 'يذهب لأي شخص متاح' : 'Goes to anyone available'}</option>
              <option value="manager_queue">{isAr ? 'يبقى بلا تعيين لمراجعة المدير' : 'Stays unassigned for the manager to review'}</option>
            </WsSelect>
          <label className="flex items-start gap-2 text-base self-end pb-2">
            <input type="checkbox" className="mt-0.5" checked={cancelled} disabled={!canManage} onChange={(e) => setCancelled(e.target.checked)} />
            <span>{isAr ? 'المهام الملغاة تُحتسب من الطاقة اليومية' : 'Cancelled tasks count towards the day’s capacity'}</span>
          </label>
          <label className="flex items-start gap-2 text-base sm:col-span-2">
            <input type="checkbox" className="mt-0.5" checked={creatorKeeps} disabled={!canManage} onChange={(e) => setCreatorKeeps(e.target.checked)} />
            <span><b className="text-charcoal">{isAr ? 'العميل الذي يضيفه الموظف يبقى له' : 'A client an employee adds stays theirs'}</b>
              <span className="block text-sm text-brand-earth">{isAr
                ? 'عند التشغيل يصبح من يضيف العميل بيده مسؤولاً عنه. عند الإيقاف يُوزَّع العميل كالعملاء القادمين من الإعلانات. لا يغيّر العملاء الحاليين.'
                : 'When on, whoever adds a client by hand becomes its owner. When off, the client is routed like clients from ads. Existing clients do not change.'}</span></span>
          </label>
        </div>
      </div>}
    </Panel>
  );
}
