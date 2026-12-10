// Sales → Flows: automated conversations on official WhatsApp lines, like ManyChat's. A flow is
// drawn on a canvas, checked, and switched on; each customer then walks it one reply at a
// time (docs/whatsapp/official-platform.md, step 6).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play, Plus, Save, Trash2, Workflow } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import {
  deleteFlow, loadFlowStats, loadFlows, loadOfficialLines, loadTags, loadTemplates, publishFlow, saveFlow, setFlowStatus,
  type CloudFlow, type CloudTag, type CloudTemplate, type FlowStats, type OfficialLine,
} from '@/lib/whatsappCloud/data';
import { addNode, emptyGraph, removeNode, replaceNode, type Slot } from '@/lib/whatsappFlows/edit';
import { checkFlow, checkTriggers, type FlowProblem } from '@/lib/whatsappFlows/validate';
import type { FlowNode, FlowNodeType } from '@/lib/whatsappFlows/types';
import { Button, Empty, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import FlowCanvas from './FlowCanvas';
import NodeEditor from './NodeEditor';
import TriggersEditor from './TriggersEditor';
import { nodeLabel, problemLabel, triggerLabel } from './labels';
import { count } from '../format';

const STATUS: Record<CloudFlow['status'], [string, string, string]> = {
  draft: ['Draft', 'مسودة', 'bg-stone-100 text-charcoal/70'],
  active: ['On', 'يعمل', 'bg-green-100 text-green-800'],
  paused: ['Paused', 'متوقف', 'bg-amber-100 text-amber-900'],
};

export default function FlowsPage() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const canManage = useHas('sales', 'automations.manage');
  const [flows, setFlows] = useState<CloudFlow[]>([]);
  const [stats, setStats] = useState<Record<string, FlowStats>>({});
  const [open, setOpen] = useState<CloudFlow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setFlows(await loadFlows());
      setStats(await loadFlowStats());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  if (open) return <FlowBuilder initial={open} ar={ar} canManage={canManage} onClose={() => { setOpen(null); void reload(); }} />;

  const create = async () => {
    setError(null);
    try {
      setOpen(await saveFlow({ name_ar: 'مسار جديد', name_en: 'New flow', graph: emptyGraph(), triggers: [], sessions: [], position: flows.length }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="max-w-6xl" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp flows">
      <Panel
        title={t('Flows', 'المسارات الآلية')} hintInHelp
        hint={t('Automatic replies on official lines: a welcome, a menu, questions, tags and a hand-over to a person. A person\'s message in a conversation stops its flow.',
          'ردود آلية على الخطوط الرسمية: ترحيب وقائمة وأسئلة ووسوم وتحويل لموظف. رسالة الموظف في المحادثة توقف مسارها.')}
        actions={canManage ? <Button onClick={() => void create()}><Plus size={15} />{t('New flow', 'مسار جديد')}</Button> : undefined}
      >
        {!cloudCapability().flowsEnabled && (
          <p role="status" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t('Flows are switched off in this deployment: they can be built and checked, and run once switched on.', 'المسارات متوقفة في هذا النشر: يمكن بناؤها وفحصها، وتعمل بعد التفعيل.')}</p>
        )}
        {error && <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {flows.length === 0 ? <Empty>{t('No flows yet.', 'لا توجد مسارات بعد.')}</Empty> : (
          <ul className="divide-y divide-sand/60">
            {flows.map((flow) => {
              const s = stats[flow.id];
              const [en, arLabel, style] = STATUS[flow.status];
              return (
                <li key={flow.id} className="flex flex-wrap items-center gap-3 py-3">
                  <Workflow size={18} className="text-charcoal/50" />
                  <div className="min-w-0">
                    <button type="button" className="font-semibold standard-link" onClick={() => setOpen(flow)}>{ar ? flow.name_ar || flow.name_en : flow.name_en || flow.name_ar}</button>
                    <p className="text-xs text-charcoal/60">{flow.triggers.map((tr) => triggerLabel(tr.type, ar)).join(' · ') || t('No trigger', 'بلا محفّز')}</p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${style}`}>{ar ? arLabel : en}</span>
                  {s && (
                    <span className="text-xs text-charcoal/70">
                      {t(`${count(s.started, false)} started · ${count(s.live, false)} now · ${count(s.done, false)} finished · ${count(s.handed_off, false)} to a person · ${count(s.failed, false)} failed (30 days)`,
                        `${count(s.started, true)} بدأ · ${count(s.live, true)} الآن · ${count(s.done, true)} اكتمل · ${count(s.handed_off, true)} لموظف · ${count(s.failed, true)} تعثر (30 يوماً)`)}
                    </span>
                  )}
                  <span className="ms-auto"><Button tone="secondary" onClick={() => setOpen(flow)}>{canManage ? t('Edit', 'تعديل') : t('View', 'عرض')}</Button></span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </section>
  );
}

export function FlowBuilder({ initial, ar, canManage, onClose }: { initial: CloudFlow; ar: boolean; canManage: boolean; onClose: () => void }) {
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const [flow, setFlow] = useState<CloudFlow>({ ...initial, graph: initial.graph ?? emptyGraph(), triggers: initial.triggers ?? [] });
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [tags, setTags] = useState<CloudTag[]>([]);
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void loadTags().then(setTags).catch((err: unknown) => console.error('[flows] tags:', err));
    void loadTemplates().then(setTemplates).catch((err: unknown) => console.error('[flows] templates:', err));
    void loadOfficialLines().then(setLines).catch((err: unknown) => console.error('[flows] lines:', err));
  }, []);

  const check = useMemo(() => checkFlow(flow.graph), [flow.graph]);
  const triggerProblems = useMemo(() => checkTriggers(flow.triggers), [flow.triggers]);
  const errors = [...check.errors, ...triggerProblems];
  const problemNodes = useMemo(() => new Set(check.errors.map((p) => p.node).filter((n): n is string => !!n)), [check.errors]);
  const node = flow.graph.nodes.find((n) => n.id === selected) ?? null;

  const edit = (next: Partial<CloudFlow>) => { setFlow((f) => ({ ...f, ...next })); setDirty(true); setMessage(null); };
  const editNode = (n: FlowNode) => edit({ graph: replaceNode(flow.graph, n) });
  const addAfter = (slot: Slot | null, type: FlowNodeType) => {
    const added = addNode(flow.graph, type, slot && selected ? { id: selected, slot } : undefined);
    edit({ graph: added.graph });
    setSelected(added.id);
  };

  const save = async (): Promise<CloudFlow | null> => {
    setBusy(true); setMessage(null);
    try {
      const saved = await saveFlow(flow);
      setFlow(saved); setDirty(false);
      setMessage({ ok: true, text: t('Saved.', 'حُفظ.') });
      return saved;
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const switchOn = async () => {
    const saved = dirty ? await save() : flow;
    if (!saved) return;
    setBusy(true);
    try {
      setFlow(await publishFlow(saved.id, saved.version));
      setMessage({ ok: true, text: t('The flow is on. New messages that match its triggers start it.', 'المسار يعمل. الرسائل الجديدة المطابقة لمحفزاته تبدأه.') });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };
  const pause = async () => {
    setBusy(true);
    try { setFlow({ ...flow, ...(await setFlowStatus(flow.id, 'paused')) }); setMessage({ ok: true, text: t('Paused. Conversations in it were stopped.', 'أُوقف، وتوقفت المحادثات الجارية فيه.') }); }
    catch (err) { setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) }); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(t('Delete this flow?', 'حذف هذا المسار؟'))) return;
    try { await deleteFlow(flow.id); onClose(); } catch (err) { setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) }); }
  };
  const Back = ar ? ArrowRight : ArrowLeft;
  const shownProblems: FlowProblem[] = errors;

  return (
    <section className="max-w-7xl space-y-4" dir={ar ? 'rtl' : 'ltr'} aria-label="Flow builder">
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="secondary" onClick={() => { if (!dirty || window.confirm(t('Leave without saving?', 'الخروج دون حفظ؟'))) onClose(); }}><Back size={15} />{t('Flows', 'المسارات')}</Button>
        <input className={`${inputClass} max-w-56`} aria-label={t('Arabic name', 'الاسم بالعربية')} value={flow.name_ar} disabled={!canManage} onChange={(e) => edit({ name_ar: e.target.value })} />
        <input className={`${inputClass} max-w-56`} aria-label={t('English name', 'الاسم بالإنجليزية')} value={flow.name_en} disabled={!canManage} onChange={(e) => edit({ name_en: e.target.value })} />
        <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS[flow.status][2]}`}>{ar ? STATUS[flow.status][1] : STATUS[flow.status][0]}</span>
        {canManage && (
          <span className="ms-auto flex flex-wrap gap-2">
            <Button tone="secondary" disabled={busy || !dirty} onClick={() => void save()}><Save size={15} />{t('Save', 'حفظ')}</Button>
            <Button disabled={busy || errors.length > 0} onClick={() => void switchOn()}><Play size={15} />{flow.status === 'active' ? t('Save and update', 'حفظ وتحديث') : t('Switch on', 'تشغيل')}</Button>
            {flow.status === 'active' && <Button tone="secondary" disabled={busy} onClick={() => void pause()}><Pause size={15} />{t('Pause', 'إيقاف')}</Button>}
            {flow.status !== 'active' && <Button tone="danger" label={t('Delete', 'حذف')} onClick={() => void remove()}><Trash2 size={15} /></Button>}
          </span>
        )}
      </div>
      {message && <p role={message.ok ? 'status' : 'alert'} className={`rounded-xl p-3 text-sm ${message.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{message.text}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-3">
          <FlowCanvas graph={flow.graph} ar={ar} selected={selected} problems={problemNodes} onSelect={setSelected}
            onMove={(id, position) => edit({ graph: { ...flow.graph, positions: { ...(flow.graph.positions ?? {}), [id]: position } } })} />
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {flow.graph.nodes.length === 0 && <p className="w-full text-sm text-charcoal/60">{t('Add the first step: usually a welcome message or a menu.', 'أضف الخطوة الأولى: غالباً رسالة ترحيب أو قائمة.')}</p>}
              {(['text', 'buttons', 'list', 'question', 'condition', 'tag', 'wait', 'template', 'handoff'] as FlowNodeType[]).map((type) => (
                <Button key={type} tone="secondary" onClick={() => addAfter(null, type)}><Plus size={13} />{nodeLabel(type, ar)}</Button>
              ))}
            </div>
          )}
          {shownProblems.length > 0 && (
            <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
              <p className="mb-1 font-semibold">{t('Fix these before switching on:', 'أصلح ما يلي قبل التشغيل:')}</p>
              <ul className="list-inside list-disc space-y-0.5">
                {shownProblems.map((p, i) => (
                  <li key={i}>
                    {p.node ? <button type="button" className="standard-link" onClick={() => setSelected(p.node)}>{problemLabel(p.code, ar)}</button> : problemLabel(p.code, ar)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {check.warnings.length > 0 && (
            <ul className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
              {check.warnings.map((p, i) => <li key={i}><button type="button" className="standard-link" onClick={() => setSelected(p.node)}>{problemLabel(p.code, ar)}{p.detail ? ` (${p.detail})` : ''}</button></li>)}
            </ul>
          )}
        </div>
        <aside className="space-y-4">
          {node ? (
            <Panel title={t('Step', 'الخطوة')}>
              <fieldset disabled={!canManage}>
                <NodeEditor node={node} graph={flow.graph} tags={tags} templates={templates} ar={ar} isStart={flow.graph.start === node.id}
                  onChange={editNode}
                  onAddAfter={(slot, type) => addAfter(slot, type)}
                  onRemove={() => { edit({ graph: removeNode(flow.graph, node.id) }); setSelected(null); }}
                  onMakeStart={() => edit({ graph: { ...flow.graph, start: node.id } })} />
              </fieldset>
            </Panel>
          ) : (
            <>
              <Panel title={t('What starts it', 'ما يبدأ المسار')}>
                <fieldset disabled={!canManage}><TriggersEditor triggers={flow.triggers} ar={ar} onChange={(triggers) => edit({ triggers })} /></fieldset>
              </Panel>
              <Panel title={t('Lines', 'الخطوط')}>
                <Field label={t('Runs on (none chosen means every official line)', 'يعمل على (بدون اختيار = كل الخطوط الرسمية)')}>
                  <select multiple disabled={!canManage} className={`${inputClass} min-h-20`} value={flow.sessions} onChange={(e) => edit({ sessions: [...e.target.selectedOptions].map((o) => o.value) })}>
                    {lines.map((line) => <option key={line.session_name} value={line.session_name}>{line.verified_name ?? line.session_name}</option>)}
                  </select>
                </Field>
              </Panel>
              <p className="text-xs text-charcoal/60">{t('Click a step on the map to edit it.', 'اضغط على خطوة في الخريطة لتعديلها.')}</p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
