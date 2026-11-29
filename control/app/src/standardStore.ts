// HQ has no app store. The shared design-standard components read the person's language from `@/stores/appStore`, which
// also opens the app's database client, so HQ's Vite config points that import here. HQ passes its own language through
// StandardLanguageProvider; this store only satisfies the import.
import { create } from 'zustand';

export const useAppStore = create<{ language: 'ar' | 'en' }>(() => ({ language: 'ar' }));
