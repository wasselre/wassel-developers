import { supabase } from '@/lib/supabase';
import {
  DEFAULT_COMPLIANCE_SETTINGS,
  normalizeRegaLicence,
  type ComplianceSettings,
  type PreflightInput,
} from './preflight';

export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export interface MarketingComplianceContext extends PreflightInput {
  subjectName?: string;
  contentId?: string;
  campaignId?: string;
  projectId?: string;
  contentRegaLicence?: string | null;
  projectRegaLicence?: string | null;
  reviewStatus?: ReviewStatus | null;
  reviewReason?: string | null;
  /** The licence a campaign manager recorded for this campaign's ads, and whether they confirmed it is shown. */
  campaignRegaLicence?: string | null;
  regaShownInAds?: boolean;
  /** The largest amount Wassel approved for this subject; null when none, or approved without an amount. */
  approvedAmountSar?: number | null;
  /** Set on a review whose subject can no longer be read. */
  unavailable?: boolean;
}

export interface ReviewSubject {
  kind: 'post' | 'campaign';
  ref: string;
  platform: string;
  amountSar?: number;
}

export interface AdReview extends Partial<MarketingComplianceContext> {
  id: string;
  subject_kind: 'post' | 'campaign';
  subject_ref: string;
  platform: string;
  amount?: number | string | null;
  status: ReviewStatus;
  reason?: string | null;
  requested_by?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at: string;
}

function client() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export async function loadComplianceContext(subject: Omit<ReviewSubject, 'amountSar'>): Promise<MarketingComplianceContext> {
  const { data, error } = await client().rpc('app_marketing_compliance_context', {
    p_kind: subject.kind,
    p_ref: subject.ref,
    p_platform: subject.platform,
  });
  if (error) throw error;
  const row = object(data);
  const settings = object(row.settings);
  return {
    ...row,
    kind: row.kind === 'campaign' ? 'campaign' : 'post',
    captionText: typeof row.captionText === 'string' ? row.captionText : '',
    settings: {
      first_campaign_review: typeof settings.first_campaign_review === 'boolean'
        ? settings.first_campaign_review
        : DEFAULT_COMPLIANCE_SETTINGS.first_campaign_review,
      review_threshold_sar: Number(settings.review_threshold_sar ?? DEFAULT_COMPLIANCE_SETTINGS.review_threshold_sar),
      banned_phrases: Array.isArray(settings.banned_phrases)
        ? settings.banned_phrases.filter((item): item is string => typeof item === 'string')
        : [],
    } satisfies ComplianceSettings,
  } as MarketingComplianceContext;
}

/** Records the licence a campaign's ads carry and whether it is shown in them (campaigns.manage). */
export async function confirmCampaignRega(campaignId: string, licence: string, shownInAds: boolean): Promise<void> {
  const { error } = await client().rpc('app_marketing_campaign_rega_confirm', { p_campaign: campaignId, p_licence: licence, p_shown: shownInAds });
  if (error) throw error;
}

export async function saveContentRegaLicence(contentId: string, licence: string): Promise<string | null> {
  const normalized = normalizeRegaLicence(licence) || null;
  const { data, error } = await client().rpc('app_marketing_rega_save', {
    p_content: contentId,
    p_licence: normalized,
  });
  if (error) throw error;
  const saved = object(data).rega_ad_licence;
  return typeof saved === 'string' ? saved : null;
}

export async function requestReview(subject: ReviewSubject): Promise<string> {
  const { data, error } = await client().rpc('app_ad_review_request', {
    p_kind: subject.kind,
    p_ref: subject.ref,
    p_platform: subject.platform,
    p_amount: subject.amountSar ?? null,
  });
  if (error) throw error;
  return String(data);
}

export async function listAdReviews(status: ReviewStatus): Promise<AdReview[]> {
  const { data, error } = await client().rpc('app_ad_reviews_list', { p_status: status });
  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return rows.map(value => {
    const row = object(value);
    return object(row.app_ad_reviews_list).id ? object(row.app_ad_reviews_list) : row;
  }) as unknown as AdReview[];
}

/** `expectedAmount` is the amount the reviewer saw; the database refuses an approval if the request changed since. */
export async function decideAdReview(id: string, approve: boolean, reason: string, expectedAmount?: number | null): Promise<void> {
  const { error } = await client().rpc('app_ad_review_decide', {
    p_id: id,
    p_approve: approve,
    p_reason: reason.trim() || null,
    p_expected_amount: expectedAmount ?? null,
  });
  if (error) throw error;
}

export function complianceErrorText(error: unknown, ar = true): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (/Permission required|permission denied|row-level security|42501/i.test(raw)) {
    return ar ? 'ليست لديك صلاحية لهذا الإجراء. اطلبها من مسؤول مساحة العمل.' : 'You do not have permission for this. Ask your workspace administrator.';
  }
  if (/Failed to fetch|NetworkError|Load failed|network request failed/i.test(raw)) {
    return ar ? 'تعذر الاتصال. تحقق من الإنترنت؛ لم يُنفذ التغيير، ثم أعد المحاولة.' : 'Could not connect. Check your connection; no change was made, then try again.';
  }
  if (/REGA licence|7 to 12/i.test(raw)) {
    return ar ? 'رقم ترخيص الإعلان العقاري يجب أن يتكون من 7 إلى 12 رقماً فقط.' : 'The REGA advertising licence must contain 7 to 12 digits only.';
  }
  if (/review_amount_changed/i.test(raw)) {
    return ar ? 'تغيّر مبلغ هذه المراجعة منذ فتحها. حدّث القائمة وراجع المبلغ الجديد قبل الاعتماد.' : 'The amount of this review changed since you opened it. Refresh the list and check the new amount before approving.';
  }
  if (/needs its amount/i.test(raw)) {
    return ar ? 'حدد ميزانية الحملة قبل طلب المراجعة.' : 'Set the campaign budget before asking for a review.';
  }
  if (/rejection reason/i.test(raw)) {
    return ar ? 'اكتب سبب الرفض ليصل إلى صاحب الإعلان.' : 'Write a rejection reason for the advertiser.';
  }
  if (/Supabase is not configured/i.test(raw)) {
    return ar ? 'التطبيق غير متصل بقاعدة بياناته. أبلغ المسؤول.' : 'The app is not connected to its database. Tell your administrator.';
  }
  return ar
    ? 'تعذر إكمال العملية. لم يُعتمد التغيير؛ أعد المحاولة، واطلب مساعدة المسؤول إن تكرر الأمر.'
    : 'The operation could not be completed. No change was confirmed; try again or ask your administrator if it persists.';
}
