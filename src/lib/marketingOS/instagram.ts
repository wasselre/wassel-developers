import { supabase } from '@/lib/supabase';
export interface InstagramConnection {ready:boolean;connected:boolean;handle:string;accountId?:string;error?:string;
  /** Publishing is switched on, whichever platforms are connected. */
  activated?:boolean;
  /** How each platform's posts go now (B1): Wassel's own connection, the bridge, or not at all and why. */
  routes?:PublishRouteView[]}
export type SocialPlatform='instagram'|'facebook'|'tiktok'|'snapchat'|'linkedin'|'x';
export type PublishRouteReason='publishing_off'|'connect_account'|'several_accounts'|'in_house_blocked'|'bridge_account_missing'|'bridge_unreachable'|'not_available'
  /** The screen could not read the routes (no answer). */
  |'unknown'
  /** The in-house TikTok route has no connection to read its posting options from. */
  |'reconnect_tiktok'
  /** The Page or Instagram account chosen in the Meta picker needs reconnecting. */
  |'reconnect_meta';
export interface PublishRouteView {platform:SocialPlatform;route:'in_house'|'bundle'|null;reason:PublishRouteReason|null;inHouseOn:boolean;bridgeOn:boolean;handle:string|null;
  /** The destination account row (mos_platform_accounts.id) a schedule names. */
  accountId:string|null;
  /** The in-house connection, when the route is Wassel's own. */
  connectionId?:string|null;externalId?:string|null}
export interface ChannelState {platform:SocialPlatform;state:'connected'|'not_connected';handle:string|null}
export interface TikTokProfileView {connectionId:string;externalId:string;displayName:string}
export interface TikTokCreatorOptions {creatorUsername:string;creatorNickname:string;privacyLevelOptions:Array<'PUBLIC_TO_EVERYONE'|'FOLLOWER_OF_CREATOR'|'MUTUAL_FOLLOW_FRIENDS'|'SELF_ONLY'>;commentDisabled:boolean;duetDisabled:boolean;stitchDisabled:boolean;maxVideoPostDurationSec:number}
/** Each platform's account in this company's bundle.social team, and whether publishing is switched on. */
export interface ChannelsView {activated:boolean;managementEnabled?:boolean;team:'ok'|'not_configured'|'mismatch'|'unreachable';channels:ChannelState[];tiktokProfile?:TikTokProfileView}
export async function instagramRequest<T>(payload?:Record<string,unknown>,query=''):Promise<T> {
  const session=await supabase?.auth.getSession();
  if (!session?.data.session) throw new Error('Sign in to manage publishing.');
  const response=await fetch(`/api/instagram${query}`,{method:payload?'POST':'GET',headers:{Authorization:`Bearer ${session.data.session.access_token}`,...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined});
  const result=await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? 'Publishing could not be reached.'),{reason:typeof result.reason==='string'?result.reason:undefined,status:response.status});
  return result as T;
}
export async function loadInstagram():Promise<InstagramConnection> {
  try {return await instagramRequest<InstagramConnection>();}
  catch(e){return {ready:false,connected:false,handle:'',error:e instanceof Error?e.message:'Publishing connection unavailable'};}
}
export const loadChannels=()=>instagramRequest<ChannelsView>(undefined,'?view=channels');
export const loadTikTokCreatorInfo=(connectionId:string)=>instagramRequest<TikTokCreatorOptions>({action:'tiktok_creator_info',connection_id:connectionId});
export interface LinkedInComment {id:string;text:string;createdAt:string|null;from:'member'|'own_page'|'other_page'|'other';hasImage:boolean;replies:number}
export interface LinkedInCommentsView {comments:LinkedInComment[];total:number|null;ownPageName:string|null;external_url:string|null;imports?:'none'|'pending'|'ready'|'failed'}
export const loadLinkedInComments=(publicationId:string)=>instagramRequest<LinkedInCommentsView>({action:'linkedin_comments',publication_id:publicationId});
export const startLinkedInCommentImport=(publicationId:string)=>instagramRequest<LinkedInCommentsView>({action:'linkedin_comments',publication_id:publicationId,import:true});
export const bundleLinkedInCommentsStatus=()=>instagramRequest<{enabled:boolean}>({action:'linkedin_comments_status'});
/** Reads bundle.social's latest numbers for the newest published posts. */
export const refreshSocialResults=()=>instagramRequest<{checked:number;updated:number}>({action:'results'});
export type MetaReadErrorKind='expired'|'permission'|'rate_limit'|'story_viewers'|'unavailable';
export interface MetaReadError {kind:MetaReadErrorKind;code:string|null;message:string}
export interface MetaRefreshResult {outcome:'disabled'|'ok';checked:number;updated:number;noData:number;errors:number;stopped:boolean;error?:MetaReadError}
export const metaResultsStatus=()=>instagramRequest<{enabled:boolean}>({action:'meta_results_status'});
/** Reads insights only for posts sent through Wassel's own Meta connection. */
export const refreshMetaResults=()=>instagramRequest<MetaRefreshResult>({action:'meta_results'});
