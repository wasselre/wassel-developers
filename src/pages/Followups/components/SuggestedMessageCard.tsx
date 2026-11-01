/**
 * Level Zero phase 4: a task created by a sequence step or an appointment
 * reminder carries the catalog's suggested message. In "task" mode a person
 * sends it (nothing is sent automatically); this card shows the step and the
 * text to copy.
 */
import { useState } from 'react';
import { Copy, ListOrdered, MessageSquareText } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCompanyName } from '@/lib/companyProfile/client';

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{\{(\w+)\}\}/g, (all, key: string) => values[key] ?? all);

export default function SuggestedMessageCard({ draft, client, isAr }: {
  draft: Record<string, unknown>; client: Record<string, unknown> | null; isAr: boolean;
}) {
  const users = useAppStore((s) => s.users);
  const companyName = useCompanyName(isAr);
  const [copied, setCopied] = useState(false);
  const step = typeof draft.sequence_step === 'number' ? draft.sequence_step : null;
  const steps = typeof draft.sequence_steps === 'number' ? draft.sequence_steps : null;
  const raw = (isAr ? draft.suggested_message_ar : draft.suggested_message_en) ?? draft.suggested_message_ar ?? draft.suggested_message_en;
  if (!step && typeof raw !== 'string') return null;
  const repId = Array.isArray(draft.sales_rep) ? draft.sales_rep[0] : draft.sales_rep;
  const rep = users.find((u) => u.id === repId);
  const message = typeof raw === 'string'
    ? fill(raw, { company: companyName, salesperson: (isAr ? rep?.name_ar : rep?.name_en) || rep?.name_ar || '', client: String(client?.client_name ?? '') })
    : null;
  const copy = async () => {
    if (!message) return;
    try { await navigator.clipboard.writeText(message); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard unavailable */ }
  };
  return (
    <section className="card p-4 space-y-2" data-testid="suggested-message">
      {step && (
        <p className="flex items-center gap-2 text-sm font-semibold text-chocolate">
          <ListOrdered size={16} className="text-copper" />
          {isAr ? `خطوة ${step}${steps ? ` من ${steps}` : ''} في سلسلة المتابعة` : `Follow-up sequence step ${step}${steps ? ` of ${steps}` : ''}`}
          {typeof draft.sequence_day === 'number' && <span className="text-xs font-normal text-charcoal/55">· {isAr ? `اليوم ${draft.sequence_day}` : `day ${draft.sequence_day}`}</span>}
        </p>
      )}
      {message && (
        <div className="rounded-xl border border-sand bg-cream/60 p-3">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[#6B4226]">
            <MessageSquareText size={14} /> {isAr ? 'الرسالة المقترحة (تُرسل يدوياً)' : 'Suggested message (sent by you)'}
            {typeof draft.suggested_template === 'string' && <code className="text-[10px] font-normal text-charcoal/40">{draft.suggested_template}</code>}
          </p>
          <p className="whitespace-pre-wrap text-sm text-charcoal" dir="auto">{message}</p>
          <button type="button" onClick={() => void copy()} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-copper hover:underline">
            <Copy size={13} /> {copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ الرسالة' : 'Copy message')}
          </button>
        </div>
      )}
      {step && (
        <p className="text-xs text-charcoal/55">{isAr
          ? 'إن ردّ العميل تتوقف السلسلة وتصبح المتابعة عادية. إن لم يرد تستمر السلسلة بخطوتها التالية.'
          : 'If the customer replies the sequence stops and normal follow-up resumes. Without a reply the next step follows.'}</p>
      )}
    </section>
  );
}
