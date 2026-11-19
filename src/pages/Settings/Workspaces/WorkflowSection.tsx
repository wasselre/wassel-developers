import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, List, ListChecks, Network, Plus, Save, Trash2 } from 'lucide-react';
import type { Assignment, DurationUnit, TaskKind, TaskType, Workflow, WorkflowStep } from '@/lib/access/types';
import { scopeRank } from '@/lib/access/types';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';
import SalesNextActions from './SalesNextActions';
import SalesProcessCanvas from './SalesProcessCanvas';
import { WsSelect } from './WorkspaceStandard';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';

type TaskDraft = Omit<TaskType, 'id'> & { id: string | null };
const newTask = (): TaskDraft => ({ id: null, key: '', name_en: '', name_ar: '', kind: 'work', duration_value: 1, duration_unit: 'days', active: true, sort: 0, role_ids: [] });
const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);

export default function WorkflowSection(props: SectionProps) {
  const isAr = useIsAr();
  const [list, setList] = useState(false);
  // Sales: one canvas per sales process is the default view; the table
  // editors stay available as the list view (advanced fields). Marketing's
  // workflow screens are unchanged.
  if (props.config.workspace.kind !== 'sales') return <WorkflowLists {...props} />;
  const views: Array<[boolean, string, JSX.Element]> = [
    [false, isAr ? 'المخطط' : 'Canvas', <Network key="c" size={15} />],
    [true, isAr ? 'عرض القائمة' : 'List view', <List key="l" size={15} />],
  ];
  return (
    <>
      <div className="flex justify-end mb-3">
        <div role="radiogroup" aria-label={isAr ? 'طريقة العرض' : 'View'} className="inline-flex border border-sand rounded-xl overflow-hidden bg-white">
          {views.map(([v, label, icon]) => (
            <button key={String(v)} type="button" role="radio" aria-checked={list === v} onClick={() => setList(v)}
              className={`inline-flex items-center gap-1.5 min-h-11 sm:min-h-10 px-3 py-1.5 text-sm font-bold ${list === v ? 'bg-chocolate text-white' : 'text-(--standard-earth) hover:bg-sand/20'}`}>{icon}{label}</button>
          ))}
        </div>
      </div>
      {list ? <WorkflowLists {...props} /> : <SalesProcessCanvas config={props.config} isAr={isAr} />}
    </>
  );
}

function WorkflowLists({ config, save, busy }: SectionProps) {
  const isAr = useIsAr();
  const canManage = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  // Sales: each follow-up type's outcomes and next actions (Level Zero, Phase 3).
  const sales = config.workspace.kind === 'sales';
  const [outcomesType, setOutcomesType] = useState<string | null>(null);
  const [catalogTypes, setCatalogTypes] = useState<string[]>([]);
  const editorRef = useRef<HTMLDivElement>(null);
  const openOutcomes = useCallback((key: string) => {
    setOutcomesType(key);
    editorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, []);
  return (
    <>
      <TaskTypes config={config} save={save} busy={busy} canManage={canManage} isAr={isAr} outcomeTypes={sales ? catalogTypes : []} onOutcomes={openOutcomes} />
      {sales && <div ref={editorRef}><SalesNextActions selectedType={outcomesType} onSelectType={setOutcomesType} onTypes={setCatalogTypes} /></div>}
      <Workflows config={config} save={save} busy={busy} canManage={canManage} isAr={isAr} />
    </>
  );
}

function TaskTypes({ config, save, busy, canManage, isAr, outcomeTypes, onOutcomes }: SectionProps & { canManage: boolean; isAr: boolean; outcomeTypes: string[]; onOutcomes: (key: string) => void }) {
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TaskType | null>(null);
  const kindLabel = (k: TaskKind) => (k === 'work' ? (isAr ? 'عمل' : 'Work') : (isAr ? 'اعتماد' : 'Approval'));
  const submit = async () => {
    if (!draft) return;
    const ok = await save('task_type_save', { ...draft, key: draft.key || slug(draft.name_en) });
    if (ok) setDraft(null);
  };
  return (
    <Panel title={isAr ? 'أنواع المهام' : 'Task types'}
      hint={isAr ? 'نوعان فقط: عمل واعتماد. لكل نوع مدة افتراضية وأدوار مسؤولة.' : 'Two kinds only: work and approval. Each type has a default duration and responsible roles.'}
      actions={canManage ? <Button tone="secondary" onClick={() => setDraft(newTask())}><Plus size={15} />{isAr ? 'نوع جديد' : 'New type'}</Button> : undefined}>
      {!config.task_types.length && !draft ? <Empty>{isAr ? 'لا توجد أنواع مهام — هي اختيارية.' : 'No task types — they are optional.'}</Empty> : (
        <ul className="divide-y divide-sand/40">
          {config.task_types.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="text-base font-bold text-charcoal">{nameOf(isAr, t)} {!t.active && <span className="text-sm text-(--standard-earth)">({isAr ? 'متوقف' : 'inactive'})</span>}</p>
                <p className="text-sm text-(--standard-earth)">
                  <span className={t.kind === 'approval' ? 'text-(--standard-shade) font-bold' : 'text-(--standard-earth) font-bold'}>{kindLabel(t.kind)}</span>
                  {' · '}{t.duration_value} {t.duration_unit === 'days' ? (isAr ? 'يوم' : 'day(s)') : (isAr ? 'ساعة' : 'hour(s)')}
                  {' · '}{t.role_ids.map((id) => nameOf(isAr, config.roles.find((r) => r.id === id))).join('، ') || (isAr ? 'بدون دور مسؤول' : 'no responsible role')}
                </p>
              </div>
              {(canManage || outcomeTypes.includes(t.key)) && <div className="flex gap-2">
                {outcomeTypes.includes(t.key) && <Button tone="secondary" onClick={() => onOutcomes(t.key)}><ListChecks size={15} />{isAr ? 'النتائج' : 'Outcomes'}</Button>}
                {canManage && <Button tone="secondary" onClick={() => setDraft({ ...t })}>{isAr ? 'تعديل' : 'Edit'}</Button>}
                {canManage && <Button tone="danger" disabled={busy} label={isAr ? 'حذف' : 'Delete'} onClick={() => setPendingDelete(t)}><Trash2 size={15} /></Button>}
              </div>}
            </li>
          ))}
        </ul>
      )}
      <ConfirmAction open={pendingDelete !== null} onClose={() => setPendingDelete(null)}
        title={isAr ? 'حذف نوع المهمة' : 'Delete task type'}
        consequence={isAr ? 'سيُحذف نوع المهمة. لا يمكن التراجع عن هذا الحذف.' : 'This task type will be deleted. This deletion cannot be undone.'}
        actionLabel={isAr ? 'حذف نوع المهمة' : 'Delete task type'}
        typeToConfirm={pendingDelete ? nameOf(isAr, pendingDelete) : undefined}
        onConfirm={async () => {
          if (!pendingDelete) return;
          if (!await save('task_type_delete', { id: pendingDelete.id })) {
            throw new UserFacingError(isAr ? 'لم يُحذف نوع المهمة. حاول مرة أخرى.' : 'The task type was not deleted. Try again.');
          }
        }} />
      {draft && (
        <div className="border-t border-sand/40 mt-3 pt-4 grid sm:grid-cols-3 gap-3 items-end">
          <Field label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'}><input className={inputClass} value={draft.name_en} onChange={(e) => setDraft({ ...draft, name_en: e.target.value })} /></Field>
          <Field label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'}><input className={inputClass} dir="rtl" value={draft.name_ar} onChange={(e) => setDraft({ ...draft, name_ar: e.target.value })} /></Field>
          <WsSelect label={isAr ? 'النوع' : 'Kind'} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as TaskKind })}>
              <option value="work">{kindLabel('work')}</option><option value="approval">{kindLabel('approval')}</option>
            </WsSelect>
          <Field label={isAr ? 'المدة' : 'Duration'}><input type="number" min={0.25} step={0.25} max={60} className={inputClass} value={draft.duration_value} onChange={(e) => setDraft({ ...draft, duration_value: Number(e.target.value) })} /></Field>
          <WsSelect label={isAr ? 'الوحدة' : 'Unit'} value={draft.duration_unit} onChange={(e) => setDraft({ ...draft, duration_unit: e.target.value as DurationUnit })}>
              <option value="days">{isAr ? 'أيام عمل' : 'Working days'}</option><option value="hours">{isAr ? 'ساعات' : 'Hours'}</option>
            </WsSelect>
          <label className="flex items-center gap-2 text-base"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />{isAr ? 'مفعل' : 'Active'}</label>
          <div className="sm:col-span-3">
            <p className="text-base font-bold text-(--standard-earth) mb-1.5">{isAr ? 'الأدوار المسؤولة' : 'Responsible roles'}</p>
            <div className="flex flex-wrap gap-3">
              {config.roles.map((r) => (
                <label key={r.id} className="flex items-center gap-1.5 text-base">
                  <input type="checkbox" checked={draft.role_ids.includes(r.id)} onChange={(e) => setDraft({ ...draft, role_ids: e.target.checked ? [...draft.role_ids, r.id] : draft.role_ids.filter((x) => x !== r.id) })} />
                  {nameOf(isAr, r)}
                </label>
              ))}
            </div>
          </div>
          <div className="sm:col-span-3 flex gap-2 justify-end">
            <Button tone="secondary" onClick={() => setDraft(null)}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
            <Button disabled={busy || !draft.name_en.trim()} onClick={() => void submit()}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

const emptyStep = (taskTypeId: string): WorkflowStep => ({ task_type_id: taskTypeId, enabled: true, duration_value: null, duration_unit: null, responsible_role_id: null, assignment: 'automatic', specific_user_id: null, return_to_position: null });

function Workflows({ config, save, busy, canManage, isAr }: SectionProps & { canManage: boolean; isAr: boolean }) {
  const [selected, setSelected] = useState<string>(config.workflows.find((w) => w.is_default)?.id ?? config.workflows[0]?.id ?? 'new');
  const [draft, setDraft] = useState<Workflow | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Workflow | null>(null);
  useEffect(() => {
    const wf = config.workflows.find((w) => w.id === selected);
    setDraft(wf ? structuredClone(wf) : config.task_types.length ? { id: '', key: '', name_en: '', name_ar: '', is_default: !config.workflows.length, applies_to: [], steps: [] } : null);
  }, [selected, config.workflows, config.task_types.length]);
  if (!config.task_types.length) return <Panel title={isAr ? 'مسارات العمل' : 'Workflows'}><Empty>{isAr ? 'أنشئ نوع مهمة أولاً.' : 'Create a task type first.'}</Empty></Panel>;
  if (!draft) return null;

  const people = config.members.filter((m) => m.status === 'active');
  const setStep = (i: number, patch: Partial<WorkflowStep>) => setDraft({ ...draft, steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const move = (i: number, d: -1 | 1) => { const s = [...draft.steps]; const [x] = s.splice(i, 1); s.splice(i + d, 0, x!); setDraft({ ...draft, steps: s.map((st) => ({ ...st, return_to_position: null })) }); };
  const assignLabel: Record<Assignment, string> = { automatic: isAr ? 'تلقائي (الأقل انشغالاً)' : 'Automatic (most free capacity)', specific: isAr ? 'شخص محدد' : 'Specific person', pool: isAr ? 'قائمة مفتوحة' : 'Open pool' };
  const submit = async () => {
    const ok = await save('workflow_save', {
      id: draft.id || null, key: draft.key || slug(draft.name_en), name_en: draft.name_en, name_ar: draft.name_ar, is_default: draft.is_default, applies_to: draft.applies_to,
      steps: draft.steps.map((s) => ({ ...s })),
    });
    if (ok && !draft.id) setSelected(config.workflows[0]?.id ?? 'new');
  };

  return (
    <Panel title={isAr ? 'مسارات العمل' : 'Workflows'}
      hint={isAr ? 'كل خطوة تحدد من ينفذها وكيف تُسند. المحتوى الجاري يحتفظ بمهامه؛ التعديل يطبق على الجديد فقط.' : 'Each step sets who does it and how it is handed out. Work in progress keeps its tasks; edits apply to new items only.'}
      actions={<div className="flex gap-2">
        <WsSelect label={isAr ? 'اختر المسار' : 'Choose workflow'} value={selected} onChange={(e) => setSelected(e.target.value)} hideLabel>
          {config.workflows.map((w) => <option key={w.id} value={w.id}>{nameOf(isAr, w)}{w.is_default ? ` (${isAr ? 'افتراضي' : 'default'})` : ''}</option>)}
          {canManage && <option value="new">{isAr ? '+ مسار جديد' : '+ New workflow'}</option>}
        </WsSelect>
      </div>}>
      <div className="grid sm:grid-cols-3 gap-3 mb-4 items-end">
        <Field label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'}><input className={inputClass} value={draft.name_en} disabled={!canManage} onChange={(e) => setDraft({ ...draft, name_en: e.target.value })} /></Field>
        <Field label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'}><input className={inputClass} dir="rtl" value={draft.name_ar} disabled={!canManage} onChange={(e) => setDraft({ ...draft, name_ar: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-base"><input type="checkbox" checked={draft.is_default} disabled={!canManage} onChange={(e) => setDraft({ ...draft, is_default: e.target.checked })} />{isAr ? 'المسار الافتراضي' : 'Default workflow'}</label>
      </div>
      <ol className="grid gap-2">
        {draft.steps.map((s, i) => {
          const tt = config.task_types.find((t) => t.id === s.task_type_id);
          const optional = tt?.kind === 'approval';
          return (
            <li key={i} className={`border rounded-xl p-3 ${s.enabled ? 'border-sand' : 'border-dashed border-sand/70 bg-sand/10'}`}>
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <span className="w-6 h-6 rounded-full bg-chocolate text-white text-sm font-bold flex items-center justify-center">{i + 1}</span>
                <WsSelect label={isAr ? 'نوع المهمة' : 'Task type'} value={s.task_type_id} disabled={!canManage} onChange={(e) => setStep(i, { task_type_id: e.target.value })} hideLabel>
                  {config.task_types.map((t) => <option key={t.id} value={t.id}>{nameOf(isAr, t)}</option>)}
                </WsSelect>
                <label className="flex items-center gap-1.5 text-base"><input type="checkbox" checked={s.enabled} disabled={!canManage} onChange={(e) => setStep(i, { enabled: e.target.checked })} />{optional ? (isAr ? 'مفعلة' : 'On') : (isAr ? 'مفعلة' : 'Enabled')}</label>
                {canManage && <span className="ms-auto flex gap-1">
                  <Button tone="secondary" disabled={i === 0} label={isAr ? 'أعلى' : 'Move up'} onClick={() => move(i, -1)}><ArrowUp size={14} /></Button>
                  <Button tone="secondary" disabled={i === draft.steps.length - 1} label={isAr ? 'أسفل' : 'Move down'} onClick={() => move(i, 1)}><ArrowDown size={14} /></Button>
                  <Button tone="danger" label={isAr ? 'حذف الخطوة' : 'Remove step'} onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i).map((st) => ({ ...st, return_to_position: null })) })}><Trash2 size={14} /></Button>
                </span>}
              </div>
              <div className="grid sm:grid-cols-4 gap-2">
                <WsSelect label={isAr ? 'المسؤول' : 'Responsible role'} value={s.responsible_role_id ?? ''} disabled={!canManage} onChange={(e) => setStep(i, { responsible_role_id: e.target.value || null })}>
                    <option value="">{isAr ? 'حسب نوع المهمة' : 'From task type'}</option>
                    {config.roles.map((r) => <option key={r.id} value={r.id}>{nameOf(isAr, r)}</option>)}
                  </WsSelect>
                <WsSelect label={isAr ? 'الإسناد' : 'Assignment'} value={s.assignment} disabled={!canManage} onChange={(e) => setStep(i, { assignment: e.target.value as Assignment })}>
                    {(Object.keys(assignLabel) as Assignment[]).map((a) => <option key={a} value={a}>{assignLabel[a]}</option>)}
                  </WsSelect>
                {s.assignment === 'specific' ? (
                  <WsSelect label={isAr ? 'الشخص' : 'Person'} value={s.specific_user_id ?? ''} disabled={!canManage} onChange={(e) => setStep(i, { specific_user_id: e.target.value || null })}>
                      <option value="">{isAr ? 'اختر…' : 'Choose…'}</option>
                      {people.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(isAr, m)}</option>)}
                    </WsSelect>
                ) : (
                  <Field label={isAr ? 'المدة (اتركها للافتراضي)' : 'Duration (blank = default)'}>
                    <input type="number" min={0.25} step={0.25} className={inputClass} placeholder={tt ? `${tt.duration_value} ${tt.duration_unit}` : ''} value={s.duration_value ?? ''} disabled={!canManage}
                      onChange={(e) => setStep(i, { duration_value: e.target.value ? Number(e.target.value) : null, duration_unit: e.target.value ? (s.duration_unit ?? tt?.duration_unit ?? 'days') : null })} />
                  </Field>
                )}
                {tt?.kind === 'approval' ? (
                  <WsSelect label={isAr ? '«طلب تعديل» يعيد إلى' : '"Request changes" returns to'} value={s.return_to_position ?? ''} disabled={!canManage} onChange={(e) => setStep(i, { return_to_position: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">{isAr ? 'خطوة العمل السابقة' : 'Previous work step'}</option>
                      {draft.steps.slice(0, i).map((p, j) => <option key={j} value={j + 1}>{j + 1}. {nameOf(isAr, config.task_types.find((t) => t.id === p.task_type_id))}</option>)}
                    </WsSelect>
                ) : <div />}
              </div>
            </li>
          );
        })}
      </ol>
      {canManage && (
        <div className="flex justify-between gap-2 mt-4">
          <Button tone="secondary" onClick={() => setDraft({ ...draft, steps: [...draft.steps, emptyStep(config.task_types[0]!.id)] })}><Plus size={15} />{isAr ? 'إضافة خطوة' : 'Add step'}</Button>
          <div className="flex gap-2">
            {draft.id && <Button tone="danger" disabled={busy} label={isAr ? 'حذف المسار' : 'Delete workflow'} onClick={() => setPendingDelete(draft)}><Trash2 size={15} /></Button>}
            <Button disabled={busy || !draft.name_en.trim() || !draft.steps.length} onClick={() => void submit()}><Save size={15} />{isAr ? 'حفظ المسار' : 'Save workflow'}</Button>
          </div>
        </div>
      )}
      <ConfirmAction open={pendingDelete !== null} onClose={() => setPendingDelete(null)}
        title={isAr ? 'حذف المسار' : 'Delete workflow'}
        consequence={isAr ? 'سيُحذف مسار العمل. لا يمكن التراجع عن هذا الحذف.' : 'This workflow will be deleted. This deletion cannot be undone.'}
        actionLabel={isAr ? 'حذف المسار' : 'Delete workflow'}
        typeToConfirm={pendingDelete ? nameOf(isAr, pendingDelete) : undefined}
        onConfirm={async () => {
          if (!pendingDelete) return;
          if (!await save('workflow_delete', { id: pendingDelete.id })) {
            throw new UserFacingError(isAr ? 'لم يُحذف المسار. حاول مرة أخرى.' : 'The workflow was not deleted. Try again.');
          }
          setSelected(config.workflows.find((w) => w.id !== pendingDelete.id)?.id ?? 'new');
        }} />
    </Panel>
  );
}
