import type { SupabaseClient } from '@supabase/supabase-js';
import { guardedFetch } from '../../../src/lib/isolation/network.js';
import {
  marketingComplianceCapability,
  marketingLandingCheckEnabled,
  permitsMarketingLandingPage,
} from '../../../src/lib/marketingCompliance/capability.js';
import {
  DEFAULT_COMPLIANCE_SETTINGS,
  noopPolicyReader,
  publicHttpsLandingUrl,
  runMarketingPreflight,
  withPolicyAdvice,
  type ComplianceSettings,
  type Issue,
  type PolicyReader,
  type PreflightInput,
  type PreflightResult,
} from '../../../src/lib/marketingCompliance/preflight.js';

export interface PreflightSubject {
  kind: 'post' | 'campaign';
  subjectRef: string;
  platform: string;
  contentId?: string;
  campaignId?: string;
  projectId?: string;
  captionText?: string;
  pictureHasRega?: boolean;
  landingUrl?: string;
  amountSar?: number;
  isFirstCampaign?: boolean;
  isProperty?: boolean;
}

export interface AssertPreflightOptions {
  fetch?: typeof globalThis.fetch;
  landingCheckEnabled?: boolean;
  policyReader?: PolicyReader;
  aiPolicyReadingEnabled?: boolean;
}

export class PreflightBlocked extends Error {
  readonly status = 422;
  readonly issues: Issue[];
  readonly result: PreflightResult;

  constructor(result: PreflightResult) {
    const issues = [...result.blocked];
    if (result.needsWasselReview && !issues.some(issue => issue.code === 'wassel_review_required')) {
      issues.push({ code: 'wassel_review_required', message: 'تحتاج الحملة إلى مراجعة وصل واعتمادها قبل التفعيل' });
    }
    super(issues.map(issue => issue.message).join(' ') || 'تعذر إكمال فحص ما قبل النشر.');
    this.name = 'PreflightBlocked';
    this.issues = issues;
    this.result = result;
  }
}

type Row = Record<string, unknown>;
type ReadClient = Pick<SupabaseClient, 'from' | 'rpc'>;

function object(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
function finite(value: unknown): number | undefined {
  const number = Number(value);
  return value !== null && value !== '' && Number.isFinite(number) ? number : undefined;
}
async function one(query: PromiseLike<{ data: unknown; error: { message: string } | null }>, description: string): Promise<Row> {
  const { data, error } = await query;
  if (error) throw new Error(`${description}: ${error.message}`);
  if (!data) throw new Error(`تعذر العثور على ${description} المطلوب للفحص.`);
  return data as Row;
}
async function optionalOne(query: PromiseLike<{ data: unknown; error: { message: string } | null }>, description: string): Promise<Row | null> {
  const { data, error } = await query;
  if (error) throw new Error(`${description}: ${error.message}`);
  return data ? data as Row : null;
}

export async function loadPreflightInput(client: ReadClient, subject: PreflightSubject): Promise<PreflightInput> {
  if (!subject.subjectRef?.trim() || !['post', 'campaign'].includes(subject.kind)) throw new Error('موضوع فحص النشر غير صحيح.');
  let projectId = subject.projectId;
  let licence: string | undefined;
  let captionText = subject.captionText;
  let landingUrl = subject.landingUrl;
  let amountSar = subject.amountSar;
  let pictureHasRega = subject.pictureHasRega;
  let isFirstCampaign = subject.isFirstCampaign;

  if (subject.kind === 'post') {
    const contentId = subject.contentId ?? subject.subjectRef;
    const content = await one(client.from('mos_content').select('id,project_id,campaign_id,rega_ad_licence,data').eq('id', contentId).maybeSingle(), 'المحتوى');
    const data = object(content.data);
    const approved = object(data.app_approval);
    projectId ??= text(content.project_id);
    const campaignId = subject.campaignId ?? text(content.campaign_id);
    let campaign: Row | null = null;
    if (campaignId) {
      campaign = await one(client.from('mos_campaigns').select('id,project_id,destination_url').eq('id', campaignId).maybeSingle(), 'الحملة');
      projectId ??= text(campaign.project_id);
    }
    licence = text(content.rega_ad_licence);
    captionText ??= text(approved.caption) ?? text(data.caption) ?? text(data.message) ?? '';
    landingUrl ??= text(data.landing_url) ?? text(data.destination_url) ?? text(campaign?.destination_url);
    pictureHasRega ??= approved.picture_has_rega === true || approved.rega_in_picture === true
      || data.picture_has_rega === true || data.rega_in_picture === true ? true : undefined;
  } else {
    const campaignId = subject.campaignId ?? subject.subjectRef;
    const campaign = await one(client.from('mos_campaigns').select('id,project_id,project_ids,destination_url,budget_total,requirements').eq('id', campaignId).maybeSingle(), 'الحملة');
    projectId ??= text(campaign.project_id);
    const requirements = object(campaign.requirements);
    const execution = object(requirements.execution_settings);
    amountSar ??= finite(campaign.budget_total) ?? finite(requirements.lifetime_budget) ?? finite(execution.lifetime_budget);
    landingUrl ??= text(campaign.destination_url) ?? text(execution.destination_url);
    captionText ??= text(requirements.caption) ?? text(execution.caption) ?? '';
    // The licence the campaign's ads carry, confirmed by a campaign manager (app_campaign_rega).
    const confirmed = await optionalOne(client.from('app_campaign_rega').select('licence,shown_in_ads').eq('campaign_id', campaignId).maybeSingle(), 'ترخيص الحملة');
    if (text(confirmed?.licence)) licence = text(confirmed?.licence);
    pictureHasRega ??= confirmed?.shown_in_ads === true || requirements.picture_has_rega === true || requirements.rega_in_picture === true ? true : undefined;
    if (isFirstCampaign === undefined) {
      // First campaign: no other campaign has ever held budget or been approved by Wassel.
      const holds = await client.from('app_ad_holds').select('id').neq('campaign_ref', campaignId).in('status', ['open', 'closed']).limit(1);
      if (holds.error) throw new Error(`تعذر تحديد ما إذا كانت هذه أول حملة: ${holds.error.message}`);
      const reviews = await client.from('app_ad_reviews').select('id').eq('subject_kind', 'campaign').neq('subject_ref', campaignId).eq('status', 'approved').limit(1);
      if (reviews.error) throw new Error(`تعذر تحديد ما إذا كانت هذه أول حملة: ${reviews.error.message}`);
      isFirstCampaign = !(holds.data ?? []).length && !(reviews.data ?? []).length;
    }
  }

  if (projectId && licence === undefined) {
    const project = await optionalOne(client.from('records').select('data').eq('id', projectId).maybeSingle(), 'ترخيص المشروع');
    licence = text(object(project?.data).rega_ad_licence);
  }
  const settingsRow = await optionalOne(client.from('app_marketing_compliance_settings').select('first_campaign_review,review_threshold_sar,banned_phrases').eq('id', true).maybeSingle(), 'إعدادات الامتثال');
  const settings: ComplianceSettings = {
    // Owner rule: these two have no company override. The stored row may only make review stricter.
    first_campaign_review: true,
    review_threshold_sar: Math.min(finite(settingsRow?.review_threshold_sar) ?? DEFAULT_COMPLIANCE_SETTINGS.review_threshold_sar, DEFAULT_COMPLIANCE_SETTINGS.review_threshold_sar),
    banned_phrases: Array.isArray(settingsRow?.banned_phrases) ? settingsRow.banned_phrases.filter((item): item is string => typeof item === 'string') : [],
  };
  const approvedRow = await optionalOne(client.from('app_ad_reviews').select('id,amount').eq('subject_kind', subject.kind).eq('subject_ref', subject.subjectRef).eq('platform', subject.platform).eq('status', 'approved').order('amount', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(), 'حالة المراجعة');
  // An approval covers the amount it was given for; a larger budget needs a new one.
  const approvedAmount = finite(approvedRow?.amount);
  // One recorded without an amount covers only an amount below the review threshold (a first campaign).
  const approvedReview = approvedRow && (approvedAmount !== undefined
    ? amountSar === undefined || approvedAmount >= amountSar
    : (amountSar ?? 0) < settings.review_threshold_sar) ? approvedRow : null;

  return {
    kind: subject.kind,
    isProperty: subject.isProperty ?? true,
    regaLicence: licence,
    captionText: captionText ?? '',
    pictureHasRega,
    landingUrl,
    amountSar,
    isFirstCampaign,
    hasApprovedReview: Boolean(approvedReview),
    settings,
  };
}

export async function assertPreflight(
  client: ReadClient,
  subject: PreflightSubject,
  options: AssertPreflightOptions = {},
): Promise<PreflightResult> {
  const input = await loadPreflightInput(client, subject);
  let result = runMarketingPreflight(input);
  const landingUrl = publicHttpsLandingUrl(input.landingUrl);
  const landingEnabled = options.landingCheckEnabled ?? marketingLandingCheckEnabled();
  if (landingUrl && landingEnabled && result.blocked.length === 0) {
    result = { ...result, warnings: result.warnings.filter(issue => issue.code !== 'landing_not_checked') };
    try {
      const transport = options.fetch ?? guardedFetch(globalThis.fetch.bind(globalThis), undefined, permitsMarketingLandingPage);
      const response = await transport(landingUrl, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) });
      await response.body?.cancel();
      if (!response.ok) throw new Error('HEAD failed');
    } catch {
      result.blocked.push({ code: 'landing_unreachable', message: 'تعذر الوصول إلى صفحة الهبوط. تأكد من أن الرابط يعمل ثم أعد المحاولة' });
    }
  }
  if (options.aiPolicyReadingEnabled ?? marketingComplianceCapability.aiPolicyReadingEnabled) {
    result = await withPolicyAdvice(input, result, options.policyReader ?? noopPolicyReader);
  }
  if (result.blocked.length || result.needsWasselReview) throw new PreflightBlocked(result);
  return result;
}
