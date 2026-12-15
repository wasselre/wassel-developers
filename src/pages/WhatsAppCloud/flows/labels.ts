// The builder's words, in both languages.
import type { FlowNode, FlowNodeType, FlowTrigger, FlowTriggerType } from '@/lib/whatsappFlows/types';
import type { FlowProblemCode } from '@/lib/whatsappFlows/validate';
import type { Slot } from '@/lib/whatsappFlows/edit';

type Pair = [en: string, ar: string];
const pick = (pair: Pair, ar: boolean) => (ar ? pair[1] : pair[0]);

const NODE: Record<FlowNodeType, Pair> = {
  text: ['Message', 'رسالة'],
  buttons: ['Buttons', 'أزرار'],
  list: ['Menu list', 'قائمة خيارات'],
  question: ['Question', 'سؤال'],
  media: ['Picture or file', 'صورة أو ملف'],
  condition: ['Condition', 'شرط'],
  tag: ['Tag', 'وسم'],
  assign: ['Assign', 'إسناد'],
  handoff: ['Hand to a person', 'تحويل لموظف'],
  wait: ['Wait', 'انتظار'],
  template: ['Template', 'قالب'],
  set: ['Remember a value', 'حفظ قيمة'],
  end: ['End', 'نهاية'],
};

const TRIGGER: Record<FlowTriggerType, Pair> = {
  keyword: ['Keyword', 'كلمة مفتاحية'],
  first_message: ['First message', 'أول رسالة'],
  any_message: ['Default reply', 'الرد الافتراضي'],
  ad: ['From an ad', 'من إعلان'],
  button: ['Template button', 'زر في قالب'],
  manual: ['Started by a person', 'يبدأه موظف'],
};

const PROBLEM: Record<FlowProblemCode, Pair> = {
  no_start: ['The flow has no first step.', 'لا توجد خطوة أولى للمسار.'],
  start_missing: ['The first step was removed.', 'حُذفت الخطوة الأولى.'],
  too_many_nodes: ['A flow takes up to 200 steps.', 'يتسع المسار لـ200 خطوة.'],
  duplicate_node: ['Two steps share a name.', 'خطوتان بالاسم نفسه.'],
  missing_next: ['A link points to a step that no longer exists.', 'رابط يشير إلى خطوة لم تعد موجودة.'],
  empty_text: ['A message is empty.', 'رسالة فارغة.'],
  text_too_long: ['A message is too long.', 'رسالة أطول من المسموح.'],
  header_too_long: ['A title is longer than 60 characters.', 'عنوان أطول من 60 حرفاً.'],
  footer_too_long: ['A footer is longer than 60 characters.', 'تذييل أطول من 60 حرفاً.'],
  no_choices: ['Add at least one choice.', 'أضف خياراً واحداً على الأقل.'],
  too_many_choices: ['Up to 3 buttons, or 10 menu rows.', 'حتى 3 أزرار أو 10 خيارات في القائمة.'],
  choice_title: ['A choice needs a title: up to 20 characters on a button, 24 in a menu.', 'كل خيار يحتاج عنواناً: حتى 20 حرفاً للزر و24 للقائمة.'],
  choice_description: ['A menu row\'s description is longer than 72 characters.', 'وصف خيار في القائمة أطول من 72 حرفاً.'],
  choice_id: ['A choice has an invalid id.', 'معرّف خيار غير صالح.'],
  duplicate_choice: ['Two choices have the same title.', 'خياران بالعنوان نفسه.'],
  list_button: ['The menu button needs a label of up to 20 characters.', 'زر القائمة يحتاج اسماً حتى 20 حرفاً.'],
  bad_link: ['A file link must start with https://.', 'رابط الملف يجب أن يبدأ بـ https://.'],
  caption_too_long: ['A caption is longer than 1,024 characters.', 'تعليق أطول من 1,024 حرفاً.'],
  bad_variable: ['A value name takes small English letters, digits and underscores.', 'اسم القيمة من حروف إنجليزية صغيرة وأرقام وشرطة سفلية.'],
  unknown_variable: ['A message uses a value no step saves.', 'رسالة تستخدم قيمة لا تحفظها أي خطوة.'],
  bad_minutes: ['A wait or a time limit is out of range.', 'مدة انتظار أو مهلة خارج المسموح.'],
  bad_template: ['Choose an approved template.', 'اختر قالباً معتمداً.'],
  template_changed: ['The template now asks for different values. Check this step\'s values and keep them.', 'تغيّرت القيم التي يحتاجها القالب. راجع قيم هذه الخطوة ثم اعتمدها.'],
  bad_hours: ['Working hours need a start and an end.', 'ساعات العمل تحتاج بداية ونهاية.'],
  bad_weekday: ['Choose at least one day.', 'اختر يوماً واحداً على الأقل.'],
  no_rules: ['A condition needs a rule.', 'الشرط يحتاج قاعدة.'],
  no_user: ['Choose a person.', 'اختر موظفاً.'],
  empty_tag_step: ['A tag step needs a tag.', 'خطوة الوسم تحتاج وسماً.'],
  loop_without_wait: ['Steps loop back without ever waiting for the customer.', 'خطوات تعود على نفسها دون انتظار العميل.'],
  unreachable: ['Nothing leads to this step.', 'لا شيء يؤدي إلى هذه الخطوة.'],
  no_trigger: ['Choose what starts the flow.', 'اختر ما يبدأ المسار.'],
  bad_trigger: ['A trigger is incomplete.', 'محفّز غير مكتمل.'],
};

/** A trigger as a short sentence for the flow card: what makes the flow start, in plain words. */
export function triggerSentence(trigger: FlowTrigger, ar: boolean): string {
  switch (trigger.type) {
    case 'keyword': {
      const words = trigger.keywords.map((k) => k.trim()).filter(Boolean);
      const shown = words.slice(0, 3).map((k) => (ar ? `«${k}»` : `"${k}"`)).join(ar ? ' أو ' : ' or ');
      const more = words.length > 3 ? (ar ? ` و${words.length - 3} غيرها` : ` and ${words.length - 3} more`) : '';
      if (!shown) return ar ? 'كلمة مفتاحية لم تُكتب بعد' : 'A keyword not written yet';
      if (trigger.match === 'exact') return ar ? `رسالة هي ${shown}${more} تماماً` : `A message that is exactly ${shown}${more}`;
      if (trigger.match === 'starts') return ar ? `رسالة تبدأ بـ ${shown}${more}` : `A message starting with ${shown}${more}`;
      return ar ? `رسالة فيها ${shown}${more}` : `A message with ${shown}${more}`;
    }
    case 'first_message':
      return ar ? 'أول رسالة من العميل' : 'The customer\'s first message';
    case 'any_message':
      return ar ? `أي رسالة لا يأخذها مسار آخر (مرة كل ${trigger.cooldownHours} ساعة)` : `Any message no other flow takes (once every ${trigger.cooldownHours} h)`;
    case 'ad':
      return trigger.adIds.length === 0
        ? (ar ? 'عميل قادم من أي إعلان' : 'A customer coming from any ad')
        : (ar ? `عميل قادم من ${trigger.adIds.length} إعلان مختار` : `A customer coming from ${trigger.adIds.length} chosen ad${trigger.adIds.length === 1 ? '' : 's'}`);
    case 'button':
      return ar ? 'العميل يضغط زراً في قالب' : 'The customer taps a template button';
    case 'manual':
      return ar ? 'يبدأه موظف من المحادثة' : 'A person starts it from the chat';
    default:
      return '';
  }
}

export const nodeLabel = (type: FlowNodeType, ar: boolean) => pick(NODE[type], ar);
export const triggerLabel = (type: FlowTriggerType, ar: boolean) => pick(TRIGGER[type], ar);
export const problemLabel = (code: FlowProblemCode, ar: boolean) => pick(PROBLEM[code], ar);

/** What a link is called on the canvas and in the step editor. */
export function slotLabel(node: FlowNode, slot: Slot, ar: boolean): string {
  if (slot === 'next') return ar ? 'التالي' : 'Next';
  if (slot === 'otherwise') return node.type === 'condition' ? (ar ? 'غير ذلك' : 'Otherwise') : (ar ? 'إجابة أخرى' : 'Other answer');
  if (slot === 'timeout') return ar ? 'بلا رد' : 'No reply';
  if (slot.startsWith('rule:')) return `${ar ? 'قاعدة' : 'Rule'} ${Number(slot.slice(5)) + 1}`;
  const id = slot.slice('choice:'.length);
  const choices = node.type === 'buttons' ? node.buttons : node.type === 'list' ? node.rows : [];
  return choices.find((c) => c.id === id)?.title || (ar ? 'خيار' : 'Choice');
}

/** A step's first words, for the canvas card and the link pickers. */
export function nodeSummary(node: FlowNode, ar: boolean): string {
  switch (node.type) {
    case 'text':
    case 'buttons':
    case 'list':
    case 'question':
      return node.text.slice(0, 80);
    case 'media':
      return node.caption || node.link;
    case 'tag':
      return [...node.add.map((k) => `+${k}`), ...node.remove.map((k) => `−${k}`)].join(' ');
    case 'wait':
      return node.minutes % 1440 === 0 ? `${node.minutes / 1440} ${ar ? 'يوم' : 'd'}` : node.minutes % 60 === 0 ? `${node.minutes / 60} ${ar ? 'ساعة' : 'h'}` : `${node.minutes} ${ar ? 'دقيقة' : 'min'}`;
    case 'template':
      return node.name;
    case 'set':
      return `${node.name} = ${node.value}`;
    case 'handoff':
      return node.note ?? '';
    default:
      return '';
  }
}
