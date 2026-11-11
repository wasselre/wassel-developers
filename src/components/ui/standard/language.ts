import { useAppStore } from '@/stores/appStore';

export type StandardLanguage = 'ar' | 'en';

export function useStandardLanguage(): StandardLanguage {
  return useAppStore((state) => state.language) === 'en' ? 'en' : 'ar';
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
