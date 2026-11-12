import type { Variant, WorkflowSettings } from './workflow.js';

/**
 * How this company runs paid ads: app_marketing_ad_settings, edited under the
 * settings gear. These used to be fixed in code. The server reads them when a plan is
 * prepared and writes them into the plan, so a browser can never choose them.
 */
export interface PaidAdSettings {
  instagram_feed: boolean;
  instagram_stories_reels: boolean;
  mobile_only: boolean;
  default_destination: 'whatsapp' | 'website' | 'instant_form';
  whatsapp_link: string;
  currency: string;
  min_daily_budget: number;
  saved_audience_id: string | null;
  saved_audience_name: string;
  saved_audience_required: boolean;
  fallback_link: string;
  version: number;
}

export const DEFAULT_AD_SETTINGS: PaidAdSettings = {
  instagram_feed: true, instagram_stories_reels: true, mobile_only: true, default_destination: 'whatsapp', whatsapp_link: '', currency: 'SAR',
  min_daily_budget: 40, saved_audience_id: null, saved_audience_name: '', saved_audience_required: false, fallback_link: '', version: 1,
};

export const enabledVariants = (s: PaidAdSettings): Variant[] => [
  ...(s.instagram_feed ? ['feed' as const] : []),
  ...(s.instagram_stories_reels ? ['vertical' as const] : []),
];

/** The link a destination uses when the person left it empty. */
export function defaultDestinationUrl(s: PaidAdSettings, destination: WorkflowSettings['destination']): string {
  return destination === 'whatsapp' ? s.whatsapp_link : s.fallback_link;
}

/** The company's settings over what the browser sent. */
export function applyAdSettings(settings: WorkflowSettings, s: PaidAdSettings): WorkflowSettings {
  return {
    ...settings,
    url: settings.url?.trim() || defaultDestinationUrl(s, settings.destination),
    variants: enabledVariants(s),
    mobileOnly: s.mobile_only,
    minLifetimeBudget: Number(s.min_daily_budget),
  };
}
