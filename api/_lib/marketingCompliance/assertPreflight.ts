import type { SupabaseClient } from '@supabase/supabase-js';
import { guardedFetch } from '../../../src/lib/isolation/network.js';
import {
  marketingComplianceCapability,
  marketingLandingCheckEnabled,
  permitsMarketingLandingPage,
} from '../../../src/lib/marketingCompliance/capability.js';
import {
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
  captionText?: string;
  landingUrl?: string;
  amountSar?: number;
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

/**
 * The facts the pre-flight judges: the copy and the landing page. Owner decision, 13 November 2026: no
 * REGA licence and no Wassel review are read or required; each client answers for its own licences.
 */
export async function loadPreflightInput(client: ReadClient, subject: PreflightSubject): Promise<PreflightInput> {
  if (!subject.subjectRef?.trim() || !['post', 'campaign'].includes(subject.kind)) throw new Error('موضوع فحص النشر غير صحيح.');
  let captionText = subject.captionText;
  let landingUrl = subject.landingUrl;
  let amountSar = subject.amountSar;

  if (subject.kind === 'post') {
    const contentId = subject.contentId ?? subject.subjectRef;
    const content = await one(client.from('mos_content').select('id,campaign_id,data').eq('id', contentId).maybeSingle(), 'المحتوى');
    const data = object(content.data);
    const approved = object(data.app_approval);
    const campaignId = subject.campaignId ?? text(content.campaign_id);
    let campaign: Row | null = null;
    if (campaignId) {
      campaign = await one(client.from('mos_campaigns').select('id,destination_url').eq('id', campaignId).maybeSingle(), 'الحملة');
    }
    captionText ??= text(approved.caption) ?? text(data.caption) ?? text(data.message) ?? '';
    landingUrl ??= text(data.landing_url) ?? text(data.destination_url) ?? text(campaign?.destination_url);
  } else {
    const campaignId = subject.campaignId ?? subject.subjectRef;
    const campaign = await one(client.from('mos_campaigns').select('id,destination_url,budget_total,requirements').eq('id', campaignId).maybeSingle(), 'الحملة');
    const requirements = object(campaign.requirements);
    const execution = object(requirements.execution_settings);
    amountSar ??= finite(campaign.budget_total) ?? finite(requirements.lifetime_budget) ?? finite(execution.lifetime_budget);
    landingUrl ??= text(campaign.destination_url) ?? text(execution.destination_url);
    captionText ??= text(requirements.caption) ?? text(execution.caption) ?? '';
  }

  const settingsRow = await optionalOne(client.from('app_marketing_compliance_settings').select('banned_phrases').eq('id', true).maybeSingle(), 'إعدادات الامتثال');
  const settings: ComplianceSettings = {
    banned_phrases: Array.isArray(settingsRow?.banned_phrases) ? settingsRow.banned_phrases.filter((item): item is string => typeof item === 'string') : [],
  };

  return {
    kind: subject.kind,
    captionText: captionText ?? '',
    landingUrl,
    amountSar,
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
  if (result.blocked.length) throw new PreflightBlocked(result);
  return result;
}
