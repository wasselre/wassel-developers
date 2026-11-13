import { socialAdapters as adapterMap } from '../../../../config/runtimeBindings.js';
import { isSocialPlatform } from '../../instagram/provider.js';
import { createBundleAdapter, type BundleProvider } from './bundle.js';
import { facebookMetaAdapter, metaAdapter } from './meta.js';
import { tiktokAdapter } from './tiktok.js';
import { snapchatAdapter } from './snapchat.js';
import { linkedinAdapter } from './linkedin.js';
import { xAdapter } from './x.js';
import { disabledSocialAdapter, SOCIAL_ADAPTER_PLATFORMS, type SocialAdapter, type SocialAdapterPlatform } from './types.js';
import { requireModule, type ModuleGateResult } from '../../modules.js';

export type SocialAdapterName = 'bundle' | 'meta' | 'tiktok' | 'snapchat' | 'linkedin' | 'x' | 'none';
export const SOCIAL_ADAPTERS = adapterMap as Record<SocialAdapterPlatform, SocialAdapterName>;

export function isSocialAdapterPlatform(value: unknown): value is SocialAdapterPlatform {
  return typeof value === 'string' && (SOCIAL_ADAPTER_PLATFORMS as readonly string[]).includes(value);
}

/** Organic publishing belongs to the `social_publishing` module (config/modules.json). */
export const SOCIAL_PUBLISHING_MODULE = 'social_publishing';

export class SocialModuleNotInPlan extends Error {
  readonly code: 'MODULE_NOT_IN_PLAN' | 'MODULE_STATE_UNAVAILABLE';

  constructor(readonly gate: Exclude<ModuleGateResult, { ok: true }>) {
    super(gate.code === 'MODULE_NOT_IN_PLAN'
      ? `${gate.code}: organic social publishing is not in this company's plan.`
      : `${gate.code}: the company's plan could not be read, so nothing was published.`);
    this.name = 'SocialModuleNotInPlan';
    this.code = gate.code;
  }
}

type ModuleGate = (key: string) => Promise<ModuleGateResult>;

/**
 * Every new outbound step (prepare, publish, metrics) asks the module first, before any provider
 * call. The runner prepares before it records an attempt, so a refusal leaves no uncertain post.
 * status and cancel stay open so a post sent before the module went off can still be settled or stopped.
 */
function moduleGated(adapter: SocialAdapter, gate: ModuleGate): SocialAdapter {
  const ensure = async () => {
    const result = await gate(SOCIAL_PUBLISHING_MODULE);
    if (!result.ok) throw new SocialModuleNotInPlan(result);
  };
  return {
    ...adapter,
    prepare: async (post, ctx) => {
      await ensure();
      return adapter.prepare ? adapter.prepare(post, ctx) : post;
    },
    publish: async (post, ctx) => {
      await ensure();
      return adapter.publish(post, ctx);
    },
    metrics: async (externalId, ctx) => {
      await ensure();
      return adapter.metrics(externalId, ctx);
    },
  };
}

function selectedAdapter(platform: SocialAdapterPlatform, options: { bundleProvider?: BundleProvider }): SocialAdapter {
  const selected = SOCIAL_ADAPTERS[platform];
  if (selected === 'bundle' && isSocialPlatform(platform)) return createBundleAdapter(platform, options.bundleProvider);
  if (selected === 'meta') {
    if (platform === 'instagram') return metaAdapter;
    if (platform === 'facebook') return facebookMetaAdapter;
  }
  if (selected === 'tiktok' && platform === 'tiktok') return tiktokAdapter;
  if (selected === 'snapchat' && platform === 'snapchat') return snapchatAdapter;
  if (selected === 'linkedin' && platform === 'linkedin') return linkedinAdapter;
  if (selected === 'x' && platform === 'x') return xAdapter;
  return disabledSocialAdapter(platform);
}

/** Wassel's own adapter for a platform (B1). Each still checks its own switch before any call. */
export function inHouseAdapter(platform: SocialAdapterPlatform): SocialAdapter {
  switch (platform) {
    case 'instagram': return metaAdapter;
    case 'facebook': return facebookMetaAdapter;
    case 'tiktok': return tiktokAdapter;
    case 'snapchat': return snapchatAdapter;
    case 'linkedin': return linkedinAdapter;
    case 'x': return xAdapter;
  }
}

/**
 * `route` names the way a post goes, chosen per platform by api/_lib/instagram/route.ts and kept on
 * the queued post: 'in_house' is the platform's own adapter, 'bundle' the bundle.social bridge.
 * Without a route the static selection in config/social-adapters.json applies (older callers).
 */
export function getSocialAdapter(
  platform: SocialAdapterPlatform,
  options: { bundleProvider?: BundleProvider; moduleGate?: ModuleGate; route?: 'in_house' | 'bundle' } = {},
): SocialAdapter {
  const adapter = options.route === 'in_house' ? inHouseAdapter(platform)
    : options.route === 'bundle' ? (isSocialPlatform(platform) ? createBundleAdapter(platform, options.bundleProvider) : disabledSocialAdapter(platform))
      : selectedAdapter(platform, options);
  return moduleGated(adapter, options.moduleGate ?? requireModule);
}
