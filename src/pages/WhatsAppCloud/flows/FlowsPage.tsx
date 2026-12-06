// Sales → Flows: automated conversations on official WhatsApp lines, like ManyChat's. A flow is
// drawn on a map, checked, and switched on; each customer then walks it one reply at a
// time (docs/whatsapp/official-platform.md, step 6).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pause, Play, Plus, Save, Trash2, Workflow, X, Zap } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import {
  deleteFlow, loadFlowStats, loadFlows, loadOfficialLines, loadTags, loadTemplates, publishFlow, saveFlow, setFlowStatus,
  type CloudFlow, type CloudTag, type CloudTemplate, type FlowStats, type OfficialLine,
} from '@/lib/whatsappCloud/data';
import { addNode, emptyGraph, removeNode, replaceNode, type Slot } from '@/lib/whatsappFlows/edit';
import { checkFlow, checkTriggers, type FlowProblem } from '@/lib/whatsappFlows/validate';
import type { FlowNode, FlowNodeType, NodeId } from '@/lib/whatsappFlows/types';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { TextField } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { MultiSelectField } from '@/components/ui/standard/SelectField';
import { EmptyState, FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { backIcon } from '@/components/ui/standard/icons';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import FlowCanvas from './FlowCanvas';
import NodeEditor from './NodeEditor';
import TriggersEditor from './TriggersEditor';
import { ADD_KINDS, NodeIcon } from './flowIcons';
import { nodeHint, nodeLabel, nodeSummary, problemLabel, triggerSummary } from './labels';
import { count } from '../format';
import './flows.css';

const STATUS: Record<CloudFlow['status'], { en: string; ar: string; tone: StatusTone }> = {
  draft: { en: 'Draft', ar: 'مسودة', tone: 'quiet' },
  active: { en: 'On', ar: 'يعمل', tone: 'success' },
  paused: { en: 'Paused', ar: 'متوقف', tone: 'sand' },
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export default function FlowsPage() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const canManage = useHas('sales', 'automations.manage');
  const [flows, setFlows] = useState<CloudFlow[]>([]);
  const [stats, setStats] = useState<Record<string, FlowStats>>({});
  const [open, setOpen] = useState<CloudFlow | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failures, setFailures] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const nextFlows = await loadFlows();
    const nextStats = await loadFlowStats();
    setFlows(nextFlows); setStats(nextStats); setLoaded(true); setFailures(0); setError(null);
  }, []);
  const reload = useCallback(() => load().catch((err: unknown) => { setFailures((n) => n + 1); setError(message(err)); }), [load]);
  // FailedState's retry must reject when loading fails again, so its banner says so.
  const retry = useCallback(() => load().catch((err: unknown) => { setFailures((n) => n + 1); throw err; }), [load]);
  useEffect(() => { void reload(); }, [reload]);

  if (open) return <FlowBuilder initial={open} ar={ar} canManage={canManage} onClose={() => { setOpen(null); void reload(); }} />;

  const create = async () => {
    setError(null); setCreating(true);
    try {
      setOpen(await saveFlow({ name_ar: 'مسار جديد', name_en: 'New flow', graph: emptyGraph(), triggers: [], sessions: [], position: flows.length }));
    } catch (err) {
      setError(message(err));
    } finally {
      setCreating(false);
    }
  };
  const newFlow = { label: t('New flow', 'مسار جديد'), icon: <Plus />, onClick: () => void create() };

  return (
    <section className="flows-section max-w-6xl" dir={ar ? 'rtl' : 'ltr'} aria-label={t('WhatsApp flows', 'المسارات الآلية في واتساب')}>
      <div className="flows-card">
        <div className="flows-head">
          <div className="min-w-0">
            <h2>{t('Flows', 'المسارات الآلية')}</h2>
            <p>{t('Automatic replies on official lines: a welcome, a menu, questions, tags and a hand-over to a person. A person\'s message in a conversation stops its flow.',
              'ردود آلية على الخطوط الرسمية: ترحيب وقائمة وأسئلة ووسوم وتحويل لموظف. رسالة الموظف في المحادثة توقف مسارها.')}</p>
          </div>
          {canManage && loaded && flows.length > 0 && <Button icon={<Plus />} busy={creating} onClick={newFlow.onClick}>{newFlow.label}</Button>}
        </div>
        {!cloudCapability().flowsEnabled && (
          <p role="status" className="flows-notice">{t('Flows are switched off for your company: they can be built and checked, and run once switched on.', 'المسارات متوقفة لشركتك: يمكن بناؤها وفحصها، وتعمل بعد التفعيل.')}</p>
        )}
        {loaded && error && <p role="alert" className="flows-notice" data-tone="error">{error}</p>}
        {!loaded && failures === 0 && <LoadingShapes variant="cards" rows={2} label={t('Loading flows', 'جارٍ تحميل المسارات')} />}
        {!loaded && failures > 0 && <FailedState attempt={failures} onRetry={retry}message={t('The flows could not be loaded. Nothing changed. Try again.', 'تعذّر تحميل المسارات. لم يتغيّر شيء. أعد المحاولة.')} />}
        {loaded && flows.length === 0 && (
          <EmptyState icon={(props) => <Workflow {...props} />} message={t('Your flows will appear here. Start with a welcome for new customers.', 'ستظهر مساراتك هنا. ابدأ بترحيب للعملاء الجدد.')}
            action={canManage ? newFlow : undefined} />
        )}
        {loaded && flows.length > 0 && (
          <ul className="flows-list">
            {flows.map((flow) => {
              const s = stats[flow.id];
              const status = STATUS[flow.status];
              const name = ar ? flow.name_ar || flow.name_en : flow.name_en || flow.name_ar;
              return (
                <li key={flow.id} className="flows-item">
                  <div className="flows-item__top">
                    <span className="flows-item__icon"><Workflow size={20} aria-hidden="true" /></span>
                    <div className="flows-item__name">
                      <h3 dir="auto">{name}</h3>
                      <p className="flows-item__triggers">
                        <Zap size={14} aria-hidden="true" className="inline-block align-middle" />{' '}
                        {flow.triggers.map((tr) => triggerSummary(tr, ar)).join(ar ? ' · ' : ' · ') || t('Nothing starts it yet', 'لا شيء يبدأه بعد')}
                      </p>
                    </div>
                    <StatusChip tone={status.tone}>{ar ? status.ar : status.en}</StatusChip>
                  </div>
                  {s ? (
                    <dl className="flows-counters" aria-label={t('The last 30 days', 'آخر 30 يوماً')}>
                      <div className="flows-counter"><dt>{t('Started', 'بدأ')}</dt><dd><bdi>{count(s.started, false)}</bdi></dd></div>
                      <div className="flows-counter"><dt>{t('In it now', 'فيه الآن')}</dt><dd><bdi>{count(s.live, false)}</bdi></dd></div>
                      <div className="flows-counter"><dt>{t('Finished', 'اكتمل')}</dt><dd><bdi>{count(s.done, false)}</bdi></dd></div>
                      <div className="flows-counter"><dt>{t('To a person', 'لموظف')}</dt><dd><bdi>{count(s.handed_off, false)}</bdi></dd></div>
                    </dl>
                  ) : <p className="flows-item__quiet">{t('No conversations in the last 30 days.', 'لا محادثات في آخر 30 يوماً.')}</p>}
                  <div className="flows-item__foot">
                    <span className="flows-item__quiet">
                      {s && s.failed > 0
                        ? <StatusChip tone="danger">{t(`${count(s.failed, false)} stopped on an error (30 days)`, `${count(s.failed, false)} تعثر (30 يوماً)`)}</StatusChip>
                        : s ? t('Numbers for the last 30 days', 'الأرقام لآخر 30 يوماً') : null}
                    </span>
                    <Button tone="secondary" onClick={() => setOpen(flow)} aria-label={`${canManage ? t('Edit', 'تعديل') : t('View', 'عرض')}: ${name}`}>
                      {canManage ? t('Edit', 'تعديل') : t('View', 'عرض')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

export function FlowBuilder({ initial, ar, canManage, onClose }: { initial: CloudFlow; ar: boolean; canManage: boolean; onClose: () => void }) {
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const [flow, setFlow] = useState<CloudFlow>({ ...initial, graph: initial.graph ?? emptyGraph(), triggers: initial.triggers ?? [] });
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<NodeId | null>(null);
  const [tags, setTags] = useState<CloudTag[]>([]);
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    void loadTags().then(setTags).catch((err: unknown) => console.error('[flows] tags:', err));
    void loadTemplates().then(setTemplates).catch((err: unknown) => console.error('[flows] templates:', err));
    void loadOfficialLines().then(setLines).catch((err: unknown) => console.error('[flows] lines:', err));
  }, []);

  const check = useMemo(() => checkFlow(flow.graph), [flow.graph]);
  const triggerProblems = useMemo(() => checkTriggers(flow.triggers), [flow.triggers]);
  const errors: FlowProblem[] = [...check.errors, ...triggerProblems];
  const problemNodes = useMemo(() => new Set(check.errors.map((p) => p.node).filter((n): n is string => !!n)), [check.errors]);
  const node = flow.graph.nodes.find((n) => n.id === selected) ?? null;
  const Back = backIcon(ar ? 'rtl' : 'ltr');
  const name = ar ? flow.name_ar || flow.name_en : flow.name_en || flow.name_ar;
  const status = STATUS[flow.status];

  const edit = (next: Partial<CloudFlow>) => { setFlow((f) => ({ ...f, ...next })); setDirty(true); setNotice(null); setSaved(false); };
  const editNode = (n: FlowNode) => edit({ graph: replaceNode(flow.graph, n) });
  const addAfter = (slot: Slot | null, type: FlowNodeType) => {
    const added = addNode(flow.graph, type, slot && selected ? { id: selected, slot } : undefined);
    edit({ graph: added.graph });
    setSelected(added.id);
  };
  const select = useCallback((id: NodeId | null) => setSelected(id), []);

  const save = async (): Promise<CloudFlow | null> => {
    setBusy(true); setNotice(null);
    try {
      const result = await saveFlow(flow);
      setFlow(result); setDirty(false); setSaved(true);
      return result;
    } catch (err) {
      setNotice({ ok: false, text: message(err) });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const switchOn = async () => {
    const current = dirty ? await save() : flow;
    if (!current) return;
    setBusy(true); setSaved(false);
    try {
      setFlow(await publishFlow(current.id, current.version));
      setNotice({ ok: true, text: t('The flow is on. New messages that match what starts it begin it.', 'المسار يعمل. الرسائل الجديدة المطابقة لما يبدأه تبدأه.') });
    } catch (err) {
      setNotice({ ok: false, text: message(err) });
    } finally {
      setBusy(false);
    }
  };
  const pause = async () => {
    setBusy(true); setSaved(false);
    try { setFlow({ ...flow, ...(await setFlowStatus(flow.id, 'paused')) }); setNotice({ ok: true, text: t('Paused. Conversations in it were stopped.', 'أُوقف، وتوقفت المحادثات الجارية فيه.') }); }
    catch (err) { setNotice({ ok: false, text: message(err) }); }
    finally { setBusy(false); }
  };
  const leave = () => { if (dirty && canManage) setLeaving(true); else onClose(); };

  return (
    <section className="flow-builder max-w-7xl" dir={ar ? 'rtl' : 'ltr'} aria-label={t('Flow builder', 'منشئ المسار')}>
      <div className="flows-card flow-bar">
        <div className="flow-bar__row">
          <Button tone="quiet" icon={<Back />} onClick={leave}>{t('Flows', 'المسارات')}</Button>
          <StatusChip tone={status.tone}>{ar ? status.ar : status.en}</StatusChip>
          {dirty && canManage && <span className="flows-item__quiet">{t('Changes not saved yet', 'تغييرات لم تُحفظ بعد')}</span>}
        </div>
        <div className="flow-bar__row">
          <div className="flow-bar__names">
            <TextField label={t('Name in Arabic', 'الاسم بالعربية')} value={flow.name_ar} dir="rtl" readOnly={!canManage} maxLength={120} onChange={(value) => edit({ name_ar: value })} />
            <TextField label={t('Name in English', 'الاسم بالإنجليزية')} value={flow.name_en} dir="ltr" readOnly={!canManage} maxLength={120} onChange={(value) => edit({ name_en: value })} />
          </div>
          {canManage && (
            <div className="flow-bar__actions">
              <Button tone="secondary" icon={<Save />} busy={busy && !saved} disabled={busy || !dirty} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}
                onClick={() => void save()}>{t('Save', 'حفظ')}</Button>
              <Button icon={<Play />} disabled={busy || errors.length > 0} disabledReason={errors.length > 0 ? t('Fix the steps marked "Needs a fix" first.', 'أصلح الخطوات المعلّمة «يحتاج إصلاحاً» أولاً.') : undefined}
                onClick={() => void switchOn()}>{flow.status === 'active' ? t('Save and update', 'حفظ وتحديث') : t('Switch on', 'تشغيل')}</Button>
              {flow.status === 'active' && <Button tone="secondary" icon={<Pause />} disabled={busy} onClick={() => void pause()}>{t('Pause', 'إيقاف')}</Button>}
              {flow.status !== 'active' && <IconButton label={t(`Delete the flow ${name}`, `حذف المسار ${name}`)} icon={<Trash2 />} disabled={busy} onClick={() => setRemoving(true)} />}
            </div>
          )}
        </div>
      </div>
      {notice && <p role={notice.ok ? 'status' : 'alert'} className="flows-notice" data-tone={notice.ok ? 'success' : 'error'}>{notice.text}</p>}

      <div className="flow-layout">
        <div className="flow-main">
          <FlowCanvas graph={flow.graph} triggers={flow.triggers} ar={ar} selected={selected} problems={problemNodes} triggerProblem={triggerProblems.length > 0}
            onSelect={select}
            onMove={(id, position) => edit({ graph: { ...flow.graph, positions: { ...(flow.graph.positions ?? {}), [id]: position } } })} />
          {canManage && (
            <div className="flow-tools">
              <Button tone="secondary" icon={<Plus />} onClick={() => setAdding(true)}>{t('Add a step', 'إضافة خطوة')}</Button>
              <p>{flow.graph.nodes.length === 0
                ? t('Add the first step: usually a welcome message or a menu.', 'أضف الخطوة الأولى: غالباً رسالة ترحيب أو قائمة.')
                : t('Tap a card on the map to edit it. Drag cards to arrange them.', 'اضغط بطاقة في الخريطة لتعديلها، واسحب البطاقات لترتيبها.')}</p>
            </div>
          )}
          {errors.length > 0 && (
            <div className="flow-problems" role="region" aria-label={t('What to fix', 'ما يحتاج إصلاحاً')}>
              <h3>{t('Fix these before switching on', 'أصلح ما يلي قبل التشغيل')}</h3>
              <ul>
                {errors.map((p, i) => (
                  <li key={i}>
                    {p.node
                      ? <button type="button" onClick={() => setSelected(p.node)}>{problemLabel(p.code, ar)}</button>
                      : <button type="button" onClick={() => setSelected(null)}>{problemLabel(p.code, ar)}</button>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {check.warnings.length > 0 && (
            <div className="flow-warnings" role="region" aria-label={t('Worth a look', 'تستحق المراجعة')}>
              <h3>{t('Worth a look', 'تستحق المراجعة')}</h3>
              <ul>
                {check.warnings.map((p, i) => (
                  <li key={i}><button type="button" onClick={() => setSelected(p.node)}>{problemLabel(p.code, ar)}{p.detail ? ` (${p.detail})` : ''}</button></li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <aside className="flow-side" aria-label={t('Edit', 'التعديل')}>
          {node ? (
            <div className="flows-card flow-side__section">
              <Button tone="quiet" icon={<X />} onClick={() => setSelected(null)}>{t('Close the step', 'إغلاق الخطوة')}</Button>
              <NodeEditor node={node} graph={flow.graph} tags={tags} templates={templates} ar={ar} isStart={flow.graph.start === node.id} readOnly={!canManage}
                onChange={editNode}
                onAddAfter={(slot, type) => addAfter(slot, type)}
                onRemove={() => { edit({ graph: removeNode(flow.graph, node.id) }); setSelected(null); }}
                onMakeStart={() => edit({ graph: { ...flow.graph, start: node.id } })} />
            </div>
          ) : (
            <>
              <div className="flows-card flow-side__section">
                <h3><Zap size={20} aria-hidden="true" />{t('What starts it', 'ما يبدأ المسار')}</h3>
                <TriggersEditor triggers={flow.triggers} ar={ar} readOnly={!canManage} onChange={(triggers) => edit({ triggers })} />
              </div>
              <div className="flows-card flow-side__section">
                <h3>{t('Runs on', 'يعمل على')}</h3>
                <p className="flow-side__hint">{t('None chosen means every official line.', 'دون اختيار يعمل على كل الخطوط الرسمية.')}</p>
                <MultiSelectField label={t('Official lines', 'الخطوط الرسمية')} value={flow.sessions} disabled={!canManage}
                  options={lines.map((line) => ({ value: line.session_name, label: line.verified_name ?? line.session_name }))}
                  onChange={(sessions) => edit({ sessions })} />
              </div>
              {flow.graph.nodes.length > 0 && (
                <div className="flows-card flow-side__section">
                  <h3>{t('Steps', 'الخطوات')}</h3>
                  <ul className="flow-steps">
                    {flow.graph.nodes.map((step) => (
                      <li key={step.id}>
                        <button type="button" onClick={() => setSelected(step.id)}>
                          <NodeIcon type={step.type} />
                          <span className="flow-steps__kind">{nodeLabel(step.type, ar)}</span>
                          <span className="flow-steps__text" dir="auto">{nodeSummary(step, ar)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </aside>
      </div>

      <Overlay open={adding} onClose={() => setAdding(false)} title={t('Add a step', 'إضافة خطوة')}>
        <ul className="flow-tiles">
          {ADD_KINDS.map((type) => (
            <li key={type}>
              <button type="button" className="flow-tile" onClick={() => { addAfter(null, type); setAdding(false); }}>
                <span className="flow-tile__icon"><NodeIcon type={type} /></span>
                <span className="flow-tile__name">{nodeLabel(type, ar)}</span>
                <span className="flow-tile__hint">{nodeHint(type, ar)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Overlay>
      <ConfirmAction
        open={leaving}
        onClose={() => setLeaving(false)}
        title={t('Leave without saving?', 'الخروج دون حفظ؟')}
        consequence={t('The changes made since the last save are lost. The saved flow stays as it was.', 'تضيع التغييرات منذ آخر حفظ، ويبقى المسار المحفوظ كما كان.')}
        actionLabel={t('Leave without saving', 'الخروج دون حفظ')}
        onConfirm={() => { setLeaving(false); onClose(); }}
      />
      <ConfirmAction
        open={removing}
        onClose={() => setRemoving(false)}
        title={t(`Delete the flow ${name}?`, `حذف المسار ${name}؟`)}
        consequence={t('Its steps and what starts it are deleted. This cannot be undone.', 'تُحذف خطواته وما يبدأه، ولا يمكن التراجع.')}
        actionLabel={t('Delete flow', 'حذف المسار')}
        onConfirm={async () => {
          try { await deleteFlow(flow.id); } catch (err) { throw err instanceof UserFacingError ? err : new UserFacingError(message(err)); }
          setRemoving(false);
          onClose();
        }}
      />
    </section>
  );
}
