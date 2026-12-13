/** What the writing-profile screens say about a profile: its status, its goals by name, and how its samples came out. */
import { POST_GOALS, type ProfileSample } from '@/lib/studioWriter/core';
import type { ProfileStatus } from '@/lib/studioWriter/client';

export const STATUS: Record<ProfileStatus, { ar: string; en: string; tone: string }> = {
  building: { ar: 'يُبنى الآن', en: 'Being drafted', tone: 'purple' },
  draft: { ar: 'ينتظر موافقتك', en: 'Waiting for approval', tone: 'attention' },
  approved: { ar: 'معتمد', en: 'Approved', tone: 'success' },
  archived: { ar: 'مؤرشف', en: 'Archived', tone: 'neutral' },
  failed: { ar: 'تعثّر', en: 'Failed', tone: 'danger' },
};

export const goalLabel = (key: string, ar: boolean) => {
  const goal = POST_GOALS.find((g) => g.key === key);
  return goal ? (ar ? goal.label_ar : goal.label_en) : key;
};

export const samplePassed = (x: ProfileSample) => !x.fact_issues.length && !x.shape_issues.length;

/** «نجحت 2 من 3». */
export const samplesText = (samples: ProfileSample[], ar: boolean) => {
  const passed = samples.filter(samplePassed).length;
  return ar ? `نجحت ${passed} من ${samples.length}` : `${passed} of ${samples.length} passed`;
};
