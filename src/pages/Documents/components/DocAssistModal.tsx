import { useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState } from '@/components/ui/standard/States';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Copy,
  Expand,
  Languages,
  Loader2,
  PenLine,
  Shrink,
  Text,
  Wand2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { requestDocAssist, type AssistAction } from '@/lib/documents/assist';

interface Props {
  open: boolean;
  /** Selected text captured when the modal opened (empty = nothing selected). */
  selectionText: string;
  docTitle: string;
  context: string;
  onClose: () => void;
  /** Replace the original selection with the result. */
  onReplace: (result: string) => void;
  /** Insert the result after the selection. */
  onInsertBelow: (result: string) => void;
}

type Phase = 'pick' | 'busy' | 'result';

const ACTIONS: Array<{ id: AssistAction; icon: LucideIcon }> = [
  { id: 'rewrite', icon: PenLine },
  { id: 'improve', icon: Wand2 },
  { id: 'summarize', icon: Text },
  { id: 'expand', icon: Expand },
  { id: 'shorten', icon: Shrink },
];

/**
 * AI assistant for selected text — pick an action, review the result, then
 * Replace / Insert below / Copy. Never auto-applies: the user always reviews
 * before the document changes.
 */
export default function DocAssistModal({
  open,
  selectionText,
  docTitle,
  context,
  onClose,
  onReplace,
  onInsertBelow,
}: Props) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>('pick');
  const [result, setResult] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorAttempt, setErrorAttempt] = useState(0);
  /** The last request, so a failure can be retried as it was asked. */
  const [lastRun, setLastRun] = useState<{ action: AssistAction; targetLang?: 'ar' | 'en' } | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const reset = () => {
    setPhase('pick');
    setResult('');
    setError(null);
    setCopied(false);
  };
  const close = () => {
    reset();
    onClose();
  };

  const run = async (action: AssistAction, targetLang?: 'ar' | 'en') => {
    setPhase('busy');
    setError(null);
    setLastRun({ action, targetLang });
    try {
      const out = await requestDocAssist({
        action,
        text: selectionText,
        docTitle,
        context,
        targetLang,
      });
      setResult(out);
      setPhase('result');
    } catch (err) {
      // Nothing in the document changed; the reason stays here with a retry of the same request.
      setError(err instanceof Error ? err.message : String(err));
      setErrorAttempt((n) => n + 1);
      setPhase('pick');
    }
  };

  const copyResult = async () => {
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const busy = phase === 'busy';
  const hasSelection = selectionText.trim().length > 0;
  const optionClass = 'w-full min-h-(--standard-tap-phone) md:min-h-(--standard-tap-computer) flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-(--standard-cream) hover:bg-(--standard-cream) text-start transition-colors focus-visible:outline-2 focus-visible:outline-(--standard-copper)';

  return (
    <Overlay
      open={open}
      onClose={close}
      closeBlocked={busy}
      title={t('doc.assist.title')}
      // With a result, putting it in place of the selection is the one main action; inserting below is the other.
      primary={phase === 'result' ? { label: t('doc.assist.replace'), onClick: () => { onReplace(result); close(); } } : undefined}
      secondary={phase === 'result' ? { label: t('doc.assist.insert_below'), onClick: () => { onInsertBelow(result); close(); } } : undefined}
    >
      {!hasSelection ? (
        <EmptyState message={t('doc.assist.empty_selection')} />
      ) : busy ? (
        <div className="flex flex-col items-center gap-3 py-10" role="status" aria-live="polite">
          <Loader2 size={28} className="animate-spin text-(--standard-earth)" aria-hidden />
          <p className="text-sm text-(--standard-earth)">{t('doc.assist.busy')}</p>
        </div>
      ) : phase === 'result' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-bold text-charcoal">{t('doc.assist.result_title')}</h4>
          {/* The result is shown in the document's own font, the way it will read once placed. */}
          <div
            dir="auto"
            className="rounded-xl border border-(--standard-cream) bg-(--standard-cream) p-4 text-sm text-charcoal leading-relaxed whitespace-pre-wrap max-h-72 overflow-y-auto"
            style={{ fontFamily: "Tajawal, Arial, sans-serif" }}
          >
            {result}
          </div>
          {error && <FailureBanner message={error} attempt={errorAttempt} onClose={() => setError(null)} />}
          <div className="flex flex-wrap gap-2">
            <Button tone="secondary" icon={copied ? <Check aria-hidden /> : <Copy aria-hidden />} onClick={() => void copyResult()}>
              {copied ? t('doc.assist.copied') : t('doc.assist.copy')}
            </Button>
            <Button tone="quiet" onClick={reset}>{t('doc.assist.back')}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div
            dir="auto"
            className="rounded-xl border border-(--standard-cream) px-3 py-2 text-xs text-(--standard-earth) leading-relaxed max-h-20 overflow-hidden"
            style={{ fontFamily: "Tajawal, Arial, sans-serif" }}
          >
            {selectionText.slice(0, 220)}
            {selectionText.length > 220 ? '…' : ''}
          </div>

          {error && (
            <FailureBanner
              message={error}
              attempt={errorAttempt}
              onRetry={lastRun ? () => run(lastRun.action, lastRun.targetLang) : undefined}
              onClose={() => setError(null)}
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {ACTIONS.map(({ id, icon: Icon }) => (
              <button key={id} type="button" onClick={() => void run(id)} className={optionClass}>
                <Icon size={16} className="text-(--standard-earth) shrink-0" aria-hidden />
                <span className="text-sm font-bold text-charcoal">{t(`doc.assist.action.${id}`)}</span>
              </button>
            ))}
          </div>
          {/* Translate: two explicit directions. */}
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl border border-(--standard-cream)" role="group" aria-label={t('doc.assist.action.translate')}>
            <Languages size={16} className="text-(--standard-earth) shrink-0" aria-hidden />
            <span className="text-sm font-bold text-charcoal flex-1">{t('doc.assist.action.translate')}</span>
            <Button tone="secondary" onClick={() => void run('translate', 'ar')}>{t('doc.assist.to_ar')}</Button>
            <Button tone="secondary" onClick={() => void run('translate', 'en')}>{t('doc.assist.to_en')}</Button>
          </div>
        </div>
      )}
    </Overlay>
  );
}
