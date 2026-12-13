/**
 * Level Zero phase 4: a task created by a sequence step or an appointment
 * reminder carries the catalog's suggested message. In "task" mode a person
 * sends it (nothing is sent automatically); this card shows the step and the
 * text to copy.
 */
import { useState } from 'react';
import { Check, Copy, ListOrdered, MessageSquareText } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCompanyName } from '@/lib/companyProfile/client';
import { Button } from '@/components/ui/standard/Button';
import { Num } from '@/components/ui/standard/Num';
import '../followups.css';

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
    <section className="fu-card" data-testid="suggested-message" aria-label={isAr ? 'الرسالة المقترحة' : 'Suggested message'}>
      {step && (
        <h2 className="fu-card__title">
          <span className="fu-icon" aria-hidden="true"><ListOrdered /></span>
          {isAr ? <>خطوة <Num>{step}</Num>{steps ? <> من <Num>{steps}</Num></> : ''} في سلسلة المتابعة</> : <>Follow-up sequence step <Num>{step}</Num>{steps ? <> of <Num>{steps}</Num></> : ''}</>}
          {typeof draft.sequence_day === 'number' && <span className="fu-meta"> · {isAr ? 'اليوم ' : 'day '}<Num>{draft.sequence_day}</Num></span>}
        </h2>
      )}
      {message && (
        <div className="fu-quote fu-stack">
          <p className="fu-row fu-strong">
            <span className="fu-icon" aria-hidden="true"><MessageSquareText /></span> {isAr ? 'الرسالة المقترحة (تُرسل يدوياً)' : 'Suggested message (sent by you)'}
          </p>
          <p className="fu-paragraph currency-letters" dir="auto">{message}</p>
          <div>
            <Button tone="secondary" icon={copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} onClick={() => void copy()}>
              {copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ الرسالة' : 'Copy message')}
            </Button>
          </div>
        </div>
      )}
      {step && (
        <p className="fu-hint">{isAr
          ? 'إن ردّ العميل تتوقف السلسلة وتصبح المتابعة عادية. إن لم يرد تستمر السلسلة بخطوتها التالية.'
          : 'If the customer replies the sequence stops and normal follow-up resumes. Without a reply the next step follows.'}</p>
      )}
    </section>
  );
}
