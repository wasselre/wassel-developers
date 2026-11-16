import { Sparkles } from 'lucide-react';

/**
 * Says on screen that the AI filled a field, or guessed it (UI-S7-5): 14 px in earth, the words visible, the icon
 * hidden from screen readers. Used beside a field's label and in the file's notes.
 */
export function AiMark({ guessed = false, isAr }: { guessed?: boolean; isAr: boolean }) {
  const words = guessed ? (isAr ? 'تخمين' : 'Guess') : (isAr ? 'ملأه الذكاء الاصطناعي' : 'Filled by AI');
  return (
    <span className="inline-flex items-center gap-1 text-sm font-medium text-brand-earth" data-ai-mark={guessed ? 'guess' : 'filled'}>
      <Sparkles size={14} className="text-copper shrink-0" aria-hidden="true" />
      <span>{words}</span>
    </span>
  );
}
