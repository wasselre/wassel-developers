// HQ has no app store. The shared design-standard components read the person's language from `@/stores/appStore`, which
// also opens the app's database client, so HQ's Vite config points that import here. HQ passes its own language through
// StandardLanguageProvider; this store only satisfies the import. It has no signed-in person (no authUid), so standard
// pieces that read one (SearchPicker, useDraft, useScopedDraft) need HQ's own wiring before HQ uses them.
import { create } from 'zustand';

export const useAppStore = create<{ language: 'ar' | 'en' }>(() => ({ language: 'ar' }));
