/**
 * Settings → Team → Workspaces → Sales → Task types & workflows: one
 * n8n-style canvas per sales PROCESS (src/lib/salesProcess/processes.ts) and
 * an overview map. Boxes are steps, lines say "if this result → that next
 * step" in plain words. People who manage workspace settings edit on the
 * canvas (side panel, drag from an outcome handle); Save sends the catalog
 * to app_sales_catalog_save (validated, versioned, audited), Sales timings to
 * app_sales_timing_save and operating settings to app_coverage_save — the
 * stores that own them. The table editors stay available as "List view".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WsSelect } from '../WorkspaceStandard';
import { Overlay } from '@/components/ui/standard/Overlay';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { History, Info, LayoutGrid, Lock, Map as MapIcon, Maximize, RotateCcw, Save, Search, TriangleAlert, Undo2, Workflow } from 'lucide-react';
import type { SalesProcessConfig } from '@/lib/salesProcess/types';
import type { CoverageConfig, WorkspaceConfig } from '@/lib/access/types';
import { loadCoverage, saveCoverage } from '@/lib/access/client';
import {
  listCatalogVersions, loadSalesCatalog, restoreCatalogVersion, saveSalesCatalog, saveSalesTiming, type CatalogVersion, type SalesCatalogState,
} from '@/lib/levelZero/nextAction';
import { JOURNEY_PROCESSES, PROCESSES, SERVICE_PROCESSES, getProcess, processOfMilestone, processOfSequence, processOfTaskType, unassignedCatalogItems, type ProcessKey } from '@/lib/salesProcess/processes';
import {
  overviewGraph, problemNode, processToGraph, type GraphRole, type GraphTaskType, type OutcomeRow, type ProcessEdge, type ProcessNode, type GotoNodeData,
  type EndNodeData, type LinesNodeData, type ProcessNodeData,
} from '@/lib/salesProcess/graph';
import { canonicalJson, changedPolicy, changedRules, validateDrop, type ServiceSettings } from '@/lib/salesProcess/processEdits';
import { validateCatalog, type CatalogProblem } from '@/lib/salesProcess/catalogValidate';
import { Button, Field, inputClass, nameOf } from '../ui';
import Flow, { clearPositions } from './Flow';
import Drawer, { type Selection } from './Drawer';
import './canvas.css';

type View = ProcessKey | 'overview';
const T = (isAr: boolean, en: string, ar: string) => (isAr ? ar : en);
const STORAGE = 'alk.salesProcessCanvas.v1';

export default function SalesProcessCanvas({ config, isAr }: { config: WorkspaceConfig; isAr: boolean }) {
  const lang = isAr ? 'ar' : 'en';
  const ws = config.workspace.id;
  const [state, setState] = useState<SalesCatalogState | null>(null);
  const [draft, setDraft] = useState<SalesProcessConfig | null>(null);
  const [cov, setCov] = useState<CoverageConfig | null>(null);
  const [settings, setSettings] = useState<ServiceSettings>({ ops: null, policy: null });
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState<View>('overview');
  const [sel, setSel] = useState<Selection | null>(null);
  const [selNode, setSelNode] = useState<string | null>(null);
  const [selEdge, setSelEdge] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [focusToken, setFocusToken] = useState(0);
  const [arrangeToken, setArrangeToken] = useState(0);
  const [fitToken, setFitToken] = useState(0);
  const [showMap, setShowMap] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [saving, setSaving] = useState<null | 'ask' | 'busy'>(null);
  const [note, setNote] = useState('');
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [panel, setPanel] = useState<null | 'versions' | 'legend' | 'problems'>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const adoptCatalog = useCallback((s: SalesCatalogState) => {
    setState(s); setDraft(structuredClone(s.catalog));
    setSettings((cur) => ({ ...cur, policy: structuredClone(s.config) }));
  }, []);
  useEffect(() => {
    let live = true;
    loadSalesCatalog(true).then((s) => live && adoptCatalog(s)).catch((e) => live && setLoadError(e instanceof Error ? e.message : String(e)));
    loadCoverage(ws).then((c) => { if (!live) return; setCov(c); setSettings((cur) => ({ ...cur, ops: structuredClone(c.settings), rules: structuredClone(c.service_rules ?? []) })); }).catch(() => { /* service boxes show "—" */ });
    return () => { live = false; };
  }, [ws, adoptCatalog]);

  const say = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    setToast({ text, tone });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const canManage = !!state?.can_manage;
  const roles: GraphRole[] = useMemo(() => config.roles.map((r) => ({ id: r.id, key: r.key, name_en: r.name_en, name_ar: r.name_ar })), [config.roles]);
  const taskTypes: GraphTaskType[] = useMemo(() => config.task_types.map((t) => ({ key: t.key, active: t.active, role_ids: t.role_ids, name_en: t.name_en, name_ar: t.name_ar })), [config.task_types]);
  const activeTypes = useMemo(() => new Set((state?.task_types ?? config.task_types).filter((t) => t.active).map((t) => t.key)), [state, config.task_types]);

  const catalogDirty = !!state && !!draft && canonicalJson(draft) !== canonicalJson(state.catalog);
  const policyChanges = useMemo(() => changedPolicy(state?.config ?? null, settings.policy), [state, settings.policy]);
  const policyDirty = Object.keys(policyChanges).length > 0;
  const opsDirty = !!cov && !!settings.ops && canonicalJson(settings.ops) !== canonicalJson(cov.settings);
  // Service rules edited on the service boxes (saved one rule at a time, versioned).
  const ruleChanges = useMemo(() => changedRules(cov?.service_rules, settings.rules), [cov, settings.rules]);
  const rulesDirty = ruleChanges.length > 0;
  const dirty = catalogDirty || policyDirty || opsDirty || rulesDirty;

  const problems: CatalogProblem[] = useMemo(() => {
    if (!draft || !state) return [];
    const list = validateCatalog(draft, { activeTypes, roles: state.roles.map((r) => r.key), config: settings.policy });
    const un = unassignedCatalogItems(draft);
    for (const t of un.types) list.push({ en: `${t}: belongs to no process — edit it in the list view`, ar: `${t}: لا يتبع أي عملية — عدّله من عرض القائمة`, type: t });
    for (const s of un.sequences) list.push({ en: `Sequence ${s}: no task starts it`, ar: `السلسلة ${s}: لا تبدؤها أي مهمة`, sequence: s });
    return list;
  }, [draft, state, activeTypes, settings.policy]);
  const problemProcess = (p: CatalogProblem): ProcessKey | null =>
    (p.type ? processOfTaskType(p.type) : null) ?? (p.milestone ? processOfMilestone(p.milestone) : null) ?? (p.sequence ? processOfSequence(p.sequence, draft ?? undefined) : null)
    ?? (p.reminder !== undefined ? 'appointment_visit' : null) ?? (p.timings ? 'safety_net' : null);

  const graph = useMemo(() => {
    if (!draft) return null;
    return view === 'overview' ? overviewGraph(draft, settings, lang) : processToGraph(view, draft, settings, taskTypes, roles, lang, { expanded });
  }, [draft, settings, lang, view, taskTypes, roles, expanded]);

  const { nodeProblems, rowProblems, edgeProblems } = useMemo(() => {
    const nodeProblems = new Map<string, number>(); const rowProblems = new Map<string, string[]>(); const edgeProblems = new Set<string>();
    for (const p of problems) {
      if (view === 'overview') {
        const proc = problemProcess(p);
        if (proc) nodeProblems.set(`process:${proc}`, (nodeProblems.get(`process:${proc}`) ?? 0) + 1);
        continue;
      }
      const id = problemNode(p, view);
      if (!id) continue;
      nodeProblems.set(id, (nodeProblems.get(id) ?? 0) + 1);
      if (p.type && p.outcome) {
        const handle = `${p.system ? 's' : 'o'}:${p.outcome}`;
        rowProblems.set(id, [...(rowProblems.get(id) ?? []), handle]);
        for (const e of graph?.edges ?? []) if (e.ref.kind === 'outcome' && e.ref.type === p.type && e.ref.value === p.outcome) edgeProblems.add(e.id);
      }
    }
    return { nodeProblems, rowProblems, edgeProblems };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problems, view, graph]);

  const open = useCallback((v: View) => { setView(v); setSel(null); setSelNode(null); setSelEdge(null); setSearch(''); }, []);
  const pickNode = useCallback((n: ProcessNode) => {
    setSelEdge(null); setSelNode(n.id);
    if (n.kind === 'process') { open((n.data as ProcessNodeData).process); return; }
    if (n.kind === 'task') setSel({ kind: 'task', type: n.id.slice(5) });
    else if (n.kind === 'event' || (n.kind === 'trigger' && n.id.startsWith('event:'))) setSel({ kind: 'milestone', key: n.id.slice(6) as never });
    else if (n.kind === 'sequence') setSel({ kind: 'sequence', key: n.id.slice(4) });
    else if (n.kind === 'service') setSel({ kind: 'service', node: n });
    else if (n.kind === 'goto') { const d = n.data as GotoNodeData; setSel({ kind: 'goto', process: d.process, sub: d.sub }); }
    else if (n.kind === 'end') { const d = n.data as EndNodeData; setSel({ kind: 'note', title: d.label, text: d.sub }); }
    else { const d = n.data as LinesNodeData; setSel({ kind: 'note', title: d.label, text: [d.sub, ...(d.lines ?? [])].filter(Boolean).join(' · ') }); }
  }, [open]);
  const pickEdge = useCallback((e: ProcessEdge) => {
    setSelEdge(e.id); setSelNode(null);
    if (e.ref.kind === 'outcome') setSel({ kind: 'outcome', ref: { type: e.ref.type, value: e.ref.value, system: e.ref.system }, part: e.ref.part });
    else if (e.ref.kind === 'milestone') setSel({ kind: 'milestone', key: e.ref.key as never });
    else if (e.ref.kind === 'reminder') setSel({ kind: 'milestone', key: 'appointment_booked' });
    else if (e.ref.kind === 'sequence') setSel({ kind: 'sequence', key: e.ref.key });
    else setSel({ kind: 'note', title: e.label, text: e.sentence });
  }, []);
  const pickRow = useCallback((n: ProcessNode, row: OutcomeRow) => {
    setSelNode(n.id); setSelEdge(null);
    setSel({ kind: 'outcome', ref: { type: n.id.slice(5), value: row.value, system: row.system }, part: 'primary' });
  }, []);
  const toggleMore = useCallback((n: ProcessNode) => {
    const type = n.id.slice(5);
    setExpanded((s) => { const x = new Set(s); if (x.has(type)) x.delete(type); else x.add(type); return x; });
  }, []);
  const drop = useCallback((source: string, handle: string, target: string) => {
    if (!draft || !canManage) return;
    if (handle === 'more') { say(T(isAr, 'Open “More outcomes” first, then drag from the outcome itself.', 'افتح «نتائج أخرى» أولاً ثم اسحب من النتيجة نفسها.'), 'error'); return; }
    if (!source.startsWith('task:') || !/^[os]:/.test(handle)) return;
    const ref = { type: source.slice(5), value: handle.slice(2), system: handle.startsWith('s:') };
    const r = validateDrop(draft, ref, target, activeTypes);
    if (!r.ok) { say(T(isAr, r.reason_en!, r.reason_ar!), 'error'); return; }
    if (r.catalog === draft) { say(T(isAr, 'It already leads there.', 'تؤدي إلى هناك بالفعل.')); return; }
    setDraft(r.catalog); setNotice('');
    setSel({ kind: 'outcome', ref, part: 'primary' }); setSelNode(source); setSelEdge(`e:${ref.type}:${ref.system ? 's' : 'o'}:${ref.value}:primary`);
    say(T(isAr, 'Re-routed (its timing is kept). Save to apply.', 'تمت إعادة التوجيه (مع الإبقاء على التوقيت). احفظ للتطبيق.'));
  }, [draft, canManage, activeTypes, isAr, say]);

  const discard = () => {
    if (!state) return;
    setDraft(structuredClone(state.catalog));
    setSettings({ ops: cov ? structuredClone(cov.settings) : null, policy: structuredClone(state.config), rules: cov ? structuredClone(cov.service_rules ?? []) : null });
    setSaveErrors([]); setNotice(T(isAr, 'Changes discarded.', 'تم التراجع عن التغييرات.'));
  };
  const save = async () => {
    if (!state || !draft) return;
    setSaving('busy'); setSaveErrors([]);
    const done: string[] = [];
    try {
      let s = state;
      if (catalogDirty) {
        s = await saveSalesCatalog(draft, note.trim());
        done.push(T(isAr, `catalog version ${s.saved_version}`, `إصدار الدليل ${s.saved_version}`));
      }
      if (policyDirty) { s = await saveSalesTiming(policyChanges); done.push(T(isAr, 'Sales timings', 'توقيتات المبيعات')); }
      if (s !== state) adoptCatalog(s);
      if (opsDirty && settings.ops) {
        const { invalid: _i, ...payload } = settings.ops; void _i;
        const c = await saveCoverage(ws, 'ops_settings_save', payload);
        setCov(c); setSettings((cur) => ({ ...cur, ops: structuredClone(c.settings) }));
        done.push(T(isAr, 'operating settings', 'إعدادات التشغيل'));
      }
      if (rulesDirty) {
        let c = cov;
        for (const r of ruleChanges) {
          const { updated_at: _u, id: _id, ...rule } = r; void _u; void _id;
          c = await saveCoverage(ws, 'service_rule_save', { ...rule, note: note.trim() || null });
        }
        if (c) { setCov(c); setSettings((cur) => ({ ...cur, rules: structuredClone(c!.service_rules) })); }
        done.push(T(isAr, 'service rules', 'قواعد الخدمة'));
      }
      setNote(''); setSaving(null);
      setNotice(T(isAr, `Saved: ${done.join('، ')}. New tasks use it at once.`, `تم الحفظ: ${done.join('، ')}. تطبّق على المهام الجديدة فوراً.`));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setSaveErrors(msg.replace(/^(The catalog was not saved|Invalid sales [a-z]+):\s*/i, '').split('; ').filter(Boolean));
      setSaving(null);
      // Whatever was saved before the failure is kept; reload to show it.
      if (done.length) loadSalesCatalog(true).then((x) => { setState(x); }).catch(() => undefined);
    }
  };

  if (loadError && !state) return <p role="alert" className="text-sm text-(--standard-danger) bg-(--standard-danger-surface) border border-(--standard-danger) rounded-xl px-4 py-3">{loadError}</p>;
  if (!state || !draft || !graph) return <p role="status" className="text-sm text-(--standard-earth) py-6">{T(isAr, 'Loading the sales processes…', 'جارٍ تحميل عمليات المبيعات…')}</p>;

  const current = view === 'overview' ? null : getProcess(view)!;
  const tab = (v: View, label: string, n?: number) => (
    <button key={v} type="button" onClick={() => open(v)} aria-pressed={view === v}
      className={`shrink-0 inline-flex items-center min-h-11 sm:min-h-10 rounded-lg px-2.5 py-1.5 text-sm font-bold border ${view === v ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand text-(--standard-earth) hover:bg-sand/20'}`}>
      {n !== undefined && <span className="me-1 opacity-70">{n}</span>}{label}
    </button>
  );

  return (
    <section className="bg-white border border-sand/60 rounded-2xl p-3 sm:p-5 mb-5 min-w-0" dir={isAr ? 'rtl' : 'ltr'} aria-label={T(isAr, 'Sales process canvases', 'مخططات عمليات المبيعات')}>
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div className="min-w-0">
          <h3 className="text-xl font-bold text-chocolate flex items-center gap-2"><Workflow size={18} />{current ? (isAr ? current.name_ar : current.name_en) : T(isAr, 'Sales processes', 'عمليات المبيعات')}</h3>
          <p className="text-sm text-(--standard-earth) mt-1 leading-relaxed">{current ? (isAr ? current.purpose_ar : current.purpose_en)
            : T(isAr, 'Six journey processes a client moves through, and four service processes that run alongside. Click a process to see and edit its steps.',
              'ست عمليات يمر بها العميل، وأربع عمليات خدمة تعمل بجانبها. انقر عملية لعرض خطواتها وتعديلها.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dirty && <span className="text-sm font-bold rounded-full bg-(--standard-sand) text-(--standard-earth) px-2.5 py-1" role="status">{T(isAr, 'Unsaved changes', 'تغييرات غير محفوظة')}</span>}
          {!canManage && <span className="inline-flex items-center gap-1 text-sm rounded-full bg-sand/30 px-2.5 py-1"><Lock size={12} />{T(isAr, 'View only', 'عرض فقط')}</span>}
          {canManage && <Button tone="secondary" disabled={!dirty || saving === 'busy'} onClick={discard}><Undo2 size={15} />{T(isAr, 'Discard', 'تراجع')}</Button>}
          {canManage && <Button disabled={!dirty || saving === 'busy'} onClick={() => setSaving('ask')}><Save size={15} />{saving === 'busy' ? T(isAr, 'Saving…', 'جارٍ الحفظ…') : T(isAr, 'Save', 'حفظ')}</Button>}
        </div>
      </div>

      <div className="flex gap-2 mb-2 sm:hidden">
        <WsSelect label={T(isAr, 'Process', 'العملية')} value={view} onChange={(e) => open(e.target.value as View)} hideLabel>
          <option value="overview">{T(isAr, 'Overview map', 'الخريطة العامة')}</option>
          {PROCESSES.map((p) => <option key={p.key} value={p.key}>{p.order}. {isAr ? p.name_ar : p.name_en}</option>)}
        </WsSelect>
      </div>
      <div className="hidden sm:flex flex-wrap gap-1.5 mb-2" role="tablist" aria-label={T(isAr, 'Processes', 'العمليات')}>
        {tab('overview', T(isAr, 'Overview', 'الخريطة'))}
        <span className="w-px bg-sand mx-1" />
        {JOURNEY_PROCESSES.map((p) => tab(p.key, isAr ? p.name_ar : p.name_en, p.order))}
        <span className="w-px bg-sand mx-1" />
        {SERVICE_PROCESSES.map((p) => tab(p.key, isAr ? p.name_ar : p.name_en, p.order))}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-2">
        <label className="relative flex-1 min-w-[160px] max-w-xs">
          <Search size={14} className="absolute top-1/2 -translate-y-1/2 start-2.5 text-(--standard-earth)" />
          <input className={`${inputClass} ps-8 !py-1.5`} value={search} placeholder={T(isAr, 'Search this canvas', 'ابحث في هذا المخطط')} aria-label={T(isAr, 'Search', 'بحث')}
            onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setFocusToken((n) => n + 1); }} />
        </label>
        <button type="button" className="inline-flex items-center gap-1 min-h-11 sm:min-h-10 px-1 text-base font-bold text-(--standard-earth) hover:text-chocolate" onClick={() => setPanel(panel === 'problems' ? null : 'problems')}>
          <TriangleAlert size={14} className={problems.length ? 'text-(--standard-danger)' : 'text-(--standard-success)'} />
          {problems.length ? T(isAr, `${problems.length} problem(s)`, `${problems.length} مشكلة`) : T(isAr, 'No problems', 'لا مشكلات')}
        </button>
        <button type="button" className="inline-flex items-center gap-1 min-h-11 sm:min-h-10 px-1 text-base font-bold text-(--standard-earth) hover:text-chocolate" onClick={() => setPanel(panel === 'legend' ? null : 'legend')}><Info size={14} />{T(isAr, 'Legend', 'دليل الرموز')}</button>
        {canManage && <button type="button" className="inline-flex items-center gap-1 min-h-11 sm:min-h-10 px-1 text-base font-bold text-(--standard-earth) hover:text-chocolate" onClick={() => setPanel(panel === 'versions' ? null : 'versions')}><History size={14} />{T(isAr, 'Versions', 'الإصدارات')}</button>}
        <button type="button" className="inline-flex items-center gap-1 min-h-11 sm:min-h-10 px-1 text-base font-bold text-(--standard-earth) hover:text-chocolate" onClick={() => setFitToken((n) => n + 1)}><Maximize size={14} />{T(isAr, 'Fit all', 'إظهار الكل')}</button>
        <button type="button" aria-pressed={showMap} className={`hidden sm:inline-flex items-center gap-1 sm:min-h-10 px-1 text-sm font-bold hover:text-chocolate ${showMap ? 'text-(--standard-earth)' : 'text-(--standard-earth)'}`} onClick={() => setShowMap((v) => !v)}><MapIcon size={14} />{T(isAr, 'Map', 'الخريطة')}</button>
        {view !== 'overview' && <button type="button" className="inline-flex items-center gap-1 min-h-11 sm:min-h-10 px-1 text-base font-bold text-(--standard-earth) hover:text-chocolate" onClick={() => { clearPositions(`${STORAGE}.${view}.${lang}`); setArrangeToken((n) => n + 1); }}><LayoutGrid size={14} />{T(isAr, 'Re-arrange', 'إعادة الترتيب')}</button>}
      </div>

      {notice && <p role="status" className="text-sm text-(--standard-earth) mb-2">{notice}</p>}
      {saveErrors.length > 0 && (
        <div role="alert" className="text-sm bg-(--standard-danger-surface) border border-(--standard-danger) text-(--standard-danger) rounded-xl px-4 py-3 mb-2">
          <p className="font-bold mb-1">{T(isAr, 'The database did not accept the save:', 'رفضت قاعدة البيانات الحفظ:')}</p>
          <ul className="list-disc ps-5 grid gap-0.5">{saveErrors.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}
      {panel === 'problems' && (
        <div className="rounded-xl border border-sand/60 bg-white p-3 mb-2 max-h-56 overflow-y-auto">
          {!problems.length ? <p className="text-sm text-(--standard-success)">{T(isAr, 'The catalog passes the validator.', 'الدليل يجتاز التحقق.')}</p> : (
            <ul className="grid gap-1">
              {problems.map((p, i) => {
                const proc = problemProcess(p);
                return (
                  <li key={i} className="text-sm flex gap-2 items-start">
                    <TriangleAlert size={14} className="text-(--standard-danger) mt-0.5 shrink-0" />
                    <span className="min-w-0">{isAr ? p.ar : p.en}
                      {proc && <button type="button" className="ms-2 text-base font-bold text-(--standard-earth) standard-link" onClick={() => {
                        open(proc);
                        if (p.type && p.outcome) setSel({ kind: 'outcome', ref: { type: p.type, value: p.outcome, system: !!p.system }, part: 'primary' });
                        else if (p.type) setSel({ kind: 'task', type: p.type });
                      }}>{T(isAr, 'Show', 'إظهار')}</button>}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {panel === 'legend' && <Legend isAr={isAr} />}
      {panel === 'versions' && canManage && <Versions isAr={isAr} state={state} dirty={dirty} onRestored={(s) => { adoptCatalog(s); setNotice(T(isAr, `Restored as version ${s.saved_version}.`, `تمت الاستعادة كإصدار ${s.saved_version}.`)); }} />}
      {!canManage && <p className="text-sm text-(--standard-earth) mb-2">{T(isAr, 'View only — editing needs “Manage workspace settings”.', 'عرض فقط — يلزم «إدارة إعدادات المساحة» للتعديل.')}</p>}

      <div className="spc-wrap" dir="ltr">
        <Flow key={`${view}:${lang}`} graph={graph} storageKey={`${STORAGE}.${view}.${lang}`} isAr={isAr} readOnly={!canManage || view === 'overview'}
          problems={nodeProblems} problemRows={rowProblems} problemEdges={edgeProblems} selectedNode={selNode} selectedEdge={selEdge} search={search}
          arrangeToken={arrangeToken} fitToken={fitToken} focusToken={focusToken} showMap={showMap}
          onNode={pickNode} onEdge={pickEdge} onRow={pickRow} onMore={toggleMore} onDrop={drop} />
        {sel && view !== 'overview' && (
          <Drawer sel={sel} process={view} catalog={draft} settings={settings} roles={roles} activeTypes={activeTypes} isAr={isAr} canManage={canManage}
            onCatalog={(c) => { setDraft(c); setNotice(''); }} onSettings={(s) => { setSettings(s); setNotice(''); }} onSelect={setSel}
            onOpenProcess={(p) => open(p)} onClose={() => { setSel(null); setSelNode(null); setSelEdge(null); }} />
        )}
        {toast && <div role="status" className={`spc-toast ${toast.tone === 'error' ? 'bg-(--standard-danger) text-white' : 'bg-chocolate text-white'}`} dir={isAr ? 'rtl' : 'ltr'}>{toast.text}</div>}
      </div>
      {view !== 'overview' && current && (
        <p className="text-sm text-(--standard-earth) mt-2">{T(isAr, 'Click a box, an outcome row or a line to see it in words and edit it. Drag from an outcome’s dot onto another box to change where it leads.',
          'انقر صندوقاً أو صف نتيجة أو خطاً لعرضه بالكلمات وتعديله. اسحب من نقطة النتيجة إلى صندوق آخر لتغيير وجهتها.')}</p>
      )}

      <Overlay open={saving === 'ask'} onClose={() => setSaving(null)} title={T(isAr, 'Save changes', 'حفظ التغييرات')}
        primary={{ label: T(isAr, 'Save', 'حفظ'), onClick: () => save() }}
        secondary={{ label: T(isAr, 'Cancel', 'إلغاء'), onClick: () => setSaving(null) }}>
        <div className="grid gap-3">
            <ul className="text-sm text-(--standard-earth) list-disc ps-5">
              {catalogDirty && <li>{T(isAr, 'Catalog (a new version you can restore)', 'الدليل (إصدار جديد يمكن استعادته)')}</li>}
              {policyDirty && <li>{T(isAr, 'Sales timings: ', 'توقيتات المبيعات: ')}{Object.keys(policyChanges).join(', ')}</li>}
              {opsDirty && <li>{T(isAr, 'Operating settings (Coverage)', 'إعدادات التشغيل (التغطية)')}</li>}
              {rulesDirty && <li>{T(isAr, 'Service rules: ', 'قواعد الخدمة: ')}{ruleChanges.map((r) => (isAr ? r.label_ar : r.label_en)).join(isAr ? '، ' : ', ')}</li>}
            </ul>
            <Field label={T(isAr, 'Why (shown in the history)', 'السبب (يظهر في السجل)')}>
              <textarea className={inputClass} rows={2} maxLength={500} value={note} autoFocus onChange={(e) => setNote(e.target.value)}
                placeholder={T(isAr, 'e.g. WhatsApp after 3 days', 'مثال: متابعة واتساب بعد 3 أيام')} />
            </Field>
        </div>
      </Overlay>
    </section>
  );
}

function Legend({ isAr }: { isAr: boolean }) {
  const line = (dash: string | undefined, color: string, en: string, ar: string) => (
    <li className="flex items-center gap-2 text-sm"><svg width="44" height="10" aria-hidden><line x1="2" y1="5" x2="42" y2="5" stroke={color} strokeWidth="2" strokeDasharray={dash} /></svg>{isAr ? ar : en}</li>
  );
  const box = (color: string, en: string, ar: string) => <li className="flex items-center gap-2 text-sm"><span className="w-4 h-4 rounded" style={{ background: color }} />{isAr ? ar : en}</li>;
  return (
    <div className="rounded-xl border border-sand/60 bg-white p-3 mb-2 grid sm:grid-cols-2 gap-3">
      <ul className="grid gap-1.5">
        {line(undefined, 'var(--standard-copper)', 'The next step of an outcome (pill: timing and who)', 'الخطوة التالية للنتيجة (الوسم: التوقيت والمسؤول)')}
        {line('2 5', 'var(--standard-earth)', 'An exception: “if …” (first match wins)', 'استثناء: «إذا …» (أول تطابق)')}
        {line('7 5', 'var(--standard-quiet)', 'After N tries, waiting, or a reminder that is off', 'بعد N محاولات، أو انتظار، أو تذكير متوقف')}
        {line(undefined, 'var(--standard-danger)', 'A problem the validator found', 'مشكلة وجدها التحقق')}
      </ul>
      <ul className="grid gap-1.5">
        {box('var(--standard-shade)', 'Trigger: what starts the process', 'المُطلِق: ما يبدأ العملية')}
        {box('var(--standard-copper)', 'Task: a person’s follow-up, one row per outcome', 'مهمة: متابعة لشخص، صف لكل نتيجة')}
        {box('var(--standard-quiet)', 'Record event (cancels and creates tasks)', 'حدث في السجل (يلغي وينشئ مهام)')}
        {box('var(--standard-earth)', 'Sequence of WhatsApp steps', 'سلسلة خطوات واتساب')}
        {box('var(--standard-shade)', 'Service step with its settings', 'خطوة خدمة مع إعداداتها')}
        {box('var(--standard-copper)', 'Go to another process', 'انتقال إلى عملية أخرى')}
        {box('var(--standard-success)', 'Closed won', 'مغلق ناجح')}{box('var(--standard-earth)', 'Lost / Unqualified', 'خاسر / غير مؤهل')}{box('var(--standard-copper)', 'Unresponsive', 'غير متجاوب')}
      </ul>
    </div>
  );
}

function Versions({ isAr, state, dirty, onRestored }: { isAr: boolean; state: SalesCatalogState; dirty: boolean; onRestored: (s: SalesCatalogState) => void }) {
  const [versions, setVersions] = useState<CatalogVersion[] | null>(null);
  const [error, setError] = useState('');
  const [restoreNote, setRestoreNote] = useState('');
  useEffect(() => { listCatalogVersions().then(setVersions).catch((e) => setError(e instanceof Error ? e.message : String(e))); }, [state.current_version]);
  // Asks first (standard ConfirmAction); the dialog closes only after the restore really saved, and stays with a
  // plain message when it is refused, so nothing reports success early.
  const [pending, setPending] = useState<CatalogVersion | null>(null);
  const restore = async (v: CatalogVersion) => {
    setError('');
    onRestored(await restoreCatalogVersion(v.id, restoreNote.trim()));
    setRestoreNote('');
  };
  return (
    <div className="rounded-xl border border-sand/60 bg-white p-3 mb-2 max-h-72 overflow-y-auto">
      <ConfirmAction open={pending !== null} onClose={() => setPending(null)}
        title={pending ? T(isAr, `Restore version ${pending.id}?`, `استعادة الإصدار ${pending.id}؟`) : ''}
        consequence={T(isAr, `It is validated and saved as a new version.${dirty ? ' Unsaved changes are lost.' : ''}`,
          `يُتحقق منه ويُحفظ كإصدار جديد.${dirty ? ' ستضيع التغييرات غير المحفوظة.' : ''}`)}
        actionLabel={T(isAr, 'Restore', 'استعادة')}
        onConfirm={() => (pending ? restore(pending) : undefined)} />
      <Field label={T(isAr, 'Note for a restore (optional)', 'ملاحظة للاستعادة (اختياري)')}>
        <input className={`${inputClass} !py-1.5`} value={restoreNote} maxLength={500} onChange={(e) => setRestoreNote(e.target.value)} />
      </Field>
      {error && <p role="alert" className="text-sm text-(--standard-danger) mt-2">{error}</p>}
      {!versions ? <p className="text-sm text-(--standard-earth) mt-2">{T(isAr, 'Loading…', 'جارٍ التحميل…')}</p> : (
        <ul className="divide-y divide-sand/40 mt-2">
          {versions.map((v) => (
            <li key={v.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <strong>{T(isAr, `Version ${v.id}`, `الإصدار ${v.id}`)}</strong>
                {v.id === state.current_version && <span className="ms-2 text-sm text-(--standard-earth) font-bold">{T(isAr, 'current', 'الحالي')}</span>}
                <span className="ms-2 text-sm text-(--standard-earth)">{new Date(v.saved_at).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB')} · {nameOf(isAr, { name_en: v.saved_by_name_en ?? '', name_ar: v.saved_by_name_ar ?? '' }) || T(isAr, 'system', 'النظام')}</span>
                {v.note && <span className="block text-sm text-(--standard-earth) truncate">{v.note}</span>}
              </span>
              {v.id !== state.current_version && <Button tone="secondary" onClick={() => setPending(v)}><RotateCcw size={14} />{T(isAr, 'Restore', 'استعادة')}</Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
