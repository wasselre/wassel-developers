// Shared pieces of the Wassel map («خريطة وصل»): wording in both languages, chips, refusals, drafts, row editors.
import { Cog, Handshake, UserRound } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { HqRefusal } from '../../../data/hq';
import type { AppMark, Executor, FlowStage, Need, Origin, Place } from '../../../data/flows';
import { formatNumber } from '../../../i18n';
import { Chip, card, dangerStyle, quietButton } from '../ui';
import { useRefusal, useT } from '../dev/devUi';

export const flowStageWords: Record<FlowStage, [string, string]> = {
  drafting: ['مسودة من الخريطة', 'Drafted from the map'],
  comparing: ['مقارنة بالتطبيق', 'Comparing with the app'],
  refining: ['تحسين التدفق والخريطة', 'Refining flow and map'],
  building: ['بناء', 'Building'],
  testing: ['اختبار', 'Testing'],
  ready: ['جاهز', 'Ready'],
};

export const flowStageMeaning: Record<FlowStage, [string, string]> = {
  drafting: ['كُتب من خريطة الأعمال وحدها، دون النظر إلى التطبيق.', 'Written from the business map only, without looking at the app.'],
  comparing: ['كل محطة وكل حقل يُعلَّم: موجود، أو موجود بشكل مختلف، أو غير موجود.', 'Each station and field is marked: there, there but different, or missing.'],
  refining: ['يُحسَّن التدفق والخريطة معاً بما كشفته المقارنة والأسئلة.', 'The flow and the map are improved together from what the comparison and the questions showed.'],
  building: ['تذاكر التطوير للفجوة قيد البناء.', 'The development tickets for the gap are being built.'],
  testing: ['تُجرَّب الاستثناءات الحقيقية على شركة الاختبار.', 'The real exceptions are run on the test company.'],
  ready: ['يعمل التدفق في وصل كما كُتب.', 'The flow runs in Wassel as written.'],
};

export const executorWords: Record<Executor, [string, string]> = {
  user: ['مستخدم النظام', 'System user'],
  system: ['النظام', 'The system'],
  external: ['طرف خارجي', 'External party'],
};

export const executorHint: Record<Executor, [string, string]> = {
  user: ['موظف المكتب بحسابه في وصل', 'An office employee with a Wassel account'],
  system: ['يعمل وحده عند حدث أو في موعده', 'Runs on its own, on an event or at a time'],
  external: ['من خارج المكتب: المالك أو المستأجر أو المورد', 'Outside the office: the owner, a tenant, a supplier'],
};

export const placeWords: Record<Place, [string, string]> = {
  phone: ['من الجوال', 'On the phone'],
  desk: ['من المكتب', 'At the desk'],
  both: ['من الجوال أو المكتب', 'Phone or desk'],
};

export const needWords: Record<Need, [string, string]> = {
  required: ['مطلوب', 'Required'],
  conditional: ['بشرط', 'Conditional'],
  optional: ['اختياري', 'Optional'],
};

export const originWords: Record<Origin, [string, string]> = {
  typed: ['يُكتب', 'Typed'],
  picked: ['يُختار', 'Picked'],
  wassel: ['يملؤه وصل', 'Filled by Wassel'],
  camera: ['الكاميرا', 'Camera'],
  file: ['ملف', 'File'],
};

export const markWords: Record<AppMark, [string, string]> = {
  exists: ['موجود', 'Already there'],
  differs: ['موجود بشكل مختلف', 'There, done differently'],
  missing: ['غير موجود', 'Missing'],
};

/** A count with its noun in Arabic number agreement: one, two, 3 to 10, 11 and up; English singular or plural. */
export function countOf(n: number, language: 'ar' | 'en', ar: [string, string, string, string], en: [string, string]) {
  const num = formatNumber(n, language);
  if (language === 'en') return `${num} ${n === 1 ? en[0] : en[1]}`;
  if (n === 1) return ar[0];
  if (n === 2) return ar[1];
  // Zero and 3 to 10 take the plural; 11 and up the singular.
  return `${num} ${n <= 10 ? ar[2] : ar[3]}`;
}

export const COUNT = {
  stations: [['محطة واحدة', 'محطتان', 'محطات', 'محطة'], ['station', 'stations']],
  fields: [['حقل واحد', 'حقلان', 'حقول', 'حقلاً'], ['field', 'fields']],
  openQuestions: [['سؤال مفتوح', 'سؤالان مفتوحان', 'أسئلة مفتوحة', 'سؤالاً مفتوحاً'], ['open question', 'open questions']],
  openTickets: [['تذكرة مفتوحة', 'تذكرتان مفتوحتان', 'تذاكر مفتوحة', 'تذكرة مفتوحة'], ['open ticket', 'open tickets']],
  steps: [['خطوة واحدة', 'خطوتان', 'خطوات', 'خطوة'], ['step', 'steps']],
  flows: [['تدفق واحد', 'تدفقان', 'تدفقات', 'تدفقاً'], ['flow', 'flows']],
  items: [['عنصر واحد', 'عنصران', 'عناصر', 'عنصراً'], ['item', 'items']],
  processes: [['عملية واحدة', 'عمليتان', 'عمليات', 'عملية'], ['process', 'processes']],
} as const satisfies Record<string, [[string, string, string, string], [string, string]]>;

const executorIcon: Record<Executor, typeof UserRound> = { user: UserRound, system: Cog, external: Handshake };

export function ExecutorChip({ executor }: { executor: Executor }) {
  const T = useT();
  const Icon = executorIcon[executor];
  return <Chip title={T(...executorHint[executor])}><Icon aria-hidden="true" size={16} />{T(...executorWords[executor])}</Chip>;
}

export function ExecutorIcon({ executor, size = 16 }: { executor: Executor; size?: number }) {
  const Icon = executorIcon[executor];
  return <Icon aria-hidden="true" size={size} />;
}

export function FlowStageChip({ stage }: { stage: FlowStage }) {
  const T = useT();
  return <Chip tone={stage === 'ready' ? 'success' : 'neutral'}>{T(...flowStageWords[stage])}</Chip>;
}

export function MarkChip({ mark }: { mark: AppMark | null }) {
  const T = useT();
  if (!mark) return <span className="inline-flex min-h-7 items-center whitespace-nowrap rounded-full border border-dashed border-brand-earth/40 px-3 text-sm font-bold text-brand-earth">{T('لم يُقارَن', 'Not compared')}</span>;
  return <span className="inline-flex whitespace-nowrap"><Chip tone={mark === 'exists' ? 'success' : 'neutral'}>{T(...markWords[mark])}</Chip></span>;
}

export function ProposalChip() {
  const T = useT();
  return <span className="inline-flex min-h-7 items-center whitespace-nowrap rounded-full border border-brand-copper px-3 text-sm font-bold text-brand-earth">{T('اقتراح بلا مصدر', 'Proposal, no source')}</span>;
}

/** Refusals of the Wassel map in plain words; anything else falls back to HQ's own messages. */
const FLOW_REFUSALS: Record<string, [string, string]> = {
  flow_not_found: ['لم يعد هذا التدفق موجوداً. ارجع إلى خريطة وصل.', 'This flow no longer exists. Go back to the Wassel map.'],
  station_not_found: ['لم تعد هذه المحطة موجودة. حدّث الصفحة.', 'This station no longer exists. Refresh the page.'],
  field_not_found: ['لم يعد هذا الحقل موجوداً. حدّث الصفحة.', 'This field no longer exists. Refresh the page.'],
  record_not_found: ['لم يعد هذا السجل موجوداً. حدّث الصفحة.', 'This record no longer exists. Refresh the page.'],
  state_not_found: ['إحدى الحالات لم تعد موجودة. حدّث الصفحة واختر من جديد.', 'One of the states no longer exists. Refresh and choose again.'],
  question_not_found: ['لم يعد هذا السؤال موجوداً. حدّث الصفحة.', 'This question no longer exists. Refresh the page.'],
  step_not_found: ['إحدى الخطوات لم تعد في خريطة الأعمال. اختر خطوة أخرى.', 'One of the steps is no longer on the business map. Choose another.'],
  process_not_found: ['إحدى العمليات لم تعد موجودة. حدّث الصفحة.', 'One of the processes no longer exists. Refresh the page.'],
  part_required: ['اكتب أي جزء من الخطوة تغطيه المحطة حين تغطيها جزئياً.', 'Write which part of the step the station covers when it covers it in part.'],
  reason_required: ['لكل حقل سبب: اختر الخطوة التي تحتاجه، أو اكتب السبب، أو علّمه «اقتراح بلا مصدر».', 'Every field needs a reason: choose the step that needs it, write the reason, or mark it a proposal with no source.'],
  condition_required: ['اكتب متى يكون الحقل مطلوباً.', 'Write when the field is needed.'],
  invalid_proposal: ['الاقتراح بلا مصدر لا يرتبط بخطوة من الخريطة: أزل الخطوة أو ألغِ «اقتراح».', 'A proposal has no step of the map: remove the step or untick proposal.'],
  item_name_required: ['سمِّ العنصر (مثل: الدفعة) قبل حالات العنصر.', 'Name the item (e.g. Payment) before adding item states.'],
  invalid_title: ['اكتب اسماً من حرفين إلى 200 حرف.', 'Write a name of 2 to 200 characters.'],
  invalid_name: ['اكتب الاسم.', 'Write the name.'],
  invalid_text: ['اكتب السؤال (حرفان على الأقل).', 'Write the question (at least 2 characters).'],
  invalid_states: ['لكل حالة اسم، وحالة العنصر تحتاج اسم العنصر.', 'Each state needs a name, and an item state needs the item name.'],
  invalid_covers: ['اختر خطوة لكل سطر، أو احذف السطر.', 'Choose a step on each line, or remove the line.'],
  invalid_reads: ['اكتب اسم السجل في كل سطر، أو احذف السطر.', 'Write the record on each line, or remove the line.'],
  invalid_check: ['اكتب كل تحقق واختر: من الخريطة أو اقتراح.', 'Write each check and choose: from the map or a proposal.'],
  invalid_starts: ['اكتب نص كل بداية، أو احذف السطر.', 'Write each start, or remove the line.'],
  invalid_ends: ['اكتب نص كل نهاية، أو احذف السطر.', 'Write each end, or remove the line.'],
  invalid_handoffs: ['اكتب ما يسلّمه في كل سطر، أو احذف السطر.', 'Write what it hands off on each line, or remove the line.'],
  invalid_settings: ['اكتب اسم كل إعداد، أو احذف السطر.', 'Write each setting’s name, or remove the line.'],
  invalid_mime: ['الصورة PNG أو JPEG أو WebP، والنموذج ملف HTML.', 'A picture is PNG, JPEG or WebP; a mockup is an HTML file.'],
  invalid_ticketId: ['هذه التذكرة ليست في مساحة عمل هذا التدفق.', 'That ticket is not in this flow’s workspace.'],
  invalid_stepIds: ['اختر خطوات من الخريطة، أو أزلها.', 'Choose steps of the map, or remove them.'],
  flow_exists: ['يوجد تدفق بهذا الاسم في هذه المساحة. افتحه من خريطة وصل، أو اختر اسماً آخر.', 'This workspace already has a flow with this name. Open it from the Wassel map, or choose another name.'],
  stage_moved_to_flows: ['مراحل العمل صارت للتدفقات؛ للعملية مرحلتان: تُرسم أو الخريطة جاهزة.', 'The work stages moved to flows; a process is either being mapped or its map is ready.'],
};

export function useFlowRefusal() {
  const T = useT();
  const refusal = useRefusal();
  return (error: unknown) => {
    const words = error instanceof HqRefusal ? FLOW_REFUSALS[error.code] : undefined;
    return words ? T(...words) : refusal(error);
  };
}

/**
 * One editor open at a time on a flow page. What someone typed in an editor they leave stays as a draft and comes back
 * when they open it again (design rule L4.4), until it is saved or cancelled. Closing an editor puts the focus back on
 * the button that opened it, or, when that button is gone, on the element named by returnTo (design rule A5).
 */
type EditorState = { open: string | null; setOpen: (key: string | null) => void; drafts: Map<string, unknown>; opener: { current: HTMLElement | null } };
const EditorContext = createContext<EditorState | null>(null);

export function EditorProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const drafts = useRef(new Map<string, unknown>()).current;
  const opener = useRef<HTMLElement | null>(null);
  return <EditorContext.Provider value={{ open, setOpen, drafts, opener }}>{children}</EditorContext.Provider>;
}

/** Focus an element after the next paint (it may only appear then); harmless where there is no document. */
export function focusSoon(target: () => HTMLElement | null | undefined) {
  const run = () => { const node = target(); if (node && typeof node.focus === 'function') node.focus({ preventScroll: false }); };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(run));
}

export const byId = (id: string) => (typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById(id) : null);

export function useEditor(key: string, returnTo?: string) {
  const ctx = useContext(EditorContext)!;
  return {
    isOpen: ctx.open === key,
    anyOpen: ctx.open !== null,
    open: () => {
      const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      ctx.opener.current = active ?? null;
      ctx.setOpen(key);
    },
    close: (keepDraft = false) => {
      if (!keepDraft) ctx.drafts.delete(key);
      ctx.setOpen(null);
      const opener = ctx.opener.current;
      focusSoon(() => (opener && opener.isConnected ? opener : returnTo ? byId(returnTo) : null));
    },
  };
}

/** An editor puts the focus on its first box or choice when it opens. */
export function useAutoFocus<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  useEffect(() => {
    const first = ref.current?.querySelector?.<HTMLElement>('input:not([type=hidden]), textarea, button');
    first?.focus?.();
  }, []);
  return ref;
}

/**
 * A refused save, right above the editor's buttons, scrolled into view and focused so it is seen where the person
 * is (design rules P5.3, P5.4, S3).
 */
export function FormError({ message }: { message: string | null }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!message || !ref.current) return;
    ref.current.scrollIntoView?.({ block: 'center' });
    ref.current.focus?.({ preventScroll: true });
  }, [message]);
  if (!message) return null;
  return <p ref={ref} tabIndex={-1} role="alert" className="rounded-xl px-4 py-3 text-base leading-7 outline-none focus-visible:outline-2 focus-visible:outline-brand-earth" style={dangerStyle}>{message}</p>;
}

/** A plain dashed chip for things that need attention but are not late or failed (design rule B1.6). */
export function NoteChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex min-h-7 items-center gap-1 rounded-full border border-dashed border-brand-earth/60 bg-white px-3 text-sm font-bold text-brand-earth">{children}</span>;
}

/** A form's values, kept as a draft under its editor's key while another editor is open. */
export function useDraft<T>(key: string, initial: () => T): [T, (next: T | ((value: T) => T)) => void] {
  const ctx = useContext(EditorContext)!;
  const [value, setValue] = useState<T>(() => (ctx.drafts.has(key) ? ctx.drafts.get(key) as T : initial()));
  const set = (next: T | ((value: T) => T)) => setValue((current) => {
    const resolved = typeof next === 'function' ? (next as (value: T) => T)(current) : next;
    ctx.drafts.set(key, resolved);
    return resolved;
  });
  return [value, set];
}

/** Several choices at once (processes a flow covers, states a station moves to), as toggle buttons. */
export function ToggleChips({ label, options, value, onChange, hint }: {
  label: string; options: { value: string; label: string; hint?: string }[]; value: string[]; onChange: (value: string[]) => void; hint?: string;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold text-brand-earth">{label}</legend>
      {hint && <p className="mb-2 text-sm leading-6 text-brand-earth">{hint}</p>}
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const on = value.includes(option.value);
          return (
            <button key={option.value} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== option.value) : [...value, option.value])}
              className={`min-h-11 rounded-xl border px-3 py-1.5 text-start text-base font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth sm:min-h-10 ${on ? 'border-2 border-brand-copper bg-brand-sand text-brand-earth' : 'border-brand-earth/30 bg-white text-brand-earth'}`}>
              {option.label}{option.hint && <span className="block text-sm font-medium">{option.hint}</span>}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** A list of rows edited in place: each row's own boxes, a remove button, and "add a line". */
export function RowsEditor<R>({ label, rows, onChange, blank, render, addLabel }: {
  label: string; rows: R[]; onChange: (rows: R[]) => void; blank: () => R; addLabel: string;
  render: (row: R, set: (row: R) => void, index: number) => ReactNode;
}) {
  const T = useT();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-bold text-brand-earth">{label}</legend>
      {rows.length === 0 && <p className="text-sm text-brand-earth">{T('لا شيء بعد.', 'Nothing yet.')}</p>}
      {rows.map((row, index) => (
        <div key={index} className={`${card} space-y-2 p-3`}>
          {render(row, (next) => onChange(rows.map((r, i) => (i === index ? next : r))), index)}
          <button type="button" className={quietButton} aria-label={T(`احذف السطر ${index + 1} من «${label}»`, `Remove line ${index + 1} of “${label}”`)} onClick={() => onChange(rows.filter((_, i) => i !== index))}>
            {T('احذف السطر', 'Remove the line')}
          </button>
        </div>
      ))}
      <button type="button" className={quietButton} onClick={() => onChange([...rows, blank()])}>+ {addLabel}</button>
    </fieldset>
  );
}
