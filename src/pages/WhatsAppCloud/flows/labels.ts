// The builder's words, in both languages.
import type { FlowCondition, FlowNode, FlowNodeType, FlowTrigger, FlowTriggerType } from '@/lib/whatsappFlows/types';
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

/** One line under each kind in «Add a step», saying what the step does. */
const NODE_HINT: Record<FlowNodeType, Pair> = {
  text: ['Sends a message and goes on.', 'ترسل رسالة ثم تكمل.'],
  buttons: ['Up to 3 reply buttons, each leading somewhere.', 'حتى 3 أزرار رد، لكل زر طريقه.'],
  list: ['A menu of up to 10 choices.', 'قائمة حتى 10 خيارات.'],
  question: ['Asks and keeps the answer.', 'تسأل وتحفظ الإجابة.'],
  media: ['Sends a picture, video or file.', 'ترسل صورة أو فيديو أو ملفاً.'],
  condition: ['Takes a different path by tag, answer or time.', 'تختار طريقاً حسب الوسم أو الإجابة أو الوقت.'],
  tag: ['Adds or removes a tag on the conversation.', 'تضيف وسماً للمحادثة أو تزيله.'],
  assign: ['Gives the conversation to a person.', 'تسند المحادثة لموظف.'],
  handoff: ['Stops the flow and tells a person to reply.', 'توقف المسار وتنبه موظفاً للرد.'],
  wait: ['Pauses before the next step.', 'تنتظر قبل الخطوة التالية.'],
  template: ['Sends an approved template, even after 24 hours.', 'ترسل قالباً معتمداً ولو بعد 24 ساعة.'],
  set: ['Keeps a value for later steps.', 'تحفظ قيمة للخطوات التالية.'],
  end: ['Ends the flow here.', 'ينتهي المسار هنا.'],
};

export const nodeLabel = (type: FlowNodeType, ar: boolean) => pick(NODE[type], ar);
export const nodeHint = (type: FlowNodeType, ar: boolean) => pick(NODE_HINT[type], ar);

/** A trigger in plain words, with its details: «Keyword: price, السعر». */
export function triggerSummary(trigger: FlowTrigger, ar: boolean): string {
  const name = triggerLabel(trigger.type, ar);
  const list = (values: string[]) => values.join(ar ? '، ' : ', ');
  switch (trigger.type) {
    case 'keyword': return trigger.keywords.length ? `${name}: ${list(trigger.keywords)}` : name;
    case 'button': return trigger.payloads.length ? `${name}: ${list(trigger.payloads)}` : name;
    case 'ad': return trigger.adIds.length
      ? (ar ? `${name}: ${trigger.adIds.length === 1 ? 'إعلان واحد' : `${trigger.adIds.length} إعلانات`}` : `${name}: ${trigger.adIds.length} ${trigger.adIds.length === 1 ? 'ad' : 'ads'}`)
      : (ar ? `${name}: أي إعلان` : `${name}: any ad`);
    case 'any_message': return ar ? `${name}، مرة كل ${trigger.cooldownHours} ساعة` : `${name}, once every ${trigger.cooldownHours} h`;
    default: return name;
  }
}
export const triggerLabel = (type: FlowTriggerType, ar: boolean) => pick(TRIGGER[type], ar);
export const problemLabel = (code: FlowProblemCode, ar: boolean) => pick(PROBLEM[code], ar);

/** What a link is called on the canvas and in the step editor. */
export function slotLabel(node: FlowNode, slot: Slot, ar: boolean): string {
  if (slot === 'next') return ar ? 'التالي' : 'Next';
  if (slot === 'otherwise') return node.type === 'condition' ? (ar ? 'غير ذلك' : 'Otherwise') : (ar ? 'إجابة أخرى' : 'Other answer');
  if (slot === 'timeout') return ar ? 'بلا رد' : 'No reply';
  if (slot.startsWith('rule:')) {
    const index = Number(slot.slice(5));
    const rule = node.type === 'condition' ? node.rules[index] : undefined;
    return rule ? ruleSummary(rule.when, ar) : `${ar ? 'قاعدة' : 'Rule'} ${index + 1}`;
  }
  const id = slot.slice('choice:'.length);
  const choices = node.type === 'buttons' ? node.buttons : node.type === 'list' ? node.rows : [];
  return choices.find((c) => c.id === id)?.title || (ar ? 'خيار' : 'Choice');
}

export const WEEKDAYS: Pair[] = [['Sun', 'الأحد'], ['Mon', 'الاثنين'], ['Tue', 'الثلاثاء'], ['Wed', 'الأربعاء'], ['Thu', 'الخميس'], ['Fri', 'الجمعة'], ['Sat', 'السبت']];

/** A condition's rule in plain words: «Has the tag very_interested», «09:00 to 21:00». */
export function ruleSummary(when: FlowCondition, ar: boolean): string {
  switch (when.subject) {
    case 'tag': return when.op === 'has' ? (ar ? `لديه وسم ${when.tag}` : `Has the tag ${when.tag}`) : (ar ? `ليس لديه وسم ${when.tag}` : `Lacks the tag ${when.tag}`);
    case 'var': {
      const ops: Record<typeof when.op, Pair> = { equals: ['is', 'يساوي'], contains: ['contains', 'يحتوي'], filled: ['is filled', 'غير فارغة'], empty: ['is empty', 'فارغة'] };
      const value = when.op === 'equals' || when.op === 'contains' ? ` ${when.value ?? ''}` : '';
      return `${when.name} ${pick(ops[when.op], ar)}${value}`;
    }
    case 'hours': return ar ? `من ${when.from} إلى ${when.to}` : `${when.from} to ${when.to}`;
    case 'weekday': return when.days.map((day) => pick(WEEKDAYS[day] ?? ['?', '?'], ar)).join(ar ? '، ' : ', ');
  }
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
