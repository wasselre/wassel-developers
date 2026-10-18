// Why a follow-up task exists, in the rep's words (owner, 2026-10-18): every
// WhatsApp follow-up says what led to it and what to write, on the My Work
// card, in the chat popup and on the result form. Read from the rule the
// engine stamps on the task (`next_action_rule`), the sequence step and the
// WhatsApp state; the live catalog supplies the sequence day and its
// suggested message.

import type { SequenceConfig } from './types';

export interface FollowupReason {
  /** What happened and what this task asks for. */
  ar: string;
  en: string;
  /** The catalog's suggested message for a sequence step, when it has one. */
  suggestion_ar?: string;
  suggestion_en?: string;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

const ORDINAL_AR = ['الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة'];

/**
 * The reason for a follow-up, or null when nothing specific is known (the
 * caller then shows the type's own objective).
 */
export function followupReason(data: Record<string, unknown>, sequences?: Record<string, SequenceConfig>, salesperson?: string | null): FollowupReason | null {
  const fill = (m: string) => (salesperson ? m.replace(/\{\{\s*salesperson\s*\}\}/g, salesperson) : m);
  if (str(data.whatsapp_state) === 'replied') {
    return { ar: 'العميل ردّ على واتساب — أكمل المحادثة ثم سجّل النتيجة', en: 'The client replied on WhatsApp — continue the conversation, then record the result' };
  }
  const rule = str(data.next_action_rule) ?? '';

  const seq = /^sequence:([a-z_]+):step(\d+)$/.exec(rule);
  if (seq) {
    const key = seq[1] ?? '';
    const index = Number(seq[2]) - 1;
    const step = sequences?.[key]?.steps?.[index];
    const total = sequences?.[key]?.steps?.length;
    const nth = ORDINAL_AR[index] ?? String(index + 1);
    const of = total ? ` من ${total}` : '';
    const ofEn = total ? ` of ${total}` : '';
    const day = step && step.day > 0 ? ` (اليوم ${step.day})` : '';
    const dayEn = step && step.day > 0 ? ` (day ${step.day})` : '';
    const withSuggestion = (r: FollowupReason): FollowupReason => ({
      ...r,
      ...(step?.message_ar ? { suggestion_ar: fill(step.message_ar) } : {}),
      ...(step?.message_en ? { suggestion_en: fill(step.message_en) } : {}),
    });
    if (key === 'unknown_interest') {
      return withSuggestion(index === 0
        ? { ar: 'لم يرد على مكالمتين — رسالة تعريف: عرّف بنفسك واسأله متى يناسبه الاتصال', en: "Didn't answer two calls — introduction: introduce yourself and ask when suits them for a call" }
        : { ar: `لم نتمكن من الوصول إليه — الرسالة ${nth}${of}${day}: اسأله إن كان ما زال يبحث عن عقار`, en: `Never reached — message ${index + 1}${ofEn}${dayEn}: ask whether they are still looking for a property` });
    }
    if (key === 'interested_silent') {
      return withSuggestion({ ar: `سُجّل مهتماً ثم توقف عن الرد — الرسالة ${nth}${of}${day}: اسأله إن كان المشروع ما زال يناسبه`, en: `Interested, then stopped answering — message ${index + 1}${ofEn}${dayEn}: ask whether the project still suits them` });
    }
    const label = sequences?.[key];
    return withSuggestion({ ar: `${label?.label_ar ?? 'تسلسل متابعة'} — الرسالة ${nth}${of}${day}`, en: `${label?.label_en ?? 'Follow-up sequence'} — message ${index + 1}${ofEn}${dayEn}` });
  }

  const cat = /^catalog:([a-z_]+)\.([a-z_]+)$/.exec(rule);
  if (cat) {
    const [, from, outcome] = cat;
    if (outcome === 'no_response') {
      const attempt = Number(data.whatsapp_attempt_number) || 2;
      return attempt >= 2
        ? { ar: 'لم يرد على رسالتنا السابقة خلال 24 ساعة — المحاولة الثانية: ذكّره بلطف واسأله عن رأيه', en: "No reply to our last message within 24 hours — second attempt: a gentle reminder asking what they think" }
        : { ar: 'لم يرد على رسالتنا السابقة — أرسل رسالة متابعة', en: 'No reply to our last message — send a follow-up' };
    }
    if (from === 'missed_call_callback' && outcome === 'no_answer') {
      return { ar: 'اتصل بنا ولم نصل إليه عند معاودة الاتصال — راسله على واتساب واسأله متى يناسبه الاتصال', en: "They called us and we couldn't reach them on the callback — message them and ask when suits them for a call" };
    }
    if (outcome === 'interested') {
      if (from === 'appointment_booking_call') {
        return { ar: 'سُجّل «مهتم» في مكالمة الحجز — متابعة بعد يومين: اسأله عن رأيه في المشروع المرسل', en: 'Marked interested on the booking call — 2-day check-in: ask what they think of the project we sent' };
      }
      if (from === 'whatsapp_follow_up') {
        return { ar: 'ردّ مهتماً على واتساب — متابعة بعد 5 أيام: اسأله إن كان يرغب بحجز زيارة', en: 'Replied interested on WhatsApp — 5-day check-in: ask whether they would like to book a visit' };
      }
      return { ar: 'سُجّل «مهتم» — رسالة متابعة مجدولة: اسأله عن رأيه وإن كان يرغب بزيارة', en: 'Marked interested — scheduled check-in: ask what they think and whether they want a visit' };
    }
    if (outcome === 'recontact_later') {
      return { ar: 'طلب العميل التواصل في هذا الوقت', en: 'The client asked to be contacted at this time' };
    }
    if (outcome === 'no_message_sent') {
      return { ar: 'لم تُرسل الرسالة في المرة السابقة — أعيدت جدولتها', en: 'The previous message was not sent — rescheduled' };
    }
  }
  if (str(data.escalation_reason) === 'whatsapp_no_response_5d') {
    return { ar: 'لم يرد على واتساب — حاول الاتصال', en: 'No reply on WhatsApp — try calling' };
  }
  return null;
}

/** The number a WhatsApp follow-up is answered on: the rep's sales line, or the unified number (ManyChat). */
export type AnswerLine = 'sales' | 'official';
const ms = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN);

/**
 * Which number to answer on: the unified number when the client replied there
 * (a «العميل ردّ» task with no later client message on the sales line), the
 * sales line otherwise.
 */
export function answerLine(task: Record<string, unknown>, salesChat: Record<string, unknown> | null): AnswerLine {
  if (task.whatsapp_state !== 'replied') return 'sales';
  const replied = ms(task.client_messaged_at);
  const salesIn = salesChat && salesChat.last_message_flow === 'in' ? ms(salesChat.last_message_at) : NaN;
  if (!Number.isNaN(salesIn) && (Number.isNaN(replied) || salesIn >= replied - 5 * 60_000)) return 'sales';
  return 'official';
}
