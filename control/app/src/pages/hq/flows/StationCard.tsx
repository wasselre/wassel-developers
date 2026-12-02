// One station of a flow, as in the trial pages: who does it and where, the business steps it covers, what it reads,
// its fields (need, where the value comes from, why), the screen idea, checks, what happens next, open questions, the
// comparison with the app and its tickets. Each part is edited in place, one editor at a time.
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { deleteFile, fileText } from '../../../data/dev';
import {
  APP_MARKS, EXECUTORS, NEEDS, ORIGINS, deleteField, deleteStation, openStationTicket, orderStations, saveField, saveStation, setMark,
  uploadStationFile, type AppMark, type Executor, type FlowField, type Need, type Origin, type Place, type Station,
} from '../../../data/flows';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink } from '../routes';
import { Busy, Choices, Notice, TextField, card, mainButton, outlineButton, quietButton } from '../ui';
import { ConfirmAction, FileButton, PickOne, useFileLinks, useT, ticketWords } from '../dev/devUi';
import { useFlowPage } from './flowContext';
import {
  ExecutorChip, FormError, MarkChip, NoteChip, ProposalChip, RowsEditor, ToggleChips, byId, executorWords, focusSoon, markWords, needWords, originWords,
  placeWords, useAutoFocus, useDraft, useEditor, useFlowRefusal,
} from './flowsUi';

/** A label beside its content, stacked on a phone (as the trial pages lay a station out). */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-4">
      <span className="pt-0.5 text-sm font-bold text-brand-earth">{label}</span>
      <div className="min-w-0 text-base leading-7">{children}</div>
    </div>
  );
}

export const stepLabel = (ref: { stepTitle?: string | null; processTitle?: string | null }, gone: string) =>
  ref.stepTitle ? `${ref.processTitle ? `${ref.processTitle} · ` : ''}${ref.stepTitle}` : gone;

export default function StationCard({ station, index, count }: { station: Station; index: number; count: number }) {
  const T = useT();
  const { language } = useHqText();
  const { source, flow, refresh, navigate } = useFlowPage();
  const refusal = useFlowRefusal();
  const home = `station-${station.id}`;
  const edit = useEditor(`station:${station.id}`, home);
  const newField = useEditor(`field-new:${station.id}`, home);
  const mark = useEditor(`mark:station:${station.id}`, home);
  const ticket = useEditor(`ticket:${station.id}`, home);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = (v: number) => formatNumber(v, language);
  const gone = T('(خطوة حُذفت من الخريطة)', '(step removed from the map)');
  const run = async (work: () => Promise<unknown>, focusAfter?: string) => {
    setBusy(true); setError(null);
    try {
      await work(); refresh();
      // The station moved or went: keep the keyboard where the person is (design rule A5).
      if (focusAfter) setTimeout(() => focusSoon(() => byId(focusAfter)), 150);
    } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  const move = (by: -1 | 1) => run(() => {
    const ids = flow.stations.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    return orderStations(source, flow.id, ids);
  }, home);
  const questions = flow.questions.filter((q) => station.questions.includes(q.number));
  const who = [station.role, station.executor !== 'system' && station.place ? T(...placeWords[station.place]) : null].filter(Boolean).join(' · ');
  return (
    <article id={`station-${station.id}`} tabIndex={-1} aria-labelledby={`station-${station.id}-title`} className={`${card} space-y-4 p-4 outline-none sm:p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={`station-${station.id}-title`} className="text-lg font-bold leading-7">
          <span className="me-2 text-brand-earth"><bdi>{n(station.number)}</bdi></span><bdi>{station.title}</bdi>
        </h3>
        <div className="flex flex-wrap items-center gap-2"><ExecutorChip executor={station.executor} />{who && <span className="text-sm text-brand-earth">{who}</span>}</div>
      </div>
      <FormError message={error} />

      {edit.isOpen ? <StationForm station={station} onDone={edit.close} /> : (
        <div className="space-y-3">
          {station.executor === 'system' && station.runsWhen && <Row label={T('متى', 'When')}>{station.runsWhen}</Row>}
          <Row label={T('يغطي', 'Covers')}>
            {station.covers.length === 0 ? <span className="text-brand-earth">{T('لا خطوات بعد.', 'No steps yet.')}</span> : (
              <ul className="flex flex-wrap gap-1.5">
                {station.covers.map((c, i) => c.removed ? (
                  <li key={`removed-${i}`}><NoteChip>{T('حُذفت من الخريطة: ', 'Removed from the map: ')}<bdi>{c.stepTitle}</bdi></NoteChip></li>
                ) : (
                  <li key={c.stepId ?? i} className={`rounded-lg border px-2 py-0.5 text-sm ${c.coverage === 'partial' ? 'border-dashed border-brand-earth/50' : 'border-brand-earth/20'} bg-brand-cream`}>
                    <bdi>{stepLabel(c, gone)}</bdi>{c.coverage === 'partial' && <span className="font-bold"> · {T('جزئياً', 'in part')}: <bdi>{c.part}</bdi></span>}
                  </li>
                ))}
              </ul>
            )}
          </Row>
          {station.reads.length > 0 && (
            <Row label={T('يقرأ من', 'Reads from')}>
              <ul className="space-y-1">
                {station.reads.map((r, i) => (
                  <li key={i}><bdi><span className="font-bold">{r.record}</span>{r.flowTitle && r.flowId !== flow.id && <span className="text-brand-earth"> ({r.flowTitle})</span>}{r.detail && `: ${r.detail}`}</bdi></li>
                ))}
              </ul>
            </Row>
          )}
          {station.whatHappens && <Row label={T('ماذا يحدث', 'What happens')}><p className="whitespace-pre-line"><bdi>{station.whatHappens}</bdi></p></Row>}
          <Fields station={station} />
          <ScreenIdea station={station} />
          {station.checks.length > 0 && (
            <Row label={T('التحقق', 'Checks')}>
              <ul className="space-y-1">
                {station.checks.map((_, i) => <CheckLine key={i} station={station} index={i} />)}
              </ul>
            </Row>
          )}
          {(station.thenStates.length > 0 || station.thenNote || station.notify) && (
            <Row label={T('بعدها', 'Then')}>
              <div className="space-y-1">
                {station.thenStates.length > 0 && <p>{station.thenStates.map((s, i) => <span key={s.id}>{i > 0 && '، '}<bdi>{s.record}</bdi>: «<bdi>{s.name}</bdi>»</span>)}</p>}
                {station.thenNote && <p><bdi>{station.thenNote}</bdi></p>}
                {station.notify && <p className="text-brand-earth">{T('يُبلَّغ: ', 'Told: ')}<bdi>{station.notify}</bdi></p>}
              </div>
            </Row>
          )}
          {questions.length > 0 && (
            <Row label={T('أسئلة', 'Questions')}>
              <ul className="space-y-1">
                {questions.map((q) => (
                  <li key={q.id}><span className="font-bold text-brand-earth">{T(`سؤال ${n(q.number)}: `, `Question ${n(q.number)}: `)}</span><bdi>{q.text}</bdi>
                    {q.answer ? <span className="text-sm text-brand-earth">{T(' · أُجيب', ' · answered')}</span> : <span className="text-sm text-brand-earth">{T(' · لم يُجب بعد', ' · not answered yet')}</span>}</li>
                ))}
              </ul>
            </Row>
          )}
          <Row label={T('في التطبيق', 'In the app')}>
            {mark.isOpen ? <MarkForm kind="station" id={station.id} version={station.version} mark={station.appMark} note={station.appNote} extras={station.appExtras} onDone={mark.close} /> : (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <MarkChip mark={station.appMark} />{station.appNote && <span><bdi>{station.appNote}</bdi></span>}
                  <button type="button" className={quietButton} onClick={mark.open}>{station.appMark ? T('غيّر العلامة', 'Change the mark') : T('قارِن بالتطبيق', 'Compare with the app')}</button>
                </div>
                {station.appExtras && <p className="text-sm"><span className="font-bold text-brand-earth">{T('في التطبيق أيضاً: ', 'Also in the app: ')}</span>{station.appExtras}</p>}
              </div>
            )}
          </Row>
          <Row label={T('تذاكر', 'Tickets')}>
            {station.tickets.length > 0 && (
              <ul className="mb-1 space-y-1">
                {station.tickets.map((t) => (
                  <li key={t.id}><HqLink to={{ name: 'devTicket', id: t.id }} navigate={navigate} className="font-bold underline-offset-4 hover:underline"><bdi>#{n(t.number)}</bdi> {t.title}</HqLink> <span className="text-sm text-brand-earth">· {T(...ticketWords[t.status])}</span></li>
                ))}
              </ul>
            )}
            {ticket.isOpen ? <TicketForm station={station} onDone={ticket.close} /> : <button type="button" className={quietButton} onClick={ticket.open}>{T('افتح تذكرة تطوير', 'Open a development ticket')}</button>}
          </Row>
        </div>
      )}

      {newField.isOpen && <FieldForm station={station} onDone={newField.close} />}
      {!edit.isOpen && (
        <div className="flex flex-wrap items-center gap-2 border-t border-brand-earth/10 pt-3">
          <button type="button" className={outlineButton} onClick={edit.open}>{T('عدّل المحطة', 'Edit the station')}</button>
          {!newField.isOpen && <button type="button" className={outlineButton} onClick={newField.open}>{T('أضف حقلاً', 'Add a field')}</button>}
          <button type="button" className={quietButton} disabled={busy || index === 0} aria-label={T(`انقل المحطة ${n(station.number)} للأعلى`, `Move station ${station.number} up`)} onClick={() => void move(-1)}><ArrowUp aria-hidden="true" size={20} /></button>
          <button type="button" className={quietButton} disabled={busy || index === count - 1} aria-label={T(`انقل المحطة ${n(station.number)} للأسفل`, `Move station ${station.number} down`)} onClick={() => void move(1)}><ArrowDown aria-hidden="true" size={20} /></button>
          <ConfirmAction label={T('احذف المحطة', 'Delete the station')} busy={busy}
            warning={T(`تُحذف المحطة «${station.title}» بحقولها (${n(station.fields.length)}) وفكرة شاشتها، ولا يمكن التراجع. تبقى التذاكر والأسئلة.`, `The station “${station.title}” goes with its ${station.fields.length} fields and screen idea; this cannot be undone. Tickets and questions stay.`)}
            confirmLabel={T('احذفها نهائياً', 'Delete it for good')} onConfirm={() => run(() => deleteStation(source, station.id), 'flow-stations')} />
        </div>
      )}
    </article>
  );
}

/** The station's fields: a table on a computer, one card per field on a phone. */
function Fields({ station }: { station: Station }) {
  const T = useT();
  const gone = T('(خطوة حُذفت من الخريطة)', '(step removed from the map)');
  if (station.fields.length === 0) return <Row label={T('الحقول', 'Fields')}><span className="text-brand-earth">{T('لا حقول في هذه المحطة.', 'This station has no fields.')}</span></Row>;
  const need = (f: FlowField) => <><span className="font-bold">{T(...needWords[f.need])}</span>{f.need === 'conditional' && <span>: <bdi>{f.condition}</bdi></span>}</>;
  const origin = (f: FlowField) => <>{T(...originWords[f.origin])}{f.originNote && <span className="text-brand-earth">: <bdi>{f.originNote}</bdi></span>}</>;
  const reason = (f: FlowField) => (
    <>
      {f.reason && <bdi>{f.reason}</bdi>}
      {f.reasonStepId && <span className="block text-sm text-brand-earth">{T('الخطوة: ', 'Step: ')}<bdi>{stepLabel({ stepTitle: f.reasonStepTitle, processTitle: f.reasonProcessTitle }, gone)}</bdi></span>}
      {f.reasonStepRemoved && <span className="mt-1 block"><NoteChip>{T('خطوته حُذفت من الخريطة: ', 'Its step was removed from the map: ')}<bdi>{f.reasonStepRemoved}</bdi></NoteChip></span>}
      {f.proposal && <span className="mt-1 block"><ProposalChip /></span>}
    </>
  );
  let section = '';
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-bold text-brand-earth">{T('الحقول', 'Fields')}</h4>
      <div className="hidden overflow-x-auto rounded-xl border border-brand-earth/20 sm:block">
        <table className="w-full min-w-[640px] text-start text-[15px]">
          <thead>
            <tr className="border-b border-brand-earth/10 bg-brand-cream text-sm text-brand-earth">
              <th className="px-3 py-2 text-start">{T('الحقل', 'Field')}</th>
              <th className="px-3 py-2 text-start">{T('مطلوب؟', 'Needed?')}</th>
              <th className="whitespace-nowrap px-3 py-2 text-start">{T('من أين', 'Where from')}</th>
              <th className="px-3 py-2 text-start">{T('لماذا', 'Why')}</th>
              <th className="whitespace-nowrap px-3 py-2 text-start">{T('في التطبيق', 'In the app')}</th>
              <th className="px-3 py-2 text-start"><span className="sr-only">{T('إجراءات', 'Actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {station.fields.map((f) => {
              const heading = f.section && f.section !== section ? f.section : null;
              section = f.section;
              return [
                heading && <tr key={`s-${f.id}`} className="border-b border-brand-earth/10 bg-brand-cream"><td colSpan={6} className="px-3 py-1.5 text-sm font-bold text-brand-earth">{heading}</td></tr>,
                <tr key={f.id} className="border-b border-brand-earth/10 align-top last:border-0">
                  <td className="px-3 py-2 font-bold"><bdi>{f.name}</bdi></td>
                  <td className="px-3 py-2">{need(f)}</td>
                  <td className="px-3 py-2">{origin(f)}</td>
                  <td className="px-3 py-2">{reason(f)}</td>
                  <td className="px-3 py-2"><MarkChip mark={f.appMark} />{f.appNote && <span className="block text-sm text-brand-earth"><bdi>{f.appNote}</bdi></span>}</td>
                  <td className="px-3 py-1"><FieldActions field={f} /></td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 sm:hidden">
        {station.fields.map((f) => (
          <li key={f.id} className="space-y-1 rounded-xl border border-brand-earth/20 p-3">
            <p className="font-bold"><bdi>{f.section && <span className="text-sm text-brand-earth">{f.section} · </span>}{f.name}</bdi></p>
            <p><span>{need(f)}</span> · <span>{origin(f)}</span></p>
            <p className="text-sm">{reason(f)}</p>
            <div><MarkChip mark={f.appMark} />{f.appNote && <span className="block text-sm text-brand-earth"><bdi>{f.appNote}</bdi></span>}</div>
            <FieldActions field={f} />
          </li>
        ))}
      </ul>
      <FieldEditors station={station} />
    </div>
  );
}

/** One check: its words, where it comes from, and how it is in the app. */
function CheckLine({ station, index }: { station: Station; index: number }) {
  const T = useT();
  const c = station.checks[index]!;
  const mark = useEditor(`mark:check:${station.id}:${index}`, `station-${station.id}`);
  const gone = T('(خطوة حُذفت من الخريطة)', '(step removed from the map)');
  return (
    <li className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <bdi>{c.text}</bdi>
        {c.source === 'proposal' ? <ProposalChip /> : <span className="text-sm text-brand-earth">{T('من الخريطة', 'From the map')}{c.stepTitle ? `: ${stepLabel(c, gone)}` : ''}</span>}
        {c.removedStep && <NoteChip>{T('خطوته حُذفت من الخريطة: ', 'Its step was removed from the map: ')}<bdi>{c.removedStep}</bdi></NoteChip>}
        <MarkChip mark={c.appMark} />{c.appNote && <span className="text-sm"><bdi>{c.appNote}</bdi></span>}
        {!mark.isOpen && <button type="button" className={quietButton} aria-label={T(`قارِن التحقق ${index + 1} بالتطبيق`, `Compare check ${index + 1} with the app`)} onClick={mark.open}>{T('قارِن', 'Compare')}</button>}
      </div>
      {mark.isOpen && <MarkForm kind="check" id={station.id} index={index + 1} version={station.version} mark={c.appMark} note={c.appNote} label={c.text} onDone={mark.close} />}
    </li>
  );
}

function FieldActions({ field }: { field: FlowField }) {
  const T = useT();
  const edit = useEditor(`field:${field.id}`, `station-${field.stationId}`);
  const mark = useEditor(`mark:field:${field.id}`, `station-${field.stationId}`);
  return (
    <div className="flex flex-wrap gap-1">
      <button type="button" className={quietButton} aria-label={T(`عدّل الحقل «${field.name}»`, `Edit the field “${field.name}”`)} aria-expanded={edit.isOpen} onClick={edit.open}>{T('تعديل', 'Edit')}</button>
      <button type="button" className={quietButton} aria-label={T(`قارِن الحقل «${field.name}» بالتطبيق`, `Compare the field “${field.name}” with the app`)} aria-expanded={mark.isOpen} onClick={mark.open}>{T('قارِن', 'Compare')}</button>
    </div>
  );
}

/** The open field editor or field mark editor of this station, under its fields. */
function FieldEditors({ station }: { station: Station }) {
  return (
    <>
      {station.fields.map((f) => <OneFieldEditor key={f.id} station={station} field={f} />)}
    </>
  );
}

function OneFieldEditor({ station, field }: { station: Station; field: FlowField }) {
  const edit = useEditor(`field:${field.id}`, `station-${station.id}`);
  const mark = useEditor(`mark:field:${field.id}`, `station-${station.id}`);
  if (edit.isOpen) return <FieldForm station={station} field={field} onDone={edit.close} />;
  if (mark.isOpen) return <MarkForm kind="field" id={field.id} version={field.version} mark={field.appMark} note={field.appNote} label={field.name} onDone={mark.close} />;
  return null;
}

type FieldDraft = { name: string; section: string; need: Need; condition: string; origin: Origin; originNote: string; reason: string; reasonStepId: string; proposal: boolean };

function FieldForm({ station, field, onDone }: { station: Station; field?: FlowField; onDone: () => void }) {
  const T = useT();
  const { source, steps, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const key = field ? `field:${field.id}` : `field-new:${station.id}`;
  const [d, setD] = useDraft<FieldDraft>(key, () => ({
    name: field?.name ?? '', section: field?.section ?? '', need: field?.need ?? 'required', condition: field?.condition ?? '',
    origin: field?.origin ?? 'typed', originNote: field?.originNote ?? '', reason: field?.reason ?? '', reasonStepId: field?.reasonStepId ?? '', proposal: field?.proposal ?? false,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const id = field?.id ?? `new-${station.id}`;
  const form = useAutoFocus<HTMLFormElement>();
  const save = async () => {
    if (!d.name.trim()) { setError(T('اكتب اسم الحقل.', 'Write the field’s name.')); return; }
    if (d.need === 'conditional' && !d.condition.trim()) { setError(T('اكتب متى يكون الحقل مطلوباً.', 'Write when the field is needed.')); return; }
    if (!d.proposal && !d.reasonStepId && !d.reason.trim() && !field?.reasonStepRemoved) { setError(T('لكل حقل سبب: اختر الخطوة التي تحتاجه، أو اكتب السبب، أو علّمه «اقتراح بلا مصدر».', 'Every field needs a reason: choose the step, write the reason, or mark it a proposal.')); return; }
    setBusy(true); setError(null);
    try {
      await saveField(source, {
        ...(field ? { id: field.id, version: field.version } : { stationId: station.id }),
        name: d.name.trim(), section: d.section.trim(), need: d.need, condition: d.need === 'conditional' ? d.condition.trim() : '',
        origin: d.origin, originNote: d.originNote.trim(), reason: d.reason.trim(), proposal: d.proposal,
        reasonStepId: d.proposal ? null : d.reasonStepId || null,
      });
      onDone(); refresh();
    } catch (e) { setError(refusal(e)); setBusy(false); }
  };
  return (
    <form ref={form} className="space-y-4 rounded-xl border-2 border-brand-copper/60 bg-brand-cream/40 p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <h4 className="text-base font-bold">{field ? T(`تعديل الحقل «${field.name}»`, `Edit the field “${field.name}”`) : T(`حقل جديد في «${station.title}»`, `New field in “${station.title}”`)}</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id={`${id}-name`} label={T('اسم الحقل', 'Field name')} value={d.name} onChange={(name) => setD({ ...d, name })} />
        <TextField id={`${id}-section`} label={T('القسم داخل الشاشة (اختياري)', 'Section in the screen (optional)')} value={d.section} onChange={(section) => setD({ ...d, section })} />
      </div>
      <Choices label={T('مطلوب؟', 'Needed?')} value={d.need} onChange={(need) => setD({ ...d, need })} options={NEEDS.map((v) => ({ value: v, label: T(...needWords[v]) }))} />
      {d.need === 'conditional' && <TextField id={`${id}-condition`} label={T('متى يكون مطلوباً', 'When it is needed')} value={d.condition} onChange={(condition) => setD({ ...d, condition })} />}
      <Choices label={T('من أين تأتي القيمة', 'Where the value comes from')} value={d.origin} onChange={(origin) => setD({ ...d, origin })} options={ORIGINS.map((v) => ({ value: v, label: T(...originWords[v]) }))} />
      <TextField id={`${id}-origin-note`} label={T('تفصيل (اختياري)', 'Detail (optional)')} hint={T('مثال: يُختار من قائمة خدمات الشركة', 'For example: picked from the company’s list of services')} value={d.originNote} onChange={(originNote) => setD({ ...d, originNote })} />
      <Choices label={T('سببه', 'Its reason')} value={d.proposal ? 'proposal' : 'map'} onChange={(v) => setD({ ...d, proposal: v === 'proposal', reasonStepId: v === 'proposal' ? '' : d.reasonStepId })}
        options={[{ value: 'map', label: T('من خريطة الأعمال', 'From the business map') }, { value: 'proposal', label: T('اقتراح بلا مصدر', 'A proposal, no source') }]} />
      {!d.proposal && (steps
        ? <PickOne id={`${id}-reason-step`} label={T('الخطوة التي تحتاجه (من أي عملية)', 'The step that needs it (any process)')} value={d.reasonStepId} options={steps} emptyLabel={T('بلا خطوة', 'No step')} onChange={(reasonStepId) => setD({ ...d, reasonStepId })} />
        : <p className="text-sm text-brand-earth">{T('تُحمَّل خطوات الخريطة…', 'Loading the map’s steps…')}</p>)}
      {field?.reasonStepRemoved && !d.reasonStepId && !d.proposal && <p className="text-sm text-brand-earth">{T(`خطوته «${field.reasonStepRemoved}» حُذفت من الخريطة. اختر خطوة أخرى أو اكتب السبب.`, `Its step “${field.reasonStepRemoved}” was removed from the map. Choose another step or write the reason.`)}</p>}
      <TextField id={`${id}-reason`} label={T('السبب في كلمات', 'The reason in words')} value={d.reason} onChange={(reason) => setD({ ...d, reason })} multiline />
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('احفظ الحقل', 'Save the field')}</button>
        <button type="button" className={quietButton} onClick={() => onDone()}>{T('إلغاء', 'Cancel')}</button>
        {field && !confirmDelete && <button type="button" className={quietButton} onClick={() => setConfirmDelete(true)}>{T('احذف الحقل', 'Delete the field')}</button>}
      </div>
      {field && confirmDelete && (
        <div role="alert" className="space-y-2 rounded-xl p-3" style={{ backgroundColor: '#F6DED8', color: '#8E2F22' }}>
          <p>{T(`يُحذف الحقل «${field.name}» من المحطة، ولا يمكن التراجع.`, `The field “${field.name}” leaves the station; this cannot be undone.`)}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${quietButton} border border-[#8E2F22] bg-white`} disabled={busy} onClick={async () => {
              setBusy(true);
              try { await deleteField(source, field.id); onDone(); refresh(); } catch (e) { setError(refusal(e)); setBusy(false); }
            }}>{T('احذفه نهائياً', 'Delete it for good')}</button>
            <button type="button" className={quietButton} onClick={() => setConfirmDelete(false)}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
    </form>
  );
}

function MarkForm({ kind, id, index, version, mark, note, extras, label, onDone }: {
  kind: 'station' | 'field' | 'check'; id: string; index?: number; version: number; mark: AppMark | null; note: string;
  /** A station's "also in the app": what the app has here that the flow does not. */
  extras?: string; label?: string; onDone: () => void;
}) {
  const T = useT();
  const { source, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const [d, setD] = useDraft(`mark:${kind}:${id}${index ? `:${index - 1}` : ''}`, () => ({ mark: (mark ?? 'none') as AppMark | 'none', note, extras: extras ?? '' }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useAutoFocus<HTMLFormElement>();
  const save = async () => {
    setBusy(true); setError(null);
    try {
      let current = version;
      if (kind === 'station' && d.extras.trim() !== (extras ?? '')) current = (await saveStation(source, { id, version, appExtras: d.extras.trim() })).version;
      await setMark(source, kind, id, d.mark === 'none' ? null : d.mark, d.note.trim(), current, index);
      onDone(); refresh();
    } catch (e) { setError(refusal(e)); setBusy(false); }
  };
  return (
    <form ref={form} className="space-y-3 rounded-xl border-2 border-brand-copper/60 bg-brand-cream/40 p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {label && <h4 className="text-base font-bold">{T(`مقارنة «${label}» بالتطبيق`, `Compare “${label}” with the app`)}</h4>}
      <Choices label={T('في التطبيق اليوم', 'In the app today')} value={d.mark} onChange={(m) => setD({ ...d, mark: m })}
        options={[...APP_MARKS.map((v) => ({ value: v as AppMark | 'none', label: T(...markWords[v]) })), { value: 'none', label: T('بلا علامة', 'No mark') }]} />
      {d.mark !== 'none' && <TextField id={`mark-${kind}-${id}-${index ?? 0}-note`} label={d.mark === 'differs' ? T('كيف يختلف', 'How it differs') : T('أين هو، أو ملاحظة', 'Where it is, or a note')} value={d.note} onChange={(v) => setD({ ...d, note: v })} />}
      {kind === 'station' && <TextField id={`mark-${id}-extras`} label={T('في التطبيق أيضاً (ما ليس في التدفق)', 'Also in the app (not in the flow)')} value={d.extras} onChange={(v) => setD({ ...d, extras: v })} multiline />}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('احفظ العلامة', 'Save the mark')}</button>
        <button type="button" className={quietButton} onClick={() => onDone()}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}

function TicketForm({ station, onDone }: { station: Station; onDone: () => void }) {
  const T = useT();
  const { source, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const [d, setD] = useDraft(`ticket:${station.id}`, () => ({ title: '', detail: '' }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useAutoFocus<HTMLFormElement>();
  const create = async () => {
    if (d.title.trim().length < 3) { setError(T('اكتب سطراً عن المشكلة (3 أحرف على الأقل).', 'Write a line about the problem (at least 3 letters).')); return; }
    setBusy(true); setError(null);
    try { await openStationTicket(source, station.id, d.title.trim(), d.detail.trim() || undefined); onDone(); refresh(); } catch (e) { setError(refusal(e)); setBusy(false); }
  };
  return (
    <form ref={form} className="space-y-3 rounded-xl border-2 border-brand-copper/60 bg-brand-cream/40 p-4" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <TextField id={`ticket-${station.id}-title`} label={T('ما المشكلة أو المطلوب؟ سطر واحد يكفي.', 'What is the problem or the need? One line is enough.')} value={d.title} onChange={(title) => setD({ ...d, title })} />
      <TextField id={`ticket-${station.id}-detail`} label={T('تفاصيل (اختياري)', 'Details (optional)')} value={d.detail} onChange={(detail) => setD({ ...d, detail })} multiline />
      <p className="text-sm leading-6 text-brand-earth">{T('تُربط التذكرة بهذه المحطة وبخطوات الخريطة التي تغطيها، فتظهر على خريطة الأعمال أيضاً.', 'The ticket is linked to this station and the map steps it covers, so it also shows on the business map.')}</p>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('افتح التذكرة', 'Open the ticket')}</button>
        <button type="button" className={quietButton} onClick={() => onDone()}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}

/** The screen idea: words, plus a picture or a standalone HTML mockup shown in an isolated frame (like ticket mockups). */
function ScreenIdea({ station }: { station: Station }) {
  const T = useT();
  const { source, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const file = station.screenFile;
  const links = useFileLinks(source, [file?.role === 'picture' ? file.path : null]);
  const [html, setHtml] = useState<string | null>(null);
  const [showMockup, setShowMockup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  useEffect(() => {
    let current = true;
    setHtml(null);
    if (file?.role === 'mockup' && showMockup) void fileText(source, file.path).then((text) => { if (current) setHtml(text); }).catch(() => { if (current) setError(T('تعذّر فتح النموذج.', 'The mockup could not be opened.')); });
    return () => { current = false; };
  }, [source, file?.path, file?.role, showMockup]); // eslint-disable-line react-hooks/exhaustive-deps
  const upload = async (picked: File, role: 'picture' | 'mockup') => {
    setBusy(true); setError(null);
    try { await uploadStationFile(source, station.id, picked, role); setReplacing(false); refresh(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  return (
    <Row label={T('فكرة الشاشة', 'Screen idea')}>
      <div className="space-y-2">
        {station.screenIdea ? <p className="whitespace-pre-line"><bdi>{station.screenIdea}</bdi></p> : !file && <p className="text-brand-earth">{T('لا فكرة شاشة بعد.', 'No screen idea yet.')}</p>}
        {file?.role === 'picture' && links[file.path] && <img src={links[file.path]} alt={T(`فكرة شاشة «${station.title}»`, `Screen idea for “${station.title}”`)} className="max-h-96 max-w-full rounded-xl border border-brand-earth/20 bg-white object-contain" />}
        {file?.role === 'mockup' && (
          <div className="space-y-2">
            <button type="button" className={quietButton} aria-expanded={showMockup} onClick={() => setShowMockup(!showMockup)}>{showMockup ? T('أخفِ النموذج', 'Hide the mockup') : T('اعرض النموذج', 'Show the mockup')}</button>
            {showMockup && html !== null && <iframe title={T(`نموذج شاشة «${station.title}»`, `Mockup for “${station.title}”`)} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" srcDoc={html} className="h-[560px] w-full rounded-xl border border-brand-earth/20 bg-white" />}
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        {/* A station keeps one screen file: replacing it says first what goes (design rule P3.2). */}
        {file && replacing && (
          <div role="alert" className="space-y-2 rounded-xl border border-dashed border-brand-earth/60 bg-white p-3">
            <p>{T(`الملف الحالي «${file.name}» يُحذف حين ترفع الجديد. اختر صورة أو نموذج HTML.`, `The current file “${file.name}” is deleted when you upload the new one. Choose a picture or an HTML mockup.`)}</p>
            <div className="flex flex-wrap gap-2">
              <FileButton label={T('اختر صورة', 'Choose a picture')} accept="image/png,image/jpeg,image/webp" busy={busy} onFile={(f) => void upload(f, 'picture')} />
              <FileButton label={T('اختر نموذج HTML', 'Choose an HTML mockup')} accept=".html,.htm,text/html" busy={busy} onFile={(f) => void upload(f, 'mockup')} />
              <button type="button" className={quietButton} onClick={() => setReplacing(false)}>{T('إلغاء', 'Cancel')}</button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {!file && <FileButton label={T('ارفع صورة', 'Upload a picture')} accept="image/png,image/jpeg,image/webp" busy={busy} onFile={(f) => void upload(f, 'picture')} />}
          {!file && <FileButton label={T('ارفع نموذج HTML', 'Upload an HTML mockup')} accept=".html,.htm,text/html" busy={busy} onFile={(f) => void upload(f, 'mockup')} />}
          {file && !replacing && <button type="button" className={outlineButton} onClick={() => setReplacing(true)}>{T('استبدل الملف', 'Replace the file')}</button>}
          {file && <ConfirmAction label={T('أزل الملف', 'Remove the file')} busy={busy} warning={T('يُحذف ملف فكرة الشاشة، ولا يمكن التراجع. يبقى الوصف.', 'The screen idea’s file is deleted; this cannot be undone. The words stay.')}
            confirmLabel={T('احذفه', 'Delete it')} onConfirm={async () => { setBusy(true); try { await deleteFile(source, file.id); refresh(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); } }} />}
        </div>
      </div>
    </Row>
  );
}

type StationDraft = {
  title: string; executor: Executor; role: string; place: Place | ''; runsWhen: string; whatHappens: string; screenIdea: string;
  thenStates: string[]; thenNote: string; notify: string;
  covers: { stepId: string; coverage: 'full' | 'partial'; part: string }[];
  reads: { recordId: string; record: string; detail: string; fixed?: string }[];
  checks: { text: string; source: 'map' | 'proposal'; stepId: string; appMark?: AppMark | null; appNote?: string; removedStep?: string | null; origText?: string }[];
};

/** The whole station in one form (a new one when no station is given; after = the station it follows). */
export function StationForm({ station, after, onDone }: { station?: Station; after?: string; onDone: () => void }) {
  const T = useT();
  const { source, flow, steps, otherFlows, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const key = station ? `station:${station.id}` : 'station-new';
  const form = useAutoFocus<HTMLFormElement>();
  const [d, setD] = useDraft<StationDraft>(key, () => ({
    title: station?.title ?? '', executor: station?.executor ?? 'user', role: station?.role ?? '', place: station?.place ?? '',
    runsWhen: station?.runsWhen ?? '', whatHappens: station?.whatHappens ?? '', screenIdea: station?.screenIdea ?? '',
    thenStates: station?.thenStates.map((s) => s.id) ?? [], thenNote: station?.thenNote ?? '', notify: station?.notify ?? '',
    covers: station?.covers.filter((c) => c.stepId).map((c) => ({ stepId: c.stepId!, coverage: c.coverage, part: c.part })) ?? [],
    reads: station?.reads.map((r) => ({ recordId: r.recordId ?? '', record: r.record, detail: r.detail,
      // A record of a flow that is not in the pickers any more stays as it is.
      fixed: r.recordId && !flow.records.some((x) => x.id === r.recordId) && !(otherFlows ?? []).some((o) => o.records.some((x) => x.id === r.recordId))
        ? `${r.record}${r.flowTitle ? ` (${r.flowTitle})` : ''}` : undefined })) ?? [],
    checks: station?.checks.map((c) => ({ text: c.text, source: c.source, stepId: c.stepId ?? '', appMark: c.appMark, appNote: c.appNote, removedStep: c.removedStep, origText: c.text })) ?? [],
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = station?.id ?? 'new-station';
  const stateOptions = flow.records.flatMap((r) => r.states.map((s) => ({ value: s.id, label: `${r.name}: ${s.name}` })));
  // This flow's records, then those of the workspace's other flows (review BW-3), so "reads from" links the flows.
  const recordOptions = [...flow.records.map((r) => ({ value: r.id, label: r.name, hint: T('هذا التدفق', 'This flow') })),
    ...(otherFlows ?? []).flatMap((o) => o.records.map((r) => ({ value: r.id, label: r.name, hint: o.title })))];
  const removedCovers = (station?.covers ?? []).filter((c) => c.removed);
  const save = async () => {
    if (d.title.trim().length < 2) { setError(T('اكتب اسم المحطة (حرفان على الأقل).', 'Write the station’s name (at least 2 characters).')); return; }
    if (d.covers.some((c) => !c.stepId)) { setError(T('اختر خطوة لكل سطر في «يغطي»، أو احذف السطر.', 'Choose a step on each “Covers” line, or remove it.')); return; }
    if (d.covers.some((c) => c.coverage === 'partial' && !c.part.trim())) { setError(T('اكتب أي جزء من الخطوة تغطيه المحطة حين تغطيها جزئياً.', 'Write which part of the step is covered when it is covered in part.')); return; }
    if (d.checks.some((c) => !c.text.trim())) { setError(T('اكتب كل تحقق، أو احذف السطر.', 'Write each check, or remove the line.')); return; }
    if (d.reads.some((r) => !r.recordId && !r.record.trim())) { setError(T('اكتب اسم السجل في كل سطر من «يقرأ من»، أو احذف السطر.', 'Write the record on each “Reads from” line, or remove it.')); return; }
    setBusy(true); setError(null);
    try {
      await saveStation(source, {
        ...(station ? { id: station.id, version: station.version } : { flowId: flow.id, ...(after ? { after } : {}) }),
        title: d.title.trim(), executor: d.executor, role: d.role.trim(), place: d.executor === 'system' ? null : d.place || null,
        runsWhen: d.executor === 'system' ? d.runsWhen.trim() : '', whatHappens: d.whatHappens.trim(), screenIdea: d.screenIdea.trim(),
        thenStates: d.thenStates.filter((s) => stateOptions.some((o) => o.value === s)), thenNote: d.thenNote.trim(), notify: d.notify.trim(),
        covers: d.covers.map((c) => ({ stepId: c.stepId, coverage: c.coverage, part: c.coverage === 'partial' ? c.part.trim() : '' })),
        reads: d.reads.map((r) => (r.recordId ? { recordId: r.recordId, detail: r.detail.trim() } : { record: r.record.trim(), detail: r.detail.trim() })),
        // A check keeps its comparison with the app unless its words change.
        checks: d.checks.map((c) => {
          const keep = c.appMark && c.origText === c.text.trim();
          return { text: c.text.trim(), source: c.source, ...(c.source === 'map' && c.stepId ? { stepId: c.stepId } : {}),
            ...(c.source === 'map' && !c.stepId && c.removedStep ? { removedStep: c.removedStep } : {}),
            ...(keep ? { appMark: c.appMark, appNote: c.appNote ?? '' } : { appMark: null }) };
        }),
      });
      onDone(); refresh();
    } catch (e) { setError(refusal(e)); setBusy(false); }
  };
  return (
    <form ref={form} className="space-y-4 rounded-xl border-2 border-brand-copper/60 bg-brand-cream/40 p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <h4 className="text-base font-bold">{station ? T(`تعديل المحطة «${station.title}»`, `Edit the station “${station.title}”`) : T('محطة جديدة', 'New station')}</h4>
      <TextField id={`${id}-title`} label={T('اسم المحطة', 'Station name')} value={d.title} onChange={(title) => setD({ ...d, title })} />
      <Choices label={T('من ينفّذها', 'Who carries it out')} value={d.executor} onChange={(executor) => setD({ ...d, executor })}
        options={EXECUTORS.map((v) => ({ value: v, label: T(...executorWords[v]) }))} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id={`${id}-role`} label={T('الدور', 'Role')} hint={T('مثال: مدير الأملاك', 'For example: Property manager')} value={d.role} onChange={(role) => setD({ ...d, role })} />
        {d.executor === 'system'
          ? <TextField id={`${id}-when`} label={T('متى تعمل', 'When it runs')} hint={T('حدث أو موعد: عند التوقيع، قبل الاستحقاق بأسبوعين', 'An event or a time: on signing, two weeks before it is due')} value={d.runsWhen} onChange={(runsWhen) => setD({ ...d, runsWhen })} />
          : <Choices label={T('أين يجري العمل', 'Where the work happens')} value={d.place || 'none'} onChange={(v) => setD({ ...d, place: v === 'none' ? '' : v })}
              options={[...(['phone', 'desk', 'both'] as Place[]).map((v) => ({ value: v as Place | 'none', label: T(...placeWords[v]) })), { value: 'none', label: T('غير محدد', 'Not set') }]} />}
      </div>
      <TextField id={`${id}-what`} label={T('ماذا يحدث', 'What happens')} value={d.whatHappens} onChange={(whatHappens) => setD({ ...d, whatHappens })} multiline />
      {removedCovers.length > 0 && <p className="text-sm text-brand-earth">{T(`حُذفت من الخريطة وتُزال من المحطة حين تحفظ: ${removedCovers.map((c) => c.stepTitle).join('، ')}`, `Removed from the map, and dropped from the station when you save: ${removedCovers.map((c) => c.stepTitle).join(', ')}`)}</p>}
      <RowsEditor label={T('خطوات الخريطة التي تغطيها', 'Business steps it covers')} rows={d.covers} onChange={(covers) => setD({ ...d, covers })}
        blank={(): StationDraft['covers'][number] => ({ stepId: '', coverage: 'full', part: '' })} addLabel={T('أضف خطوة', 'Add a step')}
        render={(row, set, i) => (
          <>
            {steps ? <PickOne id={`${id}-cover-${i}`} label={T('الخطوة', 'Step')} value={row.stepId} options={steps} onChange={(stepId) => set({ ...row, stepId })} />
              : <p className="text-sm text-brand-earth">{T('تُحمَّل خطوات الخريطة…', 'Loading the map’s steps…')}</p>}
            <Choices label={T('التغطية', 'Coverage')} value={row.coverage} onChange={(coverage) => set({ ...row, coverage })}
              options={[{ value: 'full', label: T('كاملة', 'Full') }, { value: 'partial', label: T('جزئياً', 'In part') }]} />
            {row.coverage === 'partial' && <TextField id={`${id}-cover-${i}-part`} label={T('أي جزء', 'Which part')} value={row.part} onChange={(part) => set({ ...row, part })} />}
          </>
        )} />
      <RowsEditor label={T('يقرأ من', 'Reads from')} rows={d.reads} onChange={(reads) => setD({ ...d, reads })}
        blank={(): StationDraft['reads'][number] => ({ recordId: '', record: '', detail: '' })} addLabel={T('أضف ما يقرأه', 'Add what it reads')}
        render={(row, set, i) => (
          <>
            {row.fixed ? <p className="font-bold">{row.fixed}</p> : (
              <>
                {recordOptions.length > 0 && <PickOne id={`${id}-read-${i}`} label={T('السجل', 'Record')} value={row.recordId} options={recordOptions} emptyLabel={T('سجل من تدفق لم يُكتب بعد', 'A record of a flow not drafted yet')} onChange={(recordId) => set({ ...row, recordId })} />}
                {!row.recordId && <TextField id={`${id}-read-${i}-name`} label={T('اسم السجل', 'Record name')} hint={T('مثال: العقد، من تدفق إبرام العقد', 'For example: the lease, from the lease flow')} value={row.record} onChange={(record) => set({ ...row, record })} />}
              </>
            )}
            <TextField id={`${id}-read-${i}-detail`} label={T('ما يأخذه منه', 'What it takes from it')} value={row.detail} onChange={(detail) => set({ ...row, detail })} />
          </>
        )} />
      <TextField id={`${id}-idea`} label={T('فكرة الشاشة في كلمات', 'The screen idea in words')} hint={T('الصورة أو نموذج HTML تُرفع من بطاقة المحطة.', 'A picture or HTML mockup is uploaded from the station card.')} value={d.screenIdea} onChange={(screenIdea) => setD({ ...d, screenIdea })} multiline />
      <RowsEditor label={T('التحقق: ما يرفضه وصل أو ينبّه إليه', 'Checks: what Wassel refuses or warns about')} rows={d.checks} onChange={(checks) => setD({ ...d, checks })}
        blank={(): StationDraft['checks'][number] => ({ text: '', source: 'map', stepId: '' })} addLabel={T('أضف تحققاً', 'Add a check')}
        render={(row, set, i) => (
          <>
            <TextField id={`${id}-check-${i}`} label={T('التحقق', 'Check')} value={row.text} onChange={(text) => set({ ...row, text })} />
            {row.removedStep && !row.stepId && <p className="text-sm text-brand-earth">{T(`خطوته «${row.removedStep}» حُذفت من الخريطة.`, `Its step “${row.removedStep}” was removed from the map.`)}</p>}
            <Choices label={T('مصدره', 'Its source')} value={row.source} onChange={(source) => set({ ...row, source, stepId: source === 'proposal' ? '' : row.stepId })}
              options={[{ value: 'map', label: T('من الخريطة', 'From the map') }, { value: 'proposal', label: T('اقتراح بلا مصدر', 'A proposal, no source') }]} />
            {row.source === 'map' && steps && <PickOne id={`${id}-check-${i}-step`} label={T('الخطوة أو القاعدة (اختياري)', 'The step or rule (optional)')} value={row.stepId} options={steps} emptyLabel={T('بلا خطوة', 'No step')} onChange={(stepId) => set({ ...row, stepId })} />}
          </>
        )} />
      {stateOptions.length > 0
        ? <ToggleChips label={T('بعدها: الحالة الجديدة', 'Then: the new state')} options={stateOptions} value={d.thenStates} onChange={(thenStates) => setD({ ...d, thenStates })} />
        : <p className="text-sm text-brand-earth">{T('لا حالات بعد: أضف سجلاً وحالاته في «مجرى التدفق» لتختار منها هنا.', 'No states yet: add a record and its states under “The flow” to choose from here.')}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id={`${id}-then`} label={T('بعدها: ما يتغيّر أيضاً', 'Then: what else changes')} value={d.thenNote} onChange={(thenNote) => setD({ ...d, thenNote })} />
        <TextField id={`${id}-notify`} label={T('من يُبلَّغ', 'Who is told')} value={d.notify} onChange={(notify) => setD({ ...d, notify })} />
      </div>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{station ? T('احفظ المحطة', 'Save the station') : T('أضف المحطة', 'Add the station')}</button>
        <button type="button" className={quietButton} onClick={() => onDone()}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}
