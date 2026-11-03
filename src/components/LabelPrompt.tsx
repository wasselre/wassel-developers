import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { labelQuestions, validLabelAnswer } from '@/lib/translateLabel';
import { useAppStore } from '@/stores/appStore';

/**
 * Asks for the other language of a label while this deployment has no
 * translator (translateLabel.ts). Mounted once, in App: every name in the
 * system has an Arabic and an English version, and the slug derives from the
 * English one, so a copy of the typed text is never saved in its place.
 */
export default function LabelPrompt() {
  const question = useSyncExternalStore(labelQuestions.subscribe, labelQuestions.current);
  const isAr = useAppStore((s) => s.language === 'ar');
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);

  useEffect(() => { setValue(''); setInvalid(false); }, [question]);

  if (!question) return null;
  const { ask, input } = question;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const answer = value.trim();
    if (!validLabelAnswer(answer, ask)) { setInvalid(true); return; }
    question.answer(answer);
  };

  return (
    <Modal
      open
      onClose={question.cancel}
      title={ask === 'en' ? (isAr ? 'الاسم بالإنجليزية' : 'English name') : (isAr ? 'الاسم بالعربية' : 'Arabic name')}
    >
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-charcoal/70">
          {isAr
            ? `لكل اسم في النظام نسخة عربية وأخرى إنجليزية. اكتب «${input}» باللغة ${ask === 'en' ? 'الإنجليزية' : 'العربية'}.`
            : `Every name in the system has an Arabic and an English version. Type "${input}" in ${ask === 'en' ? 'English' : 'Arabic'}.`}
        </p>
        <input
          autoFocus
          className="form-input"
          dir={ask === 'en' ? 'ltr' : 'rtl'}
          value={value}
          onChange={(e) => { setValue(e.target.value); setInvalid(false); }}
          aria-label={ask === 'en' ? (isAr ? 'الاسم بالإنجليزية' : 'English name') : (isAr ? 'الاسم بالعربية' : 'Arabic name')}
          aria-invalid={invalid}
        />
        {invalid && (
          <p role="alert" className="text-xs text-red-600">
            {ask === 'en'
              ? (isAr ? 'اكتب الاسم بحروف إنجليزية.' : 'Use English letters.')
              : (isAr ? 'اكتب الاسم بحروف عربية.' : 'Use Arabic letters.')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={question.cancel}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
          <Button type="submit" disabled={!value.trim()}>{isAr ? 'حفظ' : 'Save'}</Button>
        </div>
      </form>
    </Modal>
  );
}
