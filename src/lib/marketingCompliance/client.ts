import { supabase } from '@/lib/supabase';
import type { ComplianceSettings, PreflightInput } from './preflight';

/**
 * What the browser shows before scheduling a post or turning a campaign on: its copy and landing page.
 * Owner decision, 13 November 2026: Wassel does not approve clients' ads and does not check REGA licences.
 */
export interface MarketingComplianceContext extends PreflightInput {
  subjectName?: string;
  contentId?: string;
  campaignId?: string;
  projectId?: string;
}

export interface ComplianceSubject {
  kind: 'post' | 'campaign';
  ref: string;
  platform: string;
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

export async function loadComplianceContext(subject: ComplianceSubject): Promise<MarketingComplianceContext> {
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
      banned_phrases: Array.isArray(settings.banned_phrases)
        ? settings.banned_phrases.filter((item): item is string => typeof item === 'string')
        : [],
    } satisfies ComplianceSettings,
  } as MarketingComplianceContext;
}

export function complianceErrorText(error: unknown, ar = true): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (/Permission required|permission denied|row-level security|42501/i.test(raw)) {
    return ar ? 'ليست لديك صلاحية لهذا الإجراء. اطلبها من مسؤول مساحة العمل.' : 'You do not have permission for this. Ask your workspace administrator.';
  }
  if (/Failed to fetch|NetworkError|Load failed|network request failed/i.test(raw)) {
    return ar ? 'تعذر الاتصال. تحقق من الإنترنت؛ لم يُنفذ التغيير، ثم أعد المحاولة.' : 'Could not connect. Check your connection; no change was made, then try again.';
  }
  if (/Supabase is not configured/i.test(raw)) {
    return ar ? 'التطبيق غير متصل بقاعدة بياناته. أبلغ المسؤول.' : 'The app is not connected to its database. Tell your administrator.';
  }
  return ar
    ? 'تعذر إكمال العملية. لم يُعتمد التغيير؛ أعد المحاولة، واطلب مساعدة المسؤول إن تكرر الأمر.'
    : 'The operation could not be completed. No change was confirmed; try again or ask your administrator if it persists.';
}
