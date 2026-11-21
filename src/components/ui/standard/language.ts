import { createContext, createElement, useContext, type ReactNode } from 'react';
import { useAppStore } from '@/stores/appStore';

export type StandardLanguage = 'ar' | 'en';

const StandardLanguageContext = createContext<StandardLanguage | null>(null);
/** A public link owns its locale without changing the signed-in person's stored preference. */
export function StandardLanguageProvider({ language, children }: { language: StandardLanguage; children: ReactNode }) {
  return createElement(StandardLanguageContext.Provider, { value: language }, children);
}
export function useStandardLanguage(): StandardLanguage {
  const local = useContext(StandardLanguageContext);
  const stored = useAppStore((state) => state.language) === 'en' ? 'en' : 'ar';
  return local ?? stored;
}

export function standardDirection(language: StandardLanguage) {
  return language === 'ar' ? 'rtl' : 'ltr';
}

export const standardText = {
  ar: {
    back: 'رجوع',
    cancel: 'إلغاء',
    close: 'إغلاق',
    retry: 'إعادة المحاولة',
    running: 'جارٍ التنفيذ…',
    saved: 'تم الحفظ',
    undo: 'تراجع',
  },
  en: {
    back: 'Back',
    cancel: 'Cancel',
    close: 'Close',
    retry: 'Try again',
    running: 'Running…',
    saved: 'Saved',
    undo: 'Undo',
  },
} as const;
