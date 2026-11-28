import type { SupabaseClient } from '@supabase/supabase-js';

export const SOCIAL_ADAPTER_PLATFORMS = ['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x'] as const;
export type SocialAdapterPlatform = (typeof SOCIAL_ADAPTER_PLATFORMS)[number];
export type SocialResultState = 'confirmed' | 'pending' | 'unknown' | 'failed';

export interface SocialChannel {
  platform: string;
  type: string;
  accountId: string;
  externalId: string;
  handle: string;
}

export interface SocialDestination {
  connection_id?: string;
  bundle_account_id?: string;
  external_id?: string | null;
  handle?: string | null;
  account_kind?: string;
}

export interface SocialMedia {
  url: string;
  kind: 'photo' | 'video' | 'design' | 'audio' | 'document';
}

export interface SocialPost {
  referenceKey: string;
  scheduledAt: string;
  caption: string;
  placement: 'feed' | 'story';
  /** The app_placements key (for example facebook_reels), when the publication names one. */
  placementKey?: string;
  media: SocialMedia[];
  data?: Record<string, unknown>;
}

export interface SocialPublication {
  id: string;
  status: string;
  postedDate?: string | null;
  postDate?: string;
  externalData?: Record<string, Record<string, unknown>> | null;
}

export interface SocialResult {
  state: SocialResultState;
  externalId?: string;
  url?: string;
  detail?: string;
  providerStatus?: string;
  publishedAt?: string | null;
  publication?: SocialPublication;
}

export interface SocialAdapterContext {
  db?: SupabaseClient;
  referenceKey: string;
  channel?: SocialChannel;
  destination?: SocialDestination;
  /** An earlier run already attempted the create (create_attempted_at was set before this run); false on the first publish. */
  attempted?: boolean;
  providerId?: string | null;
  providerStatus?: string | null;
  caption?: string;
  scheduledAt?: string;
  checkpoint?: (externalId: string, providerStatus: string) => Promise<void>;
  cancelling?: boolean;
}

export interface SocialPublishRequirements {
  platform: SocialAdapterPlatform;
  placement: string;
  aspect_ratios: string[];
  max_video_seconds: number | null;
  max_file_mb: number | null;
  caption_max: number;
  hashtag_max: number | null;
  links_allowed: boolean;
  rega_in_picture: boolean;
}

export interface SocialAdapter {
  platform: SocialAdapterPlatform;
  prepare?(post: SocialPost, ctx: SocialAdapterContext): Promise<SocialPost>;
  publish(post: SocialPost, ctx: SocialAdapterContext): Promise<SocialResult>;
  status(externalId: string | null, ctx: SocialAdapterContext): Promise<SocialResult | null>;
  cancel(externalId: string, ctx: SocialAdapterContext): Promise<void>;
  metrics(externalId: string, ctx: SocialAdapterContext): Promise<unknown>;
  limits(): SocialPublishRequirements[];
}

export class AdapterNotEnabled extends Error {
  readonly code = 'ADAPTER_NOT_ENABLED' as const;

  constructor(readonly platform: string, readonly operation: string) {
    super(`The ${platform} adapter is not enabled for ${operation}.`);
    this.name = 'AdapterNotEnabled';
  }
}

export function disabledSocialAdapter(platform: SocialAdapterPlatform): SocialAdapter {
  const fail = (operation: string): never => { throw new AdapterNotEnabled(platform, operation); };
  return {
    platform,
    prepare: async () => fail('prepare'),
    publish: async () => fail('publish'),
    status: async () => fail('status'),
    cancel: async () => fail('cancel'),
    metrics: async () => fail('metrics'),
    limits: () => fail('limits'),
  };
}
