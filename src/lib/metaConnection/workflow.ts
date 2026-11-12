import { metaAds } from '../isolation/deployment.js';
export type Variant = 'feed' | 'vertical';
export type Destination = 'website' | 'instant_form' | 'whatsapp';
export interface WorkflowSettings {
  lifetimeBudget: number; endsAt: string; country: 'SA'; city?: string; destination: Destination;
  url: string; leadFormId?: string; policyReviewed: boolean;
  /** Written by the server from the company's paid ad settings; absent on older plans. */
  variants?: Variant[]; mobileOnly?: boolean; minLifetimeBudget?: number;
  audience?: { id: string; name: string; targeting: Record<string, unknown> };
}
export interface MediaEvidence {
  fileId: string; assetId: string; bucket: string; path: string; mime: string;
  bytes: number; width: number; height: number; sha256: string; kind: 'image' | 'video';
  duration?: number; codec?: string; audioCodec?:string; warnings: string[];
}
export interface WorkflowContent {
  id: string; title: string; revision: number; caption: string; approval: Record<string, unknown>;
  media: Record<Variant, MediaEvidence[]>;
}
export interface WorkflowPlan {
  campaignId: string; campaignName: string; metaCampaignId: string; objective: string;
  settings: WorkflowSettings; content: WorkflowContent[]; cityName?:string;
}
export interface WorkflowStep {
  key: string; kind: 'adset' | 'media' | 'creative' | 'ad'; variant: Variant;
  contentId?: string; fileId?: string; depends: string[]; name: string;
}
export interface WorkflowReceipt extends WorkflowStep {
  state: 'pending' | 'attempted' | 'uncertain' | 'rejected' | 'created';
  providerId?: string; evidence?: Record<string, unknown>; reason?: string; token?: string; checkedAt?:string;
}
export interface WorkflowView { plan: WorkflowPlan | null; steps: WorkflowReceipt[]; advertisingEnabled: false }
export function publicWorkflowView(view:WorkflowView):WorkflowView {return {...view,steps:view.steps.map(s=>{const receipt={...s};delete receipt.token;return receipt;})};}
// Individual feature controls: standard_enhancements is rejected by Graph v26.
export const creativeFeatureOptOut={creative_features_spec:Object.fromEntries(['image_enhancement','image_touchups','image_templates','image_uncrop','text_optimizations','video_auto_crop','video_uncrop','audio'].map(k=>[k,{enroll_status:'OPT_OUT'}]))};
export function safeDestination(raw: string): string {
  let url: URL; try { url = new URL(raw); } catch { throw new Error('A complete HTTPS destination is required.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname === 'localhost'
    || /(^|\.)(local|internal)$/.test(url.hostname) || url.hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) throw new Error('Use a public HTTPS destination without credentials.');
  return url.href;
}
export function validateSettings(s: WorkflowSettings, objective: string): void {
  if (!s || Object.keys(s).some(k=>!['lifetimeBudget','endsAt','country','city','destination','url','leadFormId','policyReviewed','variants','mobileOnly','minLifetimeBudget','audience'].includes(k)) || s.country !== 'SA' || s.policyReviewed !== true || !Number.isFinite(s.lifetimeBudget)
    || s.lifetimeBudget < (s.minLifetimeBudget ?? 40) || s.lifetimeBudget > 100000 || Math.abs(Math.round(s.lifetimeBudget * 100)-s.lifetimeBudget * 100)>0.00001)
    throw new Error(`Choose Saudi targeting, a lifetime budget of at least ${s?.minLifetimeBudget ?? 40}, and complete the content review.`);
  if (!Number.isFinite(Date.parse(s.endsAt)) || Date.parse(s.endsAt) <= Date.now()) throw new Error('Choose a future end date for every ad set. A lifetime budget needs an end date.');
  if (s.city && !/^\d{1,20}$/.test(s.city)) throw new Error('Choose a city returned by Meta.');
  const url = safeDestination(s.url);
  if (s.destination === 'instant_form') {
    if (objective !== 'leads' || !/^\d{1,30}$/.test(s.leadFormId ?? '')) throw new Error('Lead campaigns need an existing published lead form belonging to the approved Page.');
  } else if (s.destination === 'whatsapp') {
    if (!['leads', 'engagement', 'traffic'].includes(objective) || !/^https:\/\/wa\.me\/\d{8,15}(?:\?.*)?$/.test(url)) throw new Error('Choose a supported objective and a wa.me link for your connected WhatsApp number.');
  } else if (s.destination !== 'website' || !['awareness', 'traffic', 'visits', 'engagement'].includes(objective)) {
    throw new Error('This objective requires a configured conversion destination; use leads with a lead form/WhatsApp, or awareness/traffic/engagement with a website.');
  }
}
export function workflowSteps(plan: WorkflowPlan): WorkflowStep[] {
  const result: WorkflowStep[] = [];
  for (const variant of plan.settings.variants ?? (['feed', 'vertical'] as const)) {
    const set = `set:${variant}`;
    result.push({key: set, kind: 'adset', variant, depends: [], name: `AKW-${plan.campaignId}-${variant}`});
    for (const c of plan.content) {
      const media: string[] = [];
      for (const f of c.media[variant]) {
        const key = `media:${c.id}:${c.revision}:${variant}:${f.fileId}`; media.push(key);
        result.push({key, kind: 'media', variant, contentId: c.id, fileId: f.fileId, depends: [set], name: `AKW-${c.id}-${c.revision}-${variant}-${f.fileId}`});
      }
      const creative = `creative:${c.id}:${c.revision}:${variant}`;
      result.push({key: creative, kind: 'creative', variant, contentId: c.id, depends: media, name: `AKW-${c.id}-${c.revision}-${variant}`});
      result.push({key: `ad:${c.id}:${c.revision}:${variant}`, kind: 'ad', variant, contentId: c.id, depends: [set, creative], name: `AKW-${c.id}-${c.revision}-${variant}`});
    }
  }
  return result;
}
export function adSetPayload(plan: WorkflowPlan, step: WorkflowStep): Record<string, unknown> {
  validateSettings(plan.settings, plan.objective);
  const s = plan.settings;
  const variants=s.variants??['feed','vertical'];
  const total=Math.round(s.lifetimeBudget*100),feed=variants.length===1?total:Math.floor(total/2);
  const goal = s.destination === 'instant_form' ? 'LEAD_GENERATION' : s.destination === 'whatsapp' ? 'CONVERSATIONS'
    : plan.objective === 'awareness' ? 'REACH' : plan.objective === 'engagement' ? 'POST_ENGAGEMENT' : 'LINK_CLICKS';
  // A Saved Audience brings its own targeting; the placements stay the company's.
  const audience = s.audience ? s.audience.targeting : {geo_locations: s.city ? {cities: [{key:s.city, radius:25, distance_unit:'kilometer'}]} : {countries:['SA']}};
  return {name:step.name, campaign_id:plan.metaCampaignId, status:'PAUSED', billing_event:'IMPRESSIONS',
    optimization_goal:goal, bid_strategy:'LOWEST_COST_WITHOUT_CAP', lifetime_budget:variants.length===1||step.variant==='feed'?feed:total-feed,
    end_time:new Date(s.endsAt).toISOString(),
    targeting:{...audience, publisher_platforms:['instagram'], instagram_positions:step.variant === 'feed' ? ['stream'] : ['story','reels'], device_platforms:s.mobileOnly===false?['mobile','desktop']:['mobile']},
    destination_type:s.destination === 'instant_form' ? 'ON_AD' : s.destination === 'whatsapp' ? 'WHATSAPP' : 'WEBSITE',
    ...(['instant_form','whatsapp'].includes(s.destination) ? {promoted_object:{page_id:metaAds.pageId}} : {})};
}
export function creativePayload(plan: WorkflowPlan, step: WorkflowStep, media: WorkflowReceipt[]): Record<string, unknown> {
  const c = plan.content.find(x => x.id === step.contentId)!;
  if (!c || media.length !== c.media[step.variant].length || media.some(x => x.state !== 'created' || !x.providerId)) throw new Error('Verified media is required.');
  const s = plan.settings, link = safeDestination(s.url);
  const cta = s.destination === 'instant_form' ? {type:'SIGN_UP',value:{lead_gen_form_id:s.leadFormId}}
    : s.destination === 'whatsapp' ? {type:'WHATSAPP_MESSAGE',value:{app_destination:'WHATSAPP'}} : {type:'LEARN_MORE',value:{link}};
  const files = c.media[step.variant];
  const data: Record<string,unknown> = {message:c.caption, call_to_action:cta};
  if (files[0]!.kind === 'video') {
    if (files.length !== 1 || !media[0]?.evidence?.thumbnail) throw new Error('One processed video and its preview are required.');
    Object.assign(data,{video_id:media[0].providerId,image_url:media[0].evidence.thumbnail,title:c.title.slice(0,80)});
  } else {
    Object.assign(data,{link, name:c.title.slice(0,80)});
    if (files.length === 1) data.image_hash = media[0]!.providerId;
    else data.child_attachments = media.map(m => ({link, image_hash:m.providerId, name:c.title.slice(0,80),call_to_action:cta}));
  }
  return {name:step.name, object_story_spec:{page_id:metaAds.pageId,instagram_user_id:metaAds.instagramId,
    [files[0]!.kind === 'video' ? 'video_data' : 'link_data']:data},
    degrees_of_freedom_spec:creativeFeatureOptOut,
    contextual_multi_ads:{enroll_status:'OPT_OUT'}};
}
export function adPayload(step: WorkflowStep, adset: string, creative: string): Record<string,unknown> {
  if (!/^\d+$/.test(adset) || !/^\d+$/.test(creative)) throw new Error('Verified ad set and creative IDs required.');
  return {name:step.name,adset_id:adset,creative:{creative_id:creative},status:'PAUSED'};
}
