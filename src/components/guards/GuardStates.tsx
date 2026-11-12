import { useState } from 'react';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { useAccessStore } from '@/lib/access/useAccess';

const TEXT = {
  ar: {
    checking: 'جارٍ التحقق من صلاحيتك…',
    failed: 'تعذّر التحقق من صلاحيتك لهذه الصفحة، فلم تُفتح. لم يتغيّر شيء. أعد المحاولة.',
  },
  en: {
    checking: 'Checking your access…',
    failed: 'We could not check your access to this page, so it did not open. Nothing changed. Try again.',
  },
} as const;

/** BW-FA-1 (b): while a guard waits for the person's access, the standard loading state (S2), never a blank page. */
export function GuardWaiting() {
  const language = useStandardLanguage();
  return (
    <div className="p-4 md:p-6" data-guard="waiting">
      <LoadingShapes variant="list" label={TEXT[language].checking} />
    </div>
  );
}

/**
 * BW-FA-1 (a): the access read failed (or did not answer in time, RV-FA-1), so the guard cannot know whether this
 * person holds the page. It never says "no access" then: it says the check failed and reads access again.
 */
export function GuardCheckFailed() {
  const language = useStandardLanguage();
  const [attempt, setAttempt] = useState(1);
  const retry = async () => {
    await useAccessStore.getState().load(true);
    if (useAccessStore.getState().status === 'error') {
      setAttempt((n) => n + 1);
      throw new Error(useAccessStore.getState().error || 'access check failed');
    }
  };
  return (
    <div className="p-4 md:p-6" data-guard="check-failed">
      <FailedState message={TEXT[language].failed} onRetry={retry} attempt={attempt} />
    </div>
  );
}

export const guardText = TEXT;
