// Sales → Flows: automated conversations on official WhatsApp lines, like ManyChat's. A flow is
// drawn on a canvas, checked, and switched on; each customer then walks it one reply at a
// time (docs/whatsapp/official-platform.md, step 6).
//
// The list (owner rules 16 and P13, 12 Dec 2026): each flow is one compact card, two to a row on a computer:
// its name and status, what starts it in plain words, where it runs and how many steps, the last 30 days' runs,
// a switch to turn it on or off, and one Edit button with the rest in one actions menu. Drafts made with
// «New flow» and never filled in are grouped on one compact card under the flows, so they never pass for flows.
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
import { Button, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { Switch } from '@/components/ui/standard/Field';
import { Button as StandardButton } from '@/components/ui/standard/Button';
import { Num } from '@/components/ui/standard/Num';
import { formatFull } from '@/components/ui/standard/dates';
import FlowCanvas from './FlowCanvas';
import NodeEditor from './NodeEditor';
import TriggersEditor from './TriggersEditor';
import { nodeLabel, problemLabel, triggerSentence } from './labels';
import { count } from '../format';

const STATUS: Record<CloudFlow['status'], [string, string, StatusTone]> = {
  draft: ['Draft', 'مسودة', 'quiet'],
  active: ['On', 'يعمل', 'success'],
  paused: ['Paused', 'متوقف', 'sand'],
};

const BORDER = 'rgba(107,66,38,0.24)';

/** A draft made with «New flow» and never filled in: no steps, nothing that starts it, never switched on. */
export function isEmptyDraft(flow: CloudFlow): boolean {
  return flow.status === 'draft' && (flow.graph?.nodes?.length ?? 0) === 0 && (flow.triggers?.length ?? 0) === 0;
}

/** Why a flow cannot be switched on yet, counted from the same checks the builder runs; 0 means it can. */
export function flowProblemCount(flow: CloudFlow): number {
  const graph = flow.graph ?? emptyGraph();
  return checkFlow(graph).errors.length + checkTriggers(flow.triggers ?? []).length;
}

const flowName = (flow: CloudFlow, ar: boolean) => (ar ? flow.name_ar || flow.name_en : flow.name_en || flow.name_ar);

export default function FlowsPage() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const canManage = useHas('sales', 'automations.manage');
  const [flows, setFlows] = useState<CloudFlow[]>([]);
  const [stats, setStats] = useState<Record<string, FlowStats>>({});
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [open, setOpen] = useState<CloudFlow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CloudFlow | null>(null);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    try {
      setFlows(await loadFlows());
      setStats(await loadFlowStats());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { void loadOfficialLines().then(setLines).catch((err: unknown) => console.error('[flows] lines:', err)); }, []);

  const filled = useMemo(() => flows.filter((f) => !isEmptyDraft(f)), [flows]);
  const empty = useMemo(() => flows.filter(isEmptyDraft), [flows]);

  if (open) return <FlowBuilder initial={open} ar={ar} canManage={canManage} onClose={() => { setOpen(null); void reload(); }} />;

  const create = async () => {
    setError(null);
    try {
      setOpen(await saveFlow({ name_ar: 'مسار جديد', name_en: 'New flow', graph: emptyGraph(), triggers: [], sessions: [], position: flows.length }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /** On: publish the saved version (the server checks it again); off: pause, which stops the conversations in it. */
  const toggle = async (flow: CloudFlow, on: boolean) => {
    setBusy(flow.id); setError(null);
    try {
      const next = on ? await publishFlow(flow.id, flow.version) : await setFlowStatus(flow.id, 'paused');
      setFlows((all) => all.map((f) => (f.id === flow.id ? { ...f, ...next } : f)));
      setStats(await loadFlowStats());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (flow: CloudFlow) => {
    await deleteFlow(flow.id);
    setFlows((all) => all.filter((f) => f.id !== flow.id));
  };

  const lineName = (session: string) => {
    const line = lines.find((l) => l.session_name === session);
    return line?.verified_name ?? line?.session_name ?? session;
  };

  const menuItems = (flow: CloudFlow): ActionsMenuItem[] => [{
    key: 'delete',
    label: t('Delete the flow', 'حذف المسار'),
    onClick: () => setDeleting(flow),
    disabledReason: flow.status === 'active' ? t('Switch it off first.', 'أوقفه أولاً.') : undefined,
  }];

  return (
    <section className="max-w-6xl" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp flows">
      <Panel
        title={t('Flows', 'المسارات الآلية')} hintInHelp
        hint={t('Automatic replies on official lines: a welcome, a menu, questions, tags and a hand-over to a person. A person\'s message in a conversation stops its flow.',
          'ردود آلية على الخطوط الرسمية: ترحيب وقائمة وأسئلة ووسوم وتحويل لموظف. رسالة الموظف في المحادثة توقف مسارها.')}
        actions={canManage ? <Button onClick={() => void create()}><Plus size={15} aria-hidden="true" />{t('New flow', 'مسار جديد')}</Button> : undefined}
      >
        {!cloudCapability().flowsEnabled && (
          <p role="status" className="mb-3 rounded-xl bg-(--standard-sand) px-3 py-2 text-sm text-(--standard-shade)">{t('Flows are switched off in this deployment: they can be built and checked, and run once switched on.', 'المسارات متوقفة في هذا النشر: يمكن بناؤها وفحصها، وتعمل بعد التفعيل.')}</p>
        )}
        {error && <p role="alert" className="mb-3 rounded-xl bg-(--standard-danger-surface) px-3 py-2 text-sm text-(--standard-danger)">{error}</p>}

        {!loaded ? (
          <ul className="grid gap-3 lg:grid-cols-2" aria-busy="true" aria-label={t('Loading the flows', 'جارٍ تحميل المسارات')}>
            {[0, 1].map((i) => <li key={i} className="h-44 animate-pulse rounded-2xl bg-(--standard-sand) opacity-40" />)}
          </ul>
        ) : filled.length === 0 ? (
          <EmptyLine
            message={t('No flows yet: a flow answers customers on its own.', 'لا توجد مسارات بعد: المسار يرد على العملاء تلقائياً.')}
            action={canManage ? { label: t('New flow', 'مسار جديد'), onClick: () => void create() } : undefined}
          />
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2" aria-label={t('Flows', 'المسارات')}>
            {filled.map((flow) => (
              <FlowCard key={flow.id} flow={flow} stats={stats[flow.id]} ar={ar} canManage={canManage} busy={busy === flow.id}
                lineNames={flow.sessions.map(lineName)}
                onOpen={() => setOpen(flow)} onToggle={(on) => void toggle(flow, on)} menu={canManage ? menuItems(flow) : []} />
            ))}
          </ul>
        )}

        {empty.length > 0 && (
          <section className="mt-4 rounded-2xl border p-3" style={{ borderColor: BORDER }} aria-labelledby="flows-empty-drafts">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <h4 id="flows-empty-drafts" className="text-base font-bold text-(--standard-shade)">
                {t('Empty drafts', 'مسودات فارغة')} <Num className="text-(--standard-earth)">({count(empty.length, ar)})</Num>
              </h4>
              <p className="text-sm text-(--standard-earth)">{t('Made with "New flow" and never filled in. They do nothing until opened and switched on.', 'أُنشئت بزر «مسار جديد» ولم تُملأ. لا تعمل حتى تُفتح وتُشغَّل.')}</p>
            </div>
            <ul className="mt-2 divide-y" style={{ borderColor: BORDER }}>
              {empty.map((flow) => (
                <li key={flow.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                  <span className="min-w-0 truncate font-bold text-(--standard-shade)">{flowName(flow, ar)}</span>
                  <span className="text-sm text-(--standard-earth)">{t('Edited', 'عُدّل')} <Num>{formatFull(new Date(flow.updated_at), new Date(), ar ? 'ar' : 'en')}</Num></span>
                  <span className="ms-auto flex items-center gap-2">
                    <StandardButton tone="secondary" onClick={() => setOpen(flow)}>{canManage ? t('Fill it in', 'إكمالها') : t('View', 'عرض')}</StandardButton>
                    {canManage && <ActionsMenu compact ariaLabel={t(`More actions for ${flowName(flow, ar)}`, `إجراءات أخرى لـ ${flowName(flow, ar)}`)} items={menuItems(flow)} />}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Panel>

      <ConfirmAction
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={deleting ? t(`Delete «${flowName(deleting, ar)}»?`, `حذف «${flowName(deleting, ar)}»؟`) : ''}
        consequence={t('The flow and all its steps are removed for good. Conversations it already had stay in the chats.', 'يُحذف المسار وكل خطواته نهائياً. المحادثات التي مرّ بها تبقى في الدردشات.')}
        actionLabel={t('Delete the flow', 'حذف المسار')}
        onConfirm={async () => { if (deleting) { await remove(deleting); setDeleting(null); } }}
      />
    </section>
  );
}

function FlowCard({ flow, stats, ar, canManage, busy, lineNames, onOpen, onToggle, menu }: {
  flow: CloudFlow; stats: FlowStats | undefined; ar: boolean; canManage: boolean; busy: boolean; lineNames: string[];
  onOpen: () => void; onToggle: (on: boolean) => void; menu: ActionsMenuItem[];
}) {
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const [en, arLabel, tone] = STATUS[flow.status];
  const on = flow.status === 'active';
  const problems = useMemo(() => flowProblemCount(flow), [flow]);
  const steps = flow.graph?.nodes?.length ?? 0;
  const starts = (flow.triggers ?? []).map((tr) => triggerSentence(tr, ar)).filter(Boolean)
    .map((s, i) => (i > 0 && !ar ? s.charAt(0).toLowerCase() + s.slice(1) : s));
  const name = flowName(flow, ar);
  const now = new Date();

  const switchHint = on
    ? t('New messages that match start it.', 'الرسائل الجديدة المطابقة تبدأه.')
    : problems > 0
      ? t(`Can't switch on yet: ${problems} thing${problems === 1 ? '' : 's'} to fix in the flow.`, `لا يمكن تشغيله بعد: ${problems} ${problems === 1 ? 'ملاحظة' : 'ملاحظات'} لإصلاحها في المسار.`)
      : flow.status === 'paused'
        ? t('Paused: it starts no new conversations.', 'متوقف: لا يبدأ محادثات جديدة.')
        : t('Not switched on yet.', 'لم يُشغَّل بعد.');

  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-2xl border bg-white p-4" style={{ borderColor: BORDER }}>
      <div className="flex min-w-0 items-center gap-2">
        <Workflow size={20} className="shrink-0 text-(--standard-copper)" aria-hidden="true" />
        <h4 className="min-w-0 flex-1 truncate text-base font-bold text-(--standard-shade)" title={name}>{name}</h4>
        <StatusChip tone={tone}>{ar ? arLabel : en}</StatusChip>
      </div>

      <dl className="grid gap-1 text-sm text-(--standard-earth)">
        <div className="flex min-w-0 gap-1">
          <dt className="shrink-0 font-bold">{t('Starts when:', 'يبدأ عند:')}</dt>
          <dd className="min-w-0">{starts.length ? starts.join(t(' or ', ' أو ')) : t('Nothing chosen yet', 'لم يُختر شيء بعد')}</dd>
        </div>
        <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
          <span><span className="font-bold">{t('Runs on:', 'يعمل على:')}</span> {lineNames.length ? lineNames.join(t(', ', '، ')) : t('every official line', 'كل الخطوط الرسمية')}</span>
          <span><Num>{count(steps, ar)}</Num> {steps === 1 ? t('step', 'خطوة') : t('steps', 'خطوات')}</span>
          {flow.published_at && on && <span>{t('On since', 'يعمل منذ')} <Num>{formatFull(new Date(flow.published_at), now, ar ? 'ar' : 'en')}</Num></span>}
        </div>
        <div className="min-w-0">
          <span className="font-bold">{t('Last 30 days:', 'آخر 30 يوماً:')}</span>{' '}
          {stats && stats.started > 0 ? (
            <Num>{t(`${count(stats.started, false)} started · ${count(stats.live, false)} now · ${count(stats.done, false)} finished · ${count(stats.handed_off, false)} to a person · ${count(stats.failed, false)} failed`,
              `${count(stats.started, true)} بدأ · ${count(stats.live, true)} الآن · ${count(stats.done, true)} اكتمل · ${count(stats.handed_off, true)} لموظف · ${count(stats.failed, true)} تعثّر`)}</Num>
          ) : t('no runs', 'لم يعمل')}
        </div>
        {/* In the same 30 days, on its own row: marketing steps the flow did not send, by reason. A run counted before
            the reason was kept (migrations 20261224500000, 20261225300000) is said as such, not guessed (BW-P4). */}
        {stats && (stats.marketing_skipped ?? 0) > 0 && (() => {
          const total = stats.marketing_skipped!;
          const noConsent = Math.min(stats.consent_skipped ?? 0, total);
          const off = Math.min(stats.off_skipped ?? 0, total - noConsent);
          const stopped = Math.min(stats.stop_skipped ?? 0, total - noConsent - off);
          const other = total - noConsent - off - stopped;
          return (
            <div className="min-w-0" data-flow-marketing-skipped>
              <span className="font-bold">{t('Marketing not sent:', 'رسائل تسويقية لم تُرسل:')}</span>{' '}
              <Num>{[
                noConsent > 0 ? t(`no recorded consent ${count(noConsent, false)}`, `بلا موافقة مسجّلة ${count(noConsent, true)}`) : null,
                off > 0 ? t(`marketing off in WhatsApp ${count(off, false)}`, `التسويق موقوف في واتساب ${count(off, true)}`) : null,
                stopped > 0 ? t(`asked to stop ${count(stopped, false)}`, `طلبوا الإيقاف ${count(stopped, true)}`) : null,
                other > 0 ? t(`other reasons ${count(other, false)}`, `أسباب أخرى ${count(other, true)}`) : null,
              ].filter(Boolean).join(' · ')}</Num>
            </div>
          );
        })()}
      </dl>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-2" style={{ borderColor: 'rgba(107,66,38,0.10)' }}>
        <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
          <Switch
            label={t('Answers customers', 'يرد على العملاء')}
            description={busy ? t('Saving…', 'جارٍ الحفظ…') : switchHint}
            checked={on}
            disabled={!canManage || busy || (!on && problems > 0)}
            onChange={onToggle}
          />
        </div>
        <span className="ms-auto flex items-center gap-2">
          <StandardButton tone="secondary" onClick={onOpen}>{canManage ? t('Edit', 'تعديل') : t('View', 'عرض')}</StandardButton>
          {menu.length > 0 && <ActionsMenu compact ariaLabel={t(`More actions for ${name}`, `إجراءات أخرى لـ ${name}`)} items={menu} />}
        </span>
      </div>
    </li>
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
  const [asking, setAsking] = useState<'delete' | 'leave' | null>(null);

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
  const Back = ar ? ArrowRight : ArrowLeft;
  const shownProblems: FlowProblem[] = errors;
  const [statusEn, statusAr, statusTone] = STATUS[flow.status];

  return (
    <section className="max-w-7xl space-y-4" dir={ar ? 'rtl' : 'ltr'} aria-label="Flow builder">
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="secondary" onClick={() => { if (dirty) setAsking('leave'); else onClose(); }}><Back size={15} aria-hidden="true" />{t('Flows', 'المسارات')}</Button>
        <input className={`${inputClass} max-w-56`} aria-label={t('Arabic name', 'الاسم بالعربية')} value={flow.name_ar} disabled={!canManage} onChange={(e) => edit({ name_ar: e.target.value })} />
        <input className={`${inputClass} max-w-56`} aria-label={t('English name', 'الاسم بالإنجليزية')} value={flow.name_en} disabled={!canManage} onChange={(e) => edit({ name_en: e.target.value })} />
        <StatusChip tone={statusTone}>{ar ? statusAr : statusEn}</StatusChip>
        {canManage && (
          <span className="ms-auto flex flex-wrap gap-2">
            <Button tone="secondary" disabled={busy || !dirty} onClick={() => void save()}><Save size={15} aria-hidden="true" />{t('Save', 'حفظ')}</Button>
            <Button disabled={busy || errors.length > 0} onClick={() => void switchOn()}><Play size={15} aria-hidden="true" />{flow.status === 'active' ? t('Save and update', 'حفظ وتحديث') : t('Switch on', 'تشغيل')}</Button>
            {flow.status === 'active' && <Button tone="secondary" disabled={busy} onClick={() => void pause()}><Pause size={15} aria-hidden="true" />{t('Pause', 'إيقاف')}</Button>}
            {flow.status !== 'active' && <Button tone="secondary" label={t('Delete', 'حذف')} onClick={() => setAsking('delete')}><Trash2 size={15} aria-hidden="true" /></Button>}
          </span>
        )}
      </div>
      {message && <p role={message.ok ? 'status' : 'alert'} className={`rounded-xl p-3 text-sm ${message.ok ? 'bg-(--standard-success-surface) text-(--standard-success)' : 'bg-(--standard-danger-surface) text-(--standard-danger)'}`}>{message.text}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-3">
          <FlowCanvas graph={flow.graph} ar={ar} selected={selected} problems={problemNodes} onSelect={setSelected}
            onMove={(id, position) => edit({ graph: { ...flow.graph, positions: { ...(flow.graph.positions ?? {}), [id]: position } } })} />
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {flow.graph.nodes.length === 0 && <p className="w-full text-sm text-charcoal/60">{t('Add the first step: usually a welcome message or a menu.', 'أضف الخطوة الأولى: غالباً رسالة ترحيب أو قائمة.')}</p>}
              {(['text', 'buttons', 'list', 'question', 'condition', 'tag', 'wait', 'template', 'handoff'] as FlowNodeType[]).map((type) => (
                <Button key={type} tone="secondary" onClick={() => addAfter(null, type)}><Plus size={13} aria-hidden="true" />{nodeLabel(type, ar)}</Button>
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

      <ConfirmAction
        open={asking === 'delete'}
        onClose={() => setAsking(null)}
        title={t(`Delete «${flowName(flow, ar)}»?`, `حذف «${flowName(flow, ar)}»؟`)}
        consequence={t('The flow and all its steps are removed for good. Conversations it already had stay in the chats.', 'يُحذف المسار وكل خطواته نهائياً. المحادثات التي مرّ بها تبقى في الدردشات.')}
        actionLabel={t('Delete the flow', 'حذف المسار')}
        onConfirm={async () => { await deleteFlow(flow.id); setAsking(null); onClose(); }}
      />
      <ConfirmAction
        open={asking === 'leave'}
        onClose={() => setAsking(null)}
        title={t('Leave without saving?', 'الخروج دون حفظ؟')}
        consequence={t('The changes since the last save are lost.', 'تضيع التغييرات منذ آخر حفظ.')}
        actionLabel={t('Leave without saving', 'الخروج دون حفظ')}
        onConfirm={() => { setAsking(null); onClose(); }}
      />
    </section>
  );
}
