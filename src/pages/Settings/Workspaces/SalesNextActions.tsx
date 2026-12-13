/**
 * Sales → Task types & workflows: the outcomes of each follow-up type and
 * what happens next (Level Zero, Phase 3), the Sales timings, and the catalog
 * versions. The database validates, versions and audits every save
 * (app_sales_catalog_save); this screen only edits the live catalog.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { History, RotateCcw, Save, Undo2 } from 'lucide-react';
import { choiceLabel, getOutcome } from '@/lib/salesProcess/outcomes';
import { channelLabel } from '@/lib/salesProcess/config';
import { stageWords } from '@/lib/salesProcess/lostReasons';
import type { DelayUnit, FollowUpOutcomeConfig, FollowUpTypeConfig, NextActionPreview, OutcomeWaiting, SalesProcessConfig } from '@/lib/salesProcess/types';
import {
  DELAY_UNITS, actionDelay, describeDelay, listCatalogVersions, loadSalesCatalog, outcomeProblem, restoreCatalogVersion,
  saveSalesCatalog, saveSalesTiming, unitLabel, withDelay, type CatalogVersion, type SalesCatalogState, type SalesPolicyConfig,
} from '@/lib/levelZero/nextAction';
import { Button, Field, Panel, inputClass, useIsAr } from './ui';
import {
  AppointmentRemindersPanel, CheckpointsPanel, HeldMessagesPanel, NextPicker, SequencesPanel, VariantsEditor, applyNext, nextValue, seqName,
} from './SalesJourneyPanels';
import { settingsFailureMessage, WsSelect, WsTime } from './WorkspaceStandard';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';

const REQUIRE_LABEL: Record<string, [string, string]> = {
  actual_datetime: ['Completion time', 'وقت الإكمال'], appointment_id: ['Appointment', 'الموعد'], appointment_created: ['New appointment', 'موعد جديد'],
  visit: ['Visit', 'الزيارة'], reschedule_contact_date: ['Recontact date', 'موعد إعادة التواصل'], new_appointment_datetime: ['New appointment time', 'وقت الموعد الجديد'],
  lost_reason: ['Lost reason', 'سبب الخسارة'], outcome_notes: ['Notes', 'ملاحظات'], client_request_ready: ['Client preferences', 'تفضيلات العميل'],
  reservation_id: ['Requested reservation', 'طلب الحجز'],
};
const WAITING: Array<{ value: OutcomeWaiting; en: string; ar: string }> = [
  { value: 'appointment', en: 'The appointment', ar: 'الموعد' },
  { value: 'existing_work', en: 'The client’s other open work', ar: 'مهام العميل الأخرى المفتوحة' },
  { value: 'customer_reply', en: 'The customer’s reply', ar: 'رد العميل' },
];
const typeLabel = (isAr: boolean, t: FollowUpTypeConfig | undefined, key?: string) => (t ? (isAr ? t.label_ar : t.label_en) : key ?? '');

export default function SalesNextActions({ selectedType, onSelectType, onTypes }: {
  selectedType: string | null; onSelectType: (key: string) => void; onTypes?: (keys: string[]) => void;
}) {
  const isAr = useIsAr();
  const [state, setState] = useState<SalesCatalogState | null>(null);
  const [draft, setDraft] = useState<SalesProcessConfig | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const adopt = useCallback((s: SalesCatalogState) => { setState(s); setDraft(structuredClone(s.catalog)); }, []);
  useEffect(() => { loadSalesCatalog(true).then(adopt).catch((e) => setError(String(e instanceof Error ? e.message : e))); }, [adopt]);
  useEffect(() => { if (state) onTypes?.(state.catalog.followup_types.map((t) => t.type)); }, [state, onTypes]);
  const dirty = useMemo(() => !!state && !!draft && JSON.stringify(state.catalog) !== JSON.stringify(draft), [state, draft]);

  if (error && !state) return <Panel title={isAr ? 'النتائج والإجراء التالي' : 'Outcomes & next actions'}><p role="alert" className="text-sm text-red-600">{error}</p></Panel>;
  if (!state || !draft) return <Panel title={isAr ? 'النتائج والإجراء التالي' : 'Outcomes & next actions'}><p role="status" className="text-sm text-(--standard-earth)">{isAr ? 'جارٍ تحميل الدليل…' : 'Loading the catalog…'}</p></Panel>;

  const types = draft.followup_types;
  const current = types.find((t) => t.type === selectedType) ?? types[0]!;
  const canManage = state.can_manage;
  const patchType = (fn: (t: FollowUpTypeConfig) => FollowUpTypeConfig) => {
    setNotice('');
    setDraft({ ...draft, followup_types: draft.followup_types.map((t) => (t.type === current.type ? fn(structuredClone(t)) : t)) });
  };
  const patchOutcome = (value: string, fn: (o: FollowUpOutcomeConfig) => FollowUpOutcomeConfig) =>
    patchType((t) => ({ ...t, allowed_outcomes: t.allowed_outcomes.map((o) => (o.value === value ? fn(o) : o)) }));
  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const out = await saveSalesCatalog(draft, note.trim());
      adopt(out); setNote('');
      setNotice(isAr ? `تم الحفظ (الإصدار ${out.saved_version}). يطبق على المهام الجديدة فوراً.` : `Saved as version ${out.saved_version}. New tasks use it at once.`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const problems = current.allowed_outcomes.map((o) => outcomeProblem(o, isAr)).filter(Boolean);
  const patchCatalog = (fn: (c: SalesProcessConfig) => SalesProcessConfig) => { setNotice(''); setDraft(fn(structuredClone(draft))); };
  // One save bar for the outcomes and the journey panels below (same catalog).
  const saveBar = canManage ? (
    <div className="flex flex-wrap items-end justify-end gap-2 mt-4 border-t border-sand/40 pt-4">
      <Field label={isAr ? 'سبب التعديل (يظهر في السجل)' : 'Why (shown in the history)'}>
        <input className={`${inputClass} sm:w-80`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={isAr ? 'مثال: متابعة واتساب بعد 3 أيام' : 'e.g. WhatsApp after 3 days'} />
      </Field>
      <Button tone="secondary" disabled={!dirty || busy} onClick={() => { setDraft(structuredClone(state.catalog)); setError(''); }}><Undo2 size={15} />{isAr ? 'تراجع' : 'Discard'}</Button>
      <Button disabled={!dirty || busy} onClick={() => void save()}><Save size={15} />{busy ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ الدليل' : 'Save catalog')}</Button>
    </div>
  ) : null;
  const messages = (
    <>
      {error && <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mt-4 whitespace-pre-wrap">{error.replace(/; /g, '\n')}</p>}
      {notice && <p role="status" className="text-sm text-(--standard-earth) mt-4">{notice}</p>}
    </>
  );

  return (
    <>
      <Panel title={isAr ? 'النتائج والإجراء التالي' : 'Outcomes & next actions'}
        hint={isAr
          ? 'لكل نوع متابعة: نتائجه، والحقول المطلوبة، وأثرها على العميل، وما يحدث بعدها. التوقيت يُحسب داخل دوام المسؤول. الحفظ يُنشئ إصداراً يمكن الرجوع إليه.'
          : 'For each follow-up type: its outcomes, required fields, the effect on the client and what happens next. Timing is resolved inside the assignee’s shifts. Every save is a version you can restore.'}>
        <div className="mb-3 sm:max-w-sm">
          <WsSelect label={isAr ? 'نوع المتابعة' : 'Follow-up type'} value={current.type} onChange={(e) => onSelectType(e.target.value)}>
              {types.map((t) => <option key={t.type} value={t.type}>{typeLabel(isAr, t)}</option>)}
            </WsSelect>
        </div>
        {!canManage && <p className="text-sm text-(--standard-earth) mb-3">{isAr ? 'عرض فقط — يلزم «إدارة إعدادات المساحة» للتعديل.' : 'View only — editing needs “Manage workspace settings”.'}</p>}
        <p className="text-sm text-(--standard-earth) mb-3">
          {isAr ? 'القناة: ' : 'Channel: '}<strong>{channelLabel(current.primary_channel, isAr)}</strong>
          {current.keep_due && <span className="ms-2 text-indigo-700">{isAr ? '· الموعد وعد للعميل ولا يُنقل' : '· the time is a promise and never moves'}</span>}
          {!state.task_types.find((t) => t.key === current.type)?.active && <span className="ms-2 text-red-600">{isAr ? '· نوع المهمة غير مفعل' : '· task type is not active'}</span>}
        </p>
        <ul className="grid gap-2.5">
          {current.allowed_outcomes.map((o) => (
            <OutcomeRow key={o.value} outcome={o} catalog={draft} state={state} isAr={isAr} canManage={canManage}
              onChange={(fn) => patchOutcome(o.value, fn)} />
          ))}
        </ul>
        {!!current.system_outcomes?.length && (
          <p className="text-sm text-(--standard-earth) mt-3">
            {isAr ? 'نتائج يسجلها النظام: ' : 'Recorded by the engine: '}
            {current.system_outcomes.map((o) => `${o.value} → ${typeLabel(isAr, types.find((t) => t.type === o.next_action_preview?.create_followup_type), o.next_action_preview?.create_followup_type)}`
              + (o.max_attempts ? ` (${isAr ? 'حتى' : 'up to'} ${o.max_attempts}, ${isAr ? 'ثم' : 'then'} ${typeLabel(isAr, types.find((t) => t.type === o.on_max_attempts?.next_action?.create_followup_type), o.on_max_attempts?.next_action?.create_followup_type)})` : '')).join(' · ')}
          </p>
        )}
        {problems.length > 0 && <p role="alert" className="text-sm text-red-600 mt-3">{problems[0]}</p>}
        {messages}
        {saveBar}
      </Panel>
      <SequencesPanel catalog={draft} patch={patchCatalog} isAr={isAr} canManage={canManage} saveBar={<>{messages}{saveBar}</>} />
      <AppointmentRemindersPanel catalog={draft} patch={patchCatalog} isAr={isAr} canManage={canManage} defaultTime={state.config.default_contact_time} saveBar={<>{messages}{saveBar}</>} />
      <CheckpointsPanel catalog={draft} patch={patchCatalog} isAr={isAr} canManage={canManage} saveBar={<>{messages}{saveBar}</>} />
      <Milestones catalog={draft} isAr={isAr} config={state.config} />
      <Timings state={state} isAr={isAr} onSaved={adopt} />
      {canManage && <Versions state={state} isAr={isAr} onRestored={adopt} />}
      {canManage && <HeldMessagesPanel isAr={isAr} />}
    </>
  );
}

function OutcomeRow({ outcome: o, catalog, state, isAr, canManage, onChange }: {
  outcome: FollowUpOutcomeConfig; catalog: SalesProcessConfig; state: SalesCatalogState; isAr: boolean; canManage: boolean;
  onChange: (fn: (o: FollowUpOutcomeConfig) => FollowUpOutcomeConfig) => void;
}) {
  const label = getOutcome(o.value);
  const na: NextActionPreview = o.next_action_preview ?? { kind: 'none' };
  const types = catalog.followup_types;
  const problem = outcomeProblem(o, isAr);
  const requires = Object.entries(o.requires ?? {}).filter(([, v]) => v).map(([k]) => REQUIRE_LABEL[k]?.[isAr ? 1 : 0] ?? k);
  const effect = [o.client_update_preview?.stage && `${isAr ? 'المرحلة' : 'Stage'}: ${stageWords(catalog, o.client_update_preview, isAr ? 'ar' : 'en')}`,
    o.client_update_preview?.status && (isAr ? `الحالة: ${o.client_update_preview.status}` : `Status: ${o.client_update_preview.status}`)].filter(Boolean).join(' · ');
  const setAction = (fn: (a: NextActionPreview) => NextActionPreview) => onChange((x) => ({ ...x, next_action_preview: fn(x.next_action_preview ?? { kind: 'none' }) }));
  const setType = (key: string) => onChange((x) => {
    const a = applyNext({ ...(x.next_action_preview ?? { kind: 'none' }) } as NextActionPreview, key);
    if (!key) return { ...x, next_action_preview: a };
    const { waiting: _w, ...rest } = x; void _w;
    return { ...rest, next_action_preview: a };
  });
  const startsSequence = na.kind === 'start_sequence';
  const roleOptions = [{ value: 'owner', label: isAr ? 'مالك العميل' : 'Client owner' }, { value: 'responder', label: isAr ? 'من أكمل المهمة' : 'Whoever completed it' },
    ...state.roles.map((r) => ({ value: `role:${r.key}`, label: (isAr ? 'دور: ' : 'Role: ') + (isAr ? r.name_ar : r.name_en) }))];
  const dis = !canManage;
  return (
    <li className={`border rounded-xl p-3 ${problem ? 'border-red-300 bg-red-50/40' : 'border-sand/70'}`}>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <strong className="text-sm text-chocolate">{label ? (isAr ? label.label_ar : label.label_en) : o.value}</strong>
        <code className="text-sm text-(--standard-earth)">{o.value}</code>
        {o.is_terminal && <span className="text-sm font-bold rounded-full bg-chocolate text-white px-2 py-0.5">{isAr ? 'نهائية' : 'Closing'}</span>}
        <label className="flex items-center gap-1 text-base text-(--standard-earth) ms-auto">
          <input type="checkbox" disabled={!canManage} checked={!!o.secondary} onChange={(e) => onChange((x) => { const y = { ...x }; if (e.target.checked) y.secondary = true; else delete y.secondary; return y; })} />
          {isAr ? 'تحت «نتائج أخرى»' : 'Under “More outcomes”'}
        </label>
        {effect && <span className="text-sm text-(--standard-earth)">{effect}</span>}
      </div>
      {requires.length > 0 && <p className="text-sm text-(--standard-earth) mb-2">{isAr ? 'مطلوب: ' : 'Requires: '}{requires.join('، ')}</p>}
      {o.choice && (
        <p className="text-sm text-(--standard-earth) mb-2" data-testid="outcome-choice">
          {isAr ? 'اختيار مع النتيجة' : 'Choice with the outcome'} (<code>{o.choice.field}</code>{o.choice.required ? (isAr ? '، مطلوب' : ', required') : ''}): {o.choice.options.map((x) => choiceLabel(x, isAr)).join(' · ')}
          <span className="block text-(--standard-earth)">{isAr ? 'الاستثناءات أدناه تختار الإجراء التالي حسب هذا الاختيار.' : 'The exceptions below pick the next action from this choice.'}</span>
        </p>
      )}
      {o.is_terminal ? (
        <p className="text-sm text-(--standard-earth)">{isAr ? 'تُغلق كل مهام العميل المفتوحة؛ لا إجراء تالٍ.' : 'Closes every open task of the client; no next action.'}</p>
      ) : na.kind === 'book_appointment' ? (
        <p className="text-sm text-(--standard-earth)">{isAr ? 'تحجز موعداً؛ تأكيدات الموعد تأتي من «أحداث السجلات» أدناه.' : 'Books an appointment; its confirmations come from the record events below.'}</p>
      ) : (
        <div className="grid sm:grid-cols-6 gap-2 items-end">
          <Field label={isAr ? 'الإجراء التالي' : 'Next'}>
            <NextPicker catalog={catalog} isAr={isAr} disabled={dis} value={nextValue(na)} onChange={setType} ariaLabel={isAr ? 'الإجراء التالي' : 'Next'} />
          </Field>
          {startsSequence ? (
            <p className="sm:col-span-3 text-sm text-(--standard-earth)">{isAr ? 'تبدأ سلسلة المتابعة؛ خطواتها في «سلاسل المتابعة» أدناه.' : 'Starts the sequence; its steps are in “Sequences” below.'}</p>
          ) : na.create_followup_type ? (na.use_field && !na.delay ? (
            <p className="sm:col-span-3 text-sm text-(--standard-earth)">{isAr ? 'الموعد يحدده الموظف عند الإكمال.' : 'The employee picks the time when completing.'}</p>
          ) : (
            <DelayFields action={na} isAr={isAr} disabled={dis} defaultTime={state.config.default_contact_time} onChange={(a) => setAction(() => a)} />
          )) : (
            <WsSelect label={isAr ? 'ينتظر' : 'Waits on'} disabled={dis} value={o.waiting ?? ''} onChange={(e) => onChange((x) => { const y = { ...x }; if (e.target.value) y.waiting = e.target.value as OutcomeWaiting; else delete y.waiting; return y; })}>
                <option value="">{isAr ? '— اختر —' : '— choose —'}</option>
                {WAITING.map((w) => <option key={w.value} value={w.value}>{isAr ? w.ar : w.en}</option>)}
              </WsSelect>
          )}
          {na.create_followup_type && (
            <>
              <WsSelect label={isAr ? 'المسؤول' : 'Assigned to'} disabled={dis} value={na.assignee ?? 'owner'} onChange={(e) => setAction((a) => ({ ...a, assignee: e.target.value as NextActionPreview['assignee'] }))}>
                  {roleOptions.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </WsSelect>
              <WsSelect label={isAr ? 'الأولوية' : 'Priority'} disabled={dis} value={na.priority ?? ''} onChange={(e) => setAction((a) => { const b = { ...a }; if (e.target.value) b.priority = e.target.value as 'low' | 'normal' | 'high'; else delete b.priority; return b; })}>
                  <option value="">{isAr ? 'عادية' : 'Default'}</option><option value="high">{isAr ? 'عالية' : 'High'}</option><option value="low">{isAr ? 'منخفضة' : 'Low'}</option>
                </WsSelect>
            </>
          )}
        </div>
      )}
      {!o.is_terminal && (na.create_followup_type || startsSequence) && (
        <p className="text-sm text-(--standard-earth) mt-2">
          {isAr ? 'التالي: ' : 'Next: '}{startsSequence ? `${isAr ? 'سلسلة' : 'sequence'} «${seqName(catalog, isAr, na.sequence)}»` : `${typeLabel(isAr, types.find((t) => t.type === na.create_followup_type), na.create_followup_type)} ${describeDelay(na, isAr, state.config.default_contact_time)}`}
        </p>
      )}
      {!o.is_terminal && na.kind !== 'book_appointment' && (na.create_followup_type || startsSequence || (na.variants?.length ?? 0) > 0) && (
        <VariantsEditor action={na} catalog={catalog} state={state} isAr={isAr} disabled={dis} onChange={(a) => onChange((x) => ({ ...x, next_action_preview: a }))} />
      )}
      {!o.is_terminal && na.kind !== 'book_appointment' && (
        <div className="grid sm:grid-cols-6 gap-2 items-end mt-2">
          <Field label={isAr ? 'أقصى محاولات متتالية' : 'Max attempts in a row'}>
            <input type="number" min={1} max={50} className={inputClass} disabled={dis} value={o.max_attempts ?? ''} placeholder={isAr ? 'بلا حد' : 'No cap'}
              onChange={(e) => onChange((x) => {
                const y = { ...x };
                if (!e.target.value) { delete y.max_attempts; delete y.on_max_attempts; return y; }
                y.max_attempts = Number(e.target.value);
                // The client must keep a next action at the cap: the screen and the
                // database flag it until one is chosen.
                y.on_max_attempts = y.on_max_attempts ?? { next_action: null };
                return y;
              })} />
          </Field>
          {o.max_attempts ? (
            <>
              <Field label={isAr ? 'عند الحد: الإجراء التالي' : 'At the cap: next'}>
                <NextPicker catalog={catalog} isAr={isAr} disabled={dis} value={nextValue(o.on_max_attempts?.next_action)}
                  onChange={(v) => onChange((x) => ({ ...x, on_max_attempts: { ...x.on_max_attempts, next_action: v ? applyNext({ ...(x.on_max_attempts?.next_action ?? { kind: 'create_followup', delay: actionDelay(x.next_action_preview) }) } as NextActionPreview, v) : null } }))} />
              </Field>
              {o.on_max_attempts?.next_action?.create_followup_type && o.on_max_attempts.next_action.kind !== 'start_sequence' && (
                <DelayFields action={o.on_max_attempts.next_action} isAr={isAr} disabled={dis} defaultTime={state.config.default_contact_time}
                  onChange={(a) => onChange((x) => ({ ...x, on_max_attempts: { ...x.on_max_attempts, next_action: a } }))} />
              )}
              {o.on_max_attempts?.status && <p className="sm:col-span-2 text-sm text-(--standard-earth)">{isAr ? 'الحالة عند الحد: ' : 'Status at the cap: '}{o.on_max_attempts.status}</p>}
            </>
          ) : null}
        </div>
      )}
      {problem && <p role="alert" className="text-sm text-red-600 mt-2">{problem}</p>}
    </li>
  );
}

function DelayFields({ action, isAr, disabled, defaultTime, onChange }: {
  action: NextActionPreview; isAr: boolean; disabled: boolean; defaultTime: string; onChange: (a: NextActionPreview) => void;
}) {
  const d = actionDelay(action);
  const timed = d.unit === 'days' || d.unit === 'at_time';
  return (
    <>
      <Field label={isAr ? 'بعد' : 'After'}>
        <input type="number" className={inputClass} disabled={disabled || d.unit === 'next_open' || d.unit === 'next_period'} min={0}
          max={d.unit === 'minutes' ? 1440 : d.unit === 'hours' ? 168 : 365} value={d.value}
          onChange={(e) => onChange(withDelay(action, { value: Number(e.target.value || 0), unit: d.unit }, action.at_time))} />
      </Field>
      <WsSelect label={isAr ? 'الوحدة' : 'Unit'} disabled={disabled} value={d.unit}
          onChange={(e) => { const unit = e.target.value as DelayUnit; onChange(withDelay(action, { value: unit === 'next_open' || unit === 'next_period' ? 0 : d.value, unit }, unit === 'days' || unit === 'at_time' ? action.at_time : null)); }}>
          {DELAY_UNITS.map((u) => <option key={u} value={u}>{unitLabel(u, isAr)}</option>)}
        </WsSelect>
      {timed && (
        <WsTime label={isAr ? 'الساعة' : 'At'} disabled={disabled} value={action.at_time ?? ''} placeholder={defaultTime}
            onChange={(e) => onChange(withDelay(action, d, e.target.value || null))}  clearable />
      )}
    </>
  );
}

function Milestones({ catalog, isAr, config }: { catalog: SalesProcessConfig; isAr: boolean; config: SalesPolicyConfig }) {
  const entries = Object.entries(catalog.milestones ?? {});
  if (!entries.length) return null;
  const label = (key?: string) => { const t = catalog.followup_types.find((x) => x.type === key); return t ? (isAr ? t.label_ar : t.label_en) : key ?? ''; };
  return (
    <Panel title={isAr ? 'أحداث السجلات' : 'Record events'}
      hint={isAr ? 'ما يُلغى وما يُنشأ عند حجز موعد أو تسجيل زيارة أو عرض أو حجز أو تمويل أو إفراغ أو رد العميل. تُعدّل ضمن الدليل نفسه.' : 'What is cancelled and created when an appointment, visit, offer, reservation, financing, transfer or customer reply happens. Part of the same catalog.'}>
      <ul className="divide-y divide-sand/40 text-sm">
        {entries.map(([key, m]) => (
          <li key={key} className="py-2 grid sm:grid-cols-3 gap-2">
            <strong className="text-charcoal">{isAr ? m.label_ar : m.label_en}</strong>
            <span className="text-(--standard-earth)">{isAr ? 'يلغي: ' : 'Cancels: '}{m.supersedes === 'all' ? (isAr ? 'كل المهام المفتوحة' : 'every open task') : (m.supersedes ?? []).map(label).join('، ') || '—'}</span>
            <span className="text-(--standard-earth)">{isAr ? 'ينشئ: ' : 'Creates: '}{(m.creates ?? []).map((c) => `${label(c.type)} ${describeDelay(c, isAr, config.default_contact_time)}`).join('، ') || '—'}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const NUMBER_FIELDS: Array<{ key: keyof SalesPolicyConfig; en: string; ar: string; min: number; max: number }> = [
  { key: 'hot_lead_minutes', en: 'First-contact target (minutes)', ar: 'هدف التواصل الأول (دقائق)', min: 1, max: 120 },
  { key: 'whatsapp_wait_hours', en: 'WhatsApp first wait (hours)', ar: 'انتظار واتساب الأول (ساعات)', min: 1, max: 168 },
  { key: 'whatsapp_escalation_days', en: 'WhatsApp escalation (days)', ar: 'تصعيد واتساب (أيام)', min: 2, max: 30 },
  // Level Zero phase 4: minutes (default 120); the legacy no_show_hours key is kept but unused.
  { key: 'no_show_grace_minutes', en: 'No-show after the appointment (minutes)', ar: 'عدم الحضور بعد الموعد (دقائق)', min: 10, max: 10080 },
  { key: 'backstop_grace_minutes', en: 'No-next-action grace (minutes)', ar: 'مهلة العميل بلا إجراء تالٍ (دقائق)', min: 5, max: 1440 },
  { key: 'backstop_max_per_tick', en: 'Backstop tasks per run (max)', ar: 'أقصى مهام احتياطية في كل دورة', min: 1, max: 500 },
  { key: 'overdue_notify_assignee_minutes', en: 'Overdue: tell the assignee after (minutes)', ar: 'تأخر: تنبيه المسؤول بعد (دقائق)', min: 0, max: 1440 },
  { key: 'overdue_escalate_minutes', en: 'Overdue: tell the supervisor after (minutes)', ar: 'تأخر: تنبيه المشرف بعد (دقائق)', min: 1, max: 10080 },
];

function Timings({ state, isAr, onSaved }: { state: SalesCatalogState; isAr: boolean; onSaved: (s: SalesCatalogState) => void }) {
  const [draft, setDraft] = useState<SalesPolicyConfig>(state.config);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(state.config), [state.config]);
  const types = state.catalog.followup_types;
  const dis = !state.can_manage;
  const set = (patch: Partial<SalesPolicyConfig>) => { setNotice(''); setDraft({ ...draft, ...patch }); };
  const toggle = (key: 'live_response_types' | 'live_response_new_only', type: string, on: boolean) =>
    set({ [key]: on ? [...draft[key], type] : draft[key].filter((x) => x !== type), ...(key === 'live_response_types' && !on ? { live_response_new_only: draft.live_response_new_only.filter((x) => x !== type) } : {}) });
  const save = async () => {
    setBusy(true); setError('');
    try {
      const { after_visit_attempt_cap: _cap, ...rest } = draft; void _cap;
      onSaved(await saveSalesTiming(rest));
      setNotice(isAr ? 'تم حفظ التوقيتات.' : 'Timings saved.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Panel title={isAr ? 'توقيتات المبيعات والاستثناءات' : 'Sales timings & exceptions'}
      hint={isAr ? 'نُقلت من صفحة إعدادات المبيعات. حد عدم الرد بعد الزيارة أصبح «أقصى محاولات» في النتائج أعلاه.' : 'Moved here from the Sales settings page. The after-visit no-answer cap is now “Max attempts” on the outcome above.'}
      actions={state.can_manage ? <Button disabled={busy} onClick={() => void save()}><Save size={15} />{isAr ? 'حفظ التوقيتات' : 'Save timings'}</Button> : undefined}>
      <div className="grid sm:grid-cols-3 gap-3">
        {NUMBER_FIELDS.map((f) => (
          <Field key={f.key} label={isAr ? f.ar : f.en}>
            <input type="number" min={f.min} max={f.max} className={inputClass} disabled={dis} value={Number(draft[f.key])} onChange={(e) => set({ [f.key]: Number(e.target.value) } as Partial<SalesPolicyConfig>)} />
          </Field>
        ))}
        <WsTime label={isAr ? 'وقت التواصل الافتراضي' : 'Default contact time'} disabled={dis} value={draft.default_contact_time} onChange={(e) => set({ default_contact_time: e.target.value })}  />
        <WsSelect label={isAr ? 'مشروع غير معروف' : 'Unknown project'} disabled={dis} value={draft.unknown_project} onChange={(e) => set({ unknown_project: e.target.value as SalesPolicyConfig['unknown_project'] })}>
            <option value="any_available">{isAr ? 'أي وكيل متاح' : 'Any available agent'}</option><option value="manager_queue">{isAr ? 'قائمة مراجعة المدير' : 'Manager exception queue'}</option>
          </WsSelect>
        <WsSelect label={isAr ? 'تغطية من بلا وردية' : 'Coverage for people without a shift'} disabled={dis} value={draft.default_coverage} onChange={(e) => set({ default_coverage: e.target.value as SalesPolicyConfig['default_coverage'] })}>
            <option value="sales">{isAr ? 'المبيعات' : 'Sales'}</option><option value="customer_service">{isAr ? 'خدمة العملاء' : 'Customer service'}</option>
          </WsSelect>
        <WsSelect label={isAr ? 'مهمة الاحتياط' : 'Backstop task'} disabled={dis} value={draft.backstop_followup_type} onChange={(e) => set({ backstop_followup_type: e.target.value })}>
            {types.map((t) => <option key={t.type} value={t.type}>{typeLabel(isAr, t)}</option>)}
          </WsSelect>
        <WsSelect label={isAr ? 'مهمة الاحتياط بعد عدم الحضور' : 'Backstop task after a no-show'} disabled={dis} value={draft.backstop_no_show_type} onChange={(e) => set({ backstop_no_show_type: e.target.value })}>
            {types.map((t) => <option key={t.type} value={t.type}>{typeLabel(isAr, t)}</option>)}
          </WsSelect>
        <label className="flex items-center gap-2 text-base"><input type="checkbox" disabled={dis} checked={draft.backstop_enabled} onChange={(e) => set({ backstop_enabled: e.target.checked })} />{isAr ? 'إنشاء مهمة لكل عميل بلا إجراء تالٍ' : 'Create a task for every client without a next action'}</label>
        <label className="flex items-center gap-2 text-base"><input type="checkbox" disabled={dis} checked={draft.cancelled_tasks_count} onChange={(e) => set({ cancelled_tasks_count: e.target.checked })} />{isAr ? 'احتساب المهام الملغاة' : 'Cancelled tasks count'}</label>
      </div>
      <div className="mt-4">
        <p className="text-base font-bold text-(--standard-earth) mb-1.5">{isAr ? 'مهام الاستجابة الفورية (تذهب لمن على رأس الدوام)' : 'Live-response tasks (go to whoever is on shift)'}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {types.map((t) => {
            const on = draft.live_response_types.includes(t.type);
            return (
              <span key={t.type} className="flex items-center gap-2 text-sm">
                <label className="flex items-center gap-1.5"><input type="checkbox" disabled={dis} checked={on} onChange={(e) => toggle('live_response_types', t.type, e.target.checked)} />{typeLabel(isAr, t)}</label>
                {on && <label className="flex items-center gap-1 text-base text-(--standard-earth)"><input type="checkbox" disabled={dis} checked={draft.live_response_new_only.includes(t.type)} onChange={(e) => toggle('live_response_new_only', t.type, e.target.checked)} />{isAr ? 'للعملاء الجدد فقط' : 'new clients only'}</label>}
              </span>
            );
          })}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-red-600 mt-3">{error}</p>}
      {notice && <p role="status" className="text-sm text-(--standard-earth) mt-3">{notice}</p>}
    </Panel>
  );
}

function Versions({ state, isAr, onRestored }: { state: SalesCatalogState; isAr: boolean; onRestored: (s: SalesCatalogState) => void }) {
  const [versions, setVersions] = useState<CatalogVersion[] | null>(null);
  const [error, setError] = useState('');
  const [pendingRestore, setPendingRestore] = useState<CatalogVersion | null>(null);
  useEffect(() => { listCatalogVersions().then(setVersions).catch((e) => setError(String(e instanceof Error ? e.message : e))); }, [state.current_version]);
  const restore = async (v: CatalogVersion) => {
    setError('');
    try { onRestored(await restoreCatalogVersion(v.id, '')); }
    catch (reason) { throw new UserFacingError(settingsFailureMessage(reason, isAr, 'save')); }
  };
  return (
    <Panel title={isAr ? 'إصدارات الدليل' : 'Catalog versions'} hint={isAr ? 'كل حفظ إصدار. الاستعادة تتحقق من الدليل وتحفظه كإصدار جديد.' : 'Every save is a version. Restoring validates the catalog and saves it as a new version.'}>
      {error && <p role="alert" className="text-sm text-red-600 mb-2">{error}</p>}
      {!versions ? <p className="text-sm text-(--standard-earth)">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p> : (
        <ul className="divide-y divide-sand/40">
          {versions.map((v) => (
            <li key={v.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <History size={14} className="inline me-1.5 text-(--standard-earth)" />
                <strong>{isAr ? `الإصدار ${v.id}` : `Version ${v.id}`}</strong>
                {v.id === state.current_version && <span className="ms-2 text-sm text-(--standard-earth) font-bold">{isAr ? 'الحالي' : 'current'}</span>}
                <span className="ms-2 text-sm text-(--standard-earth)">{new Date(v.saved_at).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB')}{' · '}{(isAr ? v.saved_by_name_ar : v.saved_by_name_en) ?? (isAr ? 'النظام' : 'system')}</span>
                {v.note && <span className="block text-sm text-(--standard-earth) truncate">{v.note}</span>}
              </span>
              {v.id !== state.current_version && <Button tone="secondary" onClick={() => setPendingRestore(v)}><RotateCcw size={14} />{isAr ? 'استعادة' : 'Restore'}</Button>}
            </li>
          ))}
        </ul>
      )}
      <ConfirmAction open={pendingRestore !== null} onClose={() => setPendingRestore(null)}
        title={isAr ? `استعادة الإصدار ${pendingRestore?.id ?? ''}` : `Restore version ${pendingRestore?.id ?? ''}`}
        consequence={isAr ? 'سيُفحص الدليل ويُحفظ كإصدار جديد. تبقى الإصدارات السابقة في السجل.' : 'The catalog will be validated and saved as a new version. Earlier versions remain in the history.'}
        actionLabel={isAr ? 'استعادة الإصدار' : 'Restore version'}
        onConfirm={() => pendingRestore ? restore(pendingRestore) : undefined} />
    </Panel>
  );
}
