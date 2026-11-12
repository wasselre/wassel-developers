/**
 * A system alert's kind (public.system_alerts.kind, raised by app_private.lz_alert) in plain words, with what to do
 * about it (W4, W5). The code itself never reaches the screen: a kind without words here gets a general sentence.
 */
export interface AlertWords {
  /** What went wrong, in one plain line. */
  what: string;
  /** Who acts on it, and how. */
  todo: string;
}

type Pair = readonly [en: string, ar: string];

const KINDS: Record<string, Pair> = {
  level_zero_tick_failed: ['The regular check of calls, replies and next steps stopped partway.', 'توقّف الفحص الدوري للمكالمات والردود والخطوات التالية قبل أن يكتمل.'],
  level_zero_backstop_failed: ['The safety check for clients nobody has followed up did not finish.', 'لم يكتمل فحص الأمان للعملاء الذين لم يتابعهم أحد.'],
  level_zero_capture_failed: ['A call or message could not be recorded against its client.', 'تعذّر تسجيل مكالمة أو رسالة على عميلها.'],
  level_zero_capture_lag: ['Calls and messages are arriving late to the app.', 'المكالمات والرسائل تصل إلى التطبيق متأخرة.'],
  level_zero_sequence_failed: ['An automatic follow-up step could not run.', 'تعذّر تنفيذ خطوة متابعة تلقائية.'],
  level_zero_sequence_missing: ['An automatic follow-up has no steps set up.', 'متابعة تلقائية ليست لها خطوات مُعدّة.'],
  sales_board_sweep_failed: ['The board\'s regular check of alarms did not finish.', 'لم يكتمل الفحص الدوري لتنبيهات اللوحة.'],
  sales_push_failed: ['A notification to a salesperson\'s phone was not sent.', 'لم يُرسل إشعار إلى جوال موظف المبيعات.'],
  call_task_link_failed: ['A call could not be linked to its follow-up task.', 'تعذّر ربط مكالمة بمهمة المتابعة الخاصة بها.'],
  client_summary_enqueue_failed: ['A client\'s summary could not be queued for writing.', 'تعذّر وضع ملخص عميل في قائمة الكتابة.'],
  collection_close_failed: ['A collection could not be closed.', 'تعذّر إغلاق تحصيل.'],
  collection_reminder_failed: ['A payment reminder could not be prepared.', 'تعذّر تجهيز تذكير بالسداد.'],
  commission_step_failed: ['A commission step could not be recorded.', 'تعذّر تسجيل خطوة في العمولة.'],
  reservation_expiry_failed: ['A reservation that ran out could not be released.', 'تعذّر إلغاء حجز انتهت مدته.'],
  reservation_request_task_failed: ['A reservation request did not get its follow-up task.', 'طلب حجز لم تُنشأ له مهمة متابعة.'],
  assistant_handover_failed: ['The assistant could not hand a conversation to a person.', 'تعذّر على المساعد تحويل محادثة إلى موظف.'],
  assistant_handover_unassigned: ['The assistant handed over a conversation, but nobody was free to take it.', 'حوّل المساعد محادثة، لكن لم يكن أحد متاحاً لاستلامها.'],
  assistant_sequence_stop_failed: ['An automatic follow-up could not be stopped after the client replied.', 'تعذّر إيقاف متابعة تلقائية بعد رد العميل.'],
  wa_checkin_call_failed: ['A check-in call after a WhatsApp message could not be booked.', 'تعذّر حجز مكالمة متابعة بعد رسالة واتساب.'],
  whatsapp_followup_sent_failed: ['A sent WhatsApp follow-up could not be marked as sent.', 'تعذّر تسجيل متابعة واتساب أُرسلت على أنها أُرسلت.'],
  manychat_signal_failed: ['A message from an old messaging connection could not be read.', 'تعذّرت قراءة رسالة من ربط مراسلة قديم.'],
};

const GENERAL: Pair = ['Part of the system could not finish its work.', 'تعذّر على جزء من النظام إكمال عمله.'];
const TODO: Pair = ['Ask your technical admin to check it.', 'اطلب من المسؤول التقني في شركتك فحصه.'];

/** The alert in plain words; an unknown kind gets the general sentence, never its code. */
export function alertWords(kind: string | null | undefined, isAr: boolean): AlertWords {
  const pair = (kind && Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : null) ?? GENERAL;
  return { what: pair[isAr ? 1 : 0], todo: TODO[isAr ? 1 : 0] };
}
