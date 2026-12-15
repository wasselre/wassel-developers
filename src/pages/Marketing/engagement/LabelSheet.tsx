import { useState } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { Tick } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useStandardLanguage } from '@/components/ui/standard/language';
import type { ThreadItem } from '@/lib/marketingEngagement/api';
import { SENTIMENT, reasonText, topicWord } from '@/lib/marketingEngagement/words';

export interface Reading { sentiment: 'positive' | 'neutral' | 'negative'; topics: string[]; buying: boolean; question: boolean }

/**
 * A person records or corrects what a comment says (P3: a short task in a sheet). A person's reading is never replaced
 * by the AI's later reading of the same words.
 */
export function LabelSheet({ item, topics, onClose, onSave }: {
  item: ThreadItem; topics: string[]; onClose: () => void; onSave: (reading: Reading) => Promise<void>;
}) {
  const language = useStandardLanguage();
  const text = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [sentiment, setSentiment] = useState<Reading['sentiment'] | ''>(item.sentiment ?? '');
  const [chosen, setChosen] = useState<string[]>(item.topics ?? []);
  const [buying, setBuying] = useState(Boolean(item.buying_signal));
  const [question, setQuestion] = useState(Boolean(item.is_question));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!sentiment) return;
    setBusy(true); setError('');
    try { await onSave({ sentiment, topics: chosen, buying, question }); } catch (e) { setError(reasonText(e, language)); } finally { setBusy(false); }
  };
  return (
    <Overlay open onClose={onClose} title={item.read_by ? text('تصحيح القراءة', 'Correct the reading') : text('تسجيل الرأي', 'Record the opinion')}
      primary={{ label: text('حفظ القراءة', 'Save the reading'), onClick: save, busy, disabledReason: sentiment ? undefined : text('اختر الرأي أولًا.', 'Choose the opinion first.') }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="eng-sheet">
        {item.body && <blockquote className="eng-quote"><bdi>{item.body}</bdi></blockquote>}
        {error && <p className="eng-reason" role="alert">{error}</p>}
        <ChoiceButtons label={text('الرأي', 'Opinion')} value={sentiment} onChange={(v) => setSentiment(v as Reading['sentiment'])}
          options={(['positive', 'neutral', 'negative'] as const).map((k) => ({ value: k, label: text(...SENTIMENT[k]) }))} />
        <fieldset className="eng-ticks">
          <legend>{text('المواضيع', 'Topics')}</legend>
          {topics.map((topic) => <Tick key={topic} label={topicWord(topic, language)} checked={chosen.includes(topic)}
            onChange={(on) => setChosen((c) => (on ? [...c, topic] : c.filter((x) => x !== topic)))} />)}
        </fieldset>
        <div className="eng-ticks eng-ticks--two">
          <Tick label={text('فيه سؤال', 'Asks a question')} checked={question} onChange={setQuestion} />
          <Tick label={text('فيه اهتمام بالشراء', 'Shows buying interest')} checked={buying} onChange={setBuying} />
        </div>
      </div>
    </Overlay>
  );
}
