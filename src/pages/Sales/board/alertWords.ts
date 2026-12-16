/**
 * A system alert's kind (public.system_alerts.kind, raised by app_private.lz_alert) in plain words: what went wrong,
 * what to do about it, and where to do it when the app has a screen for it (W4, W5, BW-FS-4). The code itself never
 * reaches the screen: a kind without words here gets a general sentence, and asking the technical admin is the
 * default next step. The links read only the ids the alert's own detail carries.
 */
import type { HealthStatus } from '@/lib/levelZero/responses';

export interface AlertLink {
  to: string;
  label: string;
}

export interface AlertWords {
  /** What went wrong, in one plain line. */
  what: string;
  /** Who acts on it, and how. */
  todo: string;
  /** Where to act, when the app has a screen for it. */
  link?: AlertLink;
}

type Pair = readonly [en: string, ar: string];
type Target = 'client' | 'reservation' | 'task' | 'unit' | 'whatsapp';
interface Kind { what: Pair; todo?: Pair; link?: Target }

const TECH: Pair = ['Ask your technical admin to check it.', 'اطلب من المسؤول التقني في شركتك فحصه.'];

const KINDS: Record<string, Kind> = {
  level_zero_tick_failed: {
    what: ['The regular check of calls, replies and next steps stopped partway.', 'توقّف الفحص الدوري للمكالمات والردود والخطوات التالية قبل أن يكتمل.'],
    todo: ['Late replies and missed next steps may not show here until it runs again. Ask your technical admin to check it.', 'قد لا تظهر هنا الردود المتأخرة والخطوات الفائتة حتى يعمل مرة أخرى. اطلب من المسؤول التقني في شركتك فحصه.'],
  },
  level_zero_backstop_failed: {
    what: ['The safety check for clients nobody has followed up did not finish.', 'لم يكتمل فحص الأمان للعملاء الذين لم يتابعهم أحد.'],
    todo: ['Open the client and make sure someone is following them up.', 'افتح العميل وتأكد أن أحداً يتابعه.'], link: 'client',
  },
  level_zero_capture_failed: {
    what: ['A call or message could not be recorded against its client.', 'تعذّر تسجيل مكالمة أو رسالة على عميلها.'],
    todo: ['It may be missing from the client\'s activity. Ask your technical admin to check it.', 'قد لا تظهر في نشاط العميل. اطلب من المسؤول التقني في شركتك فحصه.'],
  },
  level_zero_capture_lag: {
    what: ['Calls and messages are arriving late to the app.', 'المكالمات والرسائل تصل إلى التطبيق متأخرة.'],
    todo: ['The newest ones may not show yet. If it lasts, ask your technical admin to check it.', 'قد لا يظهر أحدثها بعد. إن استمر ذلك فاطلب من المسؤول التقني في شركتك فحصه.'],
  },
  level_zero_sequence_failed: {
    what: ['An automatic follow-up step could not run.', 'تعذّر تنفيذ خطوة متابعة تلقائية.'],
    todo: ['Follow the client up yourself this time.', 'تابع العميل بنفسك هذه المرة.'], link: 'client',
  },
  level_zero_sequence_missing: {
    what: ['An automatic follow-up has no steps set up.', 'متابعة تلقائية ليست لها خطوات مُعدّة.'],
    todo: ['Follow the client up yourself, and ask whoever sets up the sales rules to add the steps.', 'تابع العميل بنفسك، واطلب ممن يضبط قواعد المبيعات إضافة الخطوات.'], link: 'client',
  },
  sales_board_sweep_failed: { what: ['The board\'s regular check of alarms did not finish.', 'لم يكتمل الفحص الدوري لتنبيهات اللوحة.'] },
  outcome_picture_failed: {
    what: ['An outcome was saved, but not what it changed.', 'حُفظت نتيجة متابعة، ولم يُحفظ ما غيّرته.'],
    todo: ['If it has to be corrected, whoever corrects it confirms the client\'s stage.', 'إذا احتاجت تصحيحاً، يؤكد من يصححها مرحلة العميل.'], link: 'task',
  },
  sales_push_failed: {
    what: ['A notification to a salesperson\'s phone was not sent.', 'لم يُرسل إشعار إلى جوال موظف المبيعات.'],
    todo: ['They may have missed it: check their open tasks with them.', 'ربما فاته: راجع معه مهامه المفتوحة.'],
  },
  call_task_link_failed: {
    what: ['A call could not be linked to its follow-up task.', 'تعذّر ربط مكالمة بمهمة المتابعة الخاصة بها.'],
    todo: ['Record the call\'s result on its task by hand.', 'سجّل نتيجة المكالمة على مهمتها يدوياً.'],
  },
  client_summary_enqueue_failed: {
    what: ['A client\'s summary could not be queued for writing.', 'تعذّر وضع ملخص عميل في قائمة الكتابة.'],
    todo: ['The summary may be out of date; read the task\'s notes instead.', 'قد يكون الملخص قديماً؛ اقرأ ملاحظات المهمة بدلاً منه.'], link: 'task',
  },
  collection_close_failed: {
    what: ['A collection could not be closed.', 'تعذّر إغلاق تحصيل.'],
    todo: ['Open the reservation and close its collection by hand.', 'افتح الحجز وأغلق تحصيله يدوياً.'], link: 'reservation',
  },
  collection_reminder_failed: {
    what: ['A payment reminder could not be prepared.', 'تعذّر تجهيز تذكير بالسداد.'],
    todo: ['Remind the client about the instalment yourself.', 'ذكّر العميل بالقسط بنفسك.'],
  },
  commission_step_failed: {
    what: ['A commission step could not be recorded.', 'تعذّر تسجيل خطوة في العمولة.'],
    todo: ['Open the reservation and check its commission.', 'افتح الحجز وراجع عمولته.'], link: 'reservation',
  },
  client_return_failed: {
    what: ['A retired client could not be brought back on their day.', 'تعذّرت إعادة عميل متقاعد في تاريخ رجوعه.'],
    todo: ['Open the client and bring them back by hand.', 'افتح العميل وأعد تنشيطه يدوياً.'], link: 'client',
  },
  payment_documents_provider: {
    what: ['The payment provider refused or could not read a request about the payment account documents.', 'رفض مزود الدفع طلباً عن مستندات حساب الدفع أو تعذّرت قراءة ردّه.'],
    todo: ['Contact Wassel support; the company owner sees the same notice on the documents page.', 'تواصل مع دعم وصل؛ يرى مالك الشركة التنبيه نفسه في صفحة المستندات.'],
  },
  payment_evidence_capture: {
    what: ['A card payment went through, but its dispute evidence was not kept.', 'تمت دفعة بالبطاقة، لكن لم تُحفظ إثباتاتها للاعتراضات.'],
    todo: ['The payment itself is fine. Open Card payments, find the payment with missing items, and add its proof by hand; contact Wassel support if it repeats.',
      'الدفعة نفسها سليمة. افتح المدفوعات بالبطاقة، وجد الدفعة الناقصة، وأضف إثباتها يدوياً؛ تواصل مع دعم وصل إن تكرر.'],
  },
  reservation_expiry_failed: {
    what: ['A reservation that ran out could not be released.', 'تعذّر إلغاء حجز انتهت مدته.'],
    todo: ['The unit may still show as reserved: open it and release it by hand.', 'قد تظهر الوحدة محجوزة: افتحها وألغِ الحجز يدوياً.'], link: 'unit',
  },
  reservation_request_task_failed: {
    what: ['A reservation request did not get its follow-up task.', 'طلب حجز لم تُنشأ له مهمة متابعة.'],
    todo: ['Give the request a follow-up by hand so it is not forgotten.', 'أنشئ للطلب متابعة يدوياً حتى لا يُنسى.'],
  },
  assistant_handover_failed: {
    what: ['The assistant could not hand a conversation to a person.', 'تعذّر على المساعد تحويل محادثة إلى موظف.'],
    todo: ['Open the client and reply to them yourself.', 'افتح العميل ورد عليه بنفسك.'], link: 'client',
  },
  assistant_followup_start_failed: {
    what: ['The assistant answered a customer on WhatsApp, but their automatic follow-ups could not be started.', 'ردّ المساعد على عميل في واتساب، لكن تعذّر بدء متابعاته التلقائية.'],
    todo: ['They start again with the assistant\'s next reply. If the customer goes quiet, follow them up yourself.', 'تبدأ مرة أخرى مع رد المساعد التالي. إن لم يرد العميل فتابعه بنفسك.'], link: 'client',
  },
  assistant_task_lost: {
    what: ['The assistant promised a customer something on WhatsApp, and after many tries its task could not be made.', 'وعد المساعد عميلاً بشيء على واتساب، وبعد محاولات كثيرة تعذّر إنشاء مهمته.'],
    todo: ['Open the client, read the conversation and follow them up yourself.', 'افتح العميل واقرأ المحادثة وتابعه بنفسك.'], link: 'client',
  },
  assistant_handover_unassigned: {
    what: ['The assistant handed over a conversation, but nobody was free to take it.', 'حوّل المساعد محادثة، لكن لم يكن أحد متاحاً لاستلامها.'],
    todo: ['Give it to a free salesperson from WhatsApp.', 'أسندها إلى موظف متاح من واتساب.'], link: 'whatsapp',
  },
  assistant_sequence_stop_failed: {
    what: ['An automatic follow-up could not be stopped after the client replied.', 'تعذّر إيقاف متابعة تلقائية بعد رد العميل.'],
    todo: ['Open the client and stop their automatic follow-up, so no more messages go out.', 'افتح العميل وأوقف متابعته التلقائية حتى لا تُرسل رسائل أخرى.'], link: 'client',
  },
  assistant_task_unassigned: {
    what: ['The assistant made a task for a client who has no salesperson, so nobody was told.', 'أنشأ المساعد مهمة لعميل بلا موظف مسؤول، فلم يُبلَّغ أحد.'],
    todo: ['Give the task to a salesperson.', 'أسند المهمة إلى موظف.'], link: 'task',
  },
  assistant_review_task_failed: {
    what: ['A question or visit request from WhatsApp could not become a task.', 'تعذّر تحويل سؤال أو طلب زيارة من واتساب إلى مهمة.'],
    todo: ['Open the assistant\'s review list and handle it by hand.', 'افتح قائمة مراجعة المساعد وتعامل معه يدوياً.'],
  },
  assistant_reservation_request_failed: {
    what: ['A customer asked on WhatsApp to reserve a unit, but the reservation request could not be saved.', 'طلب عميل على واتساب حجز وحدة، لكن تعذّر حفظ طلب الحجز.'],
    todo: ['Open the client and add the reservation request by hand.', 'افتح العميل وأضف طلب الحجز يدوياً.'], link: 'client',
  },
  assistant_reservation_label_failed: {
    what: ['A WhatsApp reservation request was saved, but its task could not be labelled with the unit.', 'حُفظ طلب حجز من واتساب، لكن تعذّر وضع رقم الوحدة على مهمته.'],
    todo: ['Open the client and check which unit they asked for.', 'افتح العميل وتحقق من الوحدة التي طلبها.'], link: 'client',
  },
  assistant_callback_task_failed: {
    what: ['A customer asked on WhatsApp to be called at a time, but the call task could not be made.', 'طلب عميل على واتساب أن يُتصل به في وقت محدد، لكن تعذّر إنشاء مهمة الاتصال.'],
    todo: ['Open the client and book the call by hand.', 'افتح العميل واحجز الاتصال يدوياً.'], link: 'client',
  },
  assistant_recontact_task_failed: {
    what: ['A customer asked on WhatsApp to be contacted later, but the check-in task could not be made.', 'طلب عميل على واتساب التواصل معه لاحقاً، لكن تعذّر إنشاء مهمة المتابعة.'],
    todo: ['Open the client and add a follow-up for the date they named.', 'افتح العميل وأضف متابعة في التاريخ الذي ذكره.'], link: 'client',
  },
  assistant_hot_lead_task_failed: {
    what: ['A keen buyer wrote on WhatsApp, but the call task for them could not be made.', 'كتب عميل جاد على واتساب، لكن تعذّر إنشاء مهمة الاتصال به.'],
    todo: ['Open the client and call them.', 'افتح العميل واتصل به.'], link: 'client',
  },
  assistant_financing_task_failed: {
    what: ['A customer asked about financing on WhatsApp, but the financing follow-up could not be made.', 'سأل عميل عن التمويل على واتساب، لكن تعذّر إنشاء متابعة التمويل.'],
    todo: ['Open the client and add a financing follow-up by hand.', 'افتح العميل وأضف متابعة تمويل يدوياً.'], link: 'client',
  },
  wa_checkin_call_failed: {
    what: ['A check-in call after a WhatsApp message could not be booked.', 'تعذّر حجز مكالمة متابعة بعد رسالة واتساب.'],
    todo: ['Open the task and book the call by hand.', 'افتح المهمة واحجز المكالمة يدوياً.'], link: 'task',
  },
  whatsapp_followup_sent_failed: {
    what: ['A sent WhatsApp follow-up could not be marked as sent.', 'تعذّر تسجيل متابعة واتساب أُرسلت على أنها أُرسلت.'],
    todo: ['Open the client and close the follow-up by hand, so it is not sent twice.', 'افتح العميل وأغلق المتابعة يدوياً حتى لا تُرسل مرتين.'], link: 'client',
  },
  manychat_signal_failed: { what: ['A message from an old messaging connection could not be read.', 'تعذّرت قراءة رسالة من ربط مراسلة قديم.'] },
};

const GENERAL: Pair = ['Part of the system could not finish its work.', 'تعذّر على جزء من النظام إكمال عمله.'];

const LINK_LABEL: Record<Target, Pair> = {
  client: ['Open the client', 'افتح العميل'],
  reservation: ['Open the reservation', 'افتح الحجز'],
  task: ['Open the task', 'افتح المهمة'],
  unit: ['Open the unit', 'افتح الوحدة'],
  whatsapp: ['Open WhatsApp', 'افتح واتساب'],
};

/** A uuid from the alert's detail, or nothing: a link is built only from an id that looks like one. */
function idIn(detail: Record<string, unknown> | null | undefined, key: string): string | null {
  const value = detail?.[key];
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : null;
}

function linkTo(target: Target, detail: Record<string, unknown> | null | undefined): string | null {
  switch (target) {
    case 'client': { const id = idIn(detail, 'client_id'); return id ? `/model/clients/${id}` : null; }
    case 'reservation': { const id = idIn(detail, 'reservation_id'); return id ? `/model/reservations/${id}` : null; }
    case 'task': { const id = idIn(detail, 'task'); return id ? `/model/followups/${id}` : null; }
    case 'unit': { const id = idIn(detail, 'unit_id'); return id ? `/model/units/${id}` : null; }
    case 'whatsapp': return '/sales-workspace/whatsapp';
  }
}

/** The alert in plain words with its next step; an unknown kind gets the general sentence, never its code. */
export function alertWords(kind: string | null | undefined, isAr: boolean, detail?: Record<string, unknown> | null): AlertWords {
  const i = isAr ? 1 : 0;
  const entry = kind && Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : null;
  if (!entry) return { what: GENERAL[i], todo: TECH[i] };
  const to = entry.link ? linkTo(entry.link, detail) : null;
  // Without the record to open, the next step falls back to asking the technical admin.
  const todo = entry.todo && (!entry.link || to) ? entry.todo[i] : TECH[i];
  return { what: entry.what[i], todo, ...(to && entry.link ? { link: { to, label: LINK_LABEL[entry.link][i] } } : {}) };
}

const CHANNEL: Record<Exclude<HealthStatus, 'ok'>, Pair> = {
  stale: ['It has stopped sending updates, so new calls or messages may be missing.', 'توقّف عن إرسال التحديثات، فقد تنقص المكالمات أو الرسائل الجديدة.'],
  error: ['It is not working, so new calls or messages are not reaching the app.', 'لا يعمل، فلا تصل المكالمات أو الرسائل الجديدة إلى التطبيق.'],
  off: ['It is switched off.', 'متوقف عن العمل.'],
};
const CHANNEL_TODO: Pair = ['Ask whoever manages the company\'s connections to reconnect it.', 'اطلب ممن يدير ربط الشركة إعادة توصيله.'];
const CHANNEL_TODO_OWN: Pair = ['Reconnect it in Settings.', 'أعد توصيله من الإعدادات.'];

/** A connection's fault in plain words (BW-FS-4): never the server's raw error text. */
export function channelWords(status: HealthStatus, isAr: boolean, canConnect: boolean): AlertWords {
  const i = isAr ? 1 : 0;
  const what = status === 'ok' ? '' : CHANNEL[status][i];
  return { what, todo: (canConnect ? CHANNEL_TODO_OWN : CHANNEL_TODO)[i] };
}
