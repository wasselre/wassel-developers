import type { InboxLastMessage } from './client';
const locale = (ar: boolean) => ar ? 'ar-SA' : 'en-GB';
const day = (at: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(at));
export function chatClock(at: string, ar: boolean) {
  return new Date(at).toLocaleTimeString(locale(ar), { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit' });
}
export function chatDay(at: string, ar: boolean, now = new Date()) {
  if (day(at) === day(now.toISOString())) return ar ? 'اليوم' : 'Today';
  if (day(at) === day(new Date(now.getTime() - 86400000).toISOString())) return ar ? 'أمس' : 'Yesterday';
  return new Date(at).toLocaleDateString(locale(ar), { timeZone: 'Asia/Riyadh', calendar: 'gregory', day: 'numeric', month: 'short', year: new Date(at).getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
export function chatListTime(at: string | null | undefined, ar: boolean, now = new Date()) {
  if (!at) return '';
  return day(at) === day(now.toISOString()) ? chatClock(at, ar) : chatDay(at, ar, now);
}
export function lastMessageText(message: InboxLastMessage | null | undefined, ar: boolean) {
  if (!message) return ar ? 'لا توجد رسائل بعد' : 'No messages yet';
  const text = message.text.trim().replace(/\s+/g, ' ');
  const kind = message.kind;
  const fallback = kind === 'image' || kind === 'sticker' ? ar ? 'صورة' : 'Photo' : kind === 'audio' || kind === 'voice' ? ar ? 'رسالة صوتية' : 'Voice message' : kind === 'video' ? ar ? 'فيديو' : 'Video' : kind === 'file' || kind === 'attachment' ? ar ? 'مرفق' : 'Attachment' : ar ? 'رسالة تفاعلية' : 'Interactive message';
  return (message.direction === 'out' ? ar ? 'أنت: ' : 'You: ' : '') + (text || fallback);
}
