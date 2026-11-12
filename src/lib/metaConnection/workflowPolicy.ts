import { assertProjectUrl } from '../isolation/policy.js';
import { metaAds } from '../isolation/deployment.js';
import {creativeFeatureOptOut} from './workflow.js';
const digits=(v:unknown)=>typeof v==='string'&&/^\d{1,30}$/.test(v);
const keys=(o:Record<string,unknown>,allowed:string[])=>Object.keys(o).every(k=>allowed.includes(k));
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const name=(v:unknown)=>typeof v==='string'&&/^AKW-[a-z0-9:-]+$/.test(v)&&v.length<=200;
const same=(v:unknown,w:unknown)=>JSON.stringify(v)===JSON.stringify(w);
export type WorkflowEdge='adsets'|'adcreatives'|'ads'|'adimages'|'advideos';
const PLACEMENT_KEYS=['publisher_platforms','instagram_positions','device_platforms','facebook_positions','messenger_positions','audience_network_positions','threads_positions'];
const AUDIENCE_GEO=['countries','regions','cities','zips','location_types','custom_locations'];
const list=(each:(v:unknown)=>boolean)=>(v:unknown)=>Array.isArray(v)&&v.every(each);
const audiences=list(v=>object(v)&&digits(v.id));
// Housing ads reach every adult: a Saved Audience states the full age range and never a gender.
const AUDIENCE_RULES:Record<string,(v:unknown)=>boolean>={age_min:v=>v===18,age_max:v=>v===65,locales:list(Number.isInteger),flexible_spec:list(object),exclusions:object,
  custom_audiences:audiences,excluded_custom_audiences:audiences,targeting_automation:object,targeting_relaxation_types:object,excluded_geo_locations:object};
/** A Saved Audience's targeting without its placements, which stay the company's. */
export const audienceTargeting=(targeting:Record<string,unknown>)=>Object.fromEntries(Object.entries(targeting).filter(([k])=>!PLACEMENT_KEYS.includes(k)));
/** Whether a Saved Audience (without placements) holds only targeting this app may send. */
export function audienceTargetingAllowed(t:Record<string,unknown>):boolean {
  const {geo_locations:geo,...rest}=t;
  return object(geo)&&keys(geo,AUDIENCE_GEO)&&t.age_min===18&&t.age_max===65&&Object.entries(rest).every(([k,v])=>AUDIENCE_RULES[k]?.(v)===true);
}
const plainGeo=(t:Record<string,unknown>)=>{
  const g=t.geo_locations;
  if(!keys(t,['geo_locations'])||!object(g))return false;
  if(same(g,{countries:['SA']}))return true;
  const city=Array.isArray(g.cities)&&keys(g,['cities'])&&g.cities.length===1?g.cities[0]:null;
  return object(city)&&keys(city,['key','radius','distance_unit'])&&digits(city.key)&&city.radius===25&&city.distance_unit==='kilometer';
};
/** The entire reviewed POST body is validated, not only its top-level status. */
export function validWorkflowPayload(edge:string,p:Record<string,unknown>):boolean {
  if(!name(p.name)|| (p.execution_options!==undefined&&!same(p.execution_options,['validate_only']))) return false;
  const base=['name','appsecret_proof','execution_options'];
  if(edge==='adsets') {
    if(!keys(p,[...base,'campaign_id','status','billing_event','optimization_goal','bid_strategy','lifetime_budget','end_time','targeting','destination_type','promoted_object'])
      ||p.status!=='PAUSED'||!digits(p.campaign_id)||p.billing_event!=='IMPRESSIONS'||p.bid_strategy!=='LOWEST_COST_WITHOUT_CAP'
      ||!Number.isInteger(p.lifetime_budget)||Number(p.lifetime_budget)<100||Number(p.lifetime_budget)>5000000
      ||typeof p.end_time!=='string'||!Number.isFinite(Date.parse(p.end_time))||Date.parse(p.end_time)<=Date.now()||!object(p.targeting)) return false;
    const t=p.targeting,audience=audienceTargeting(t);
    if(!same(t.publisher_platforms,['instagram'])||!(same(t.device_platforms,['mobile'])||same(t.device_platforms,['mobile','desktop']))
      ||!(same(t.instagram_positions,['stream'])||same(t.instagram_positions,['story','reels']))||Object.keys(t).length!==Object.keys(audience).length+3
      ||!(plainGeo(audience)||audienceTargetingAllowed(audience))) return false;
    if(p.destination_type==='WEBSITE')return ['REACH','LINK_CLICKS','POST_ENGAGEMENT'].includes(String(p.optimization_goal))&&p.promoted_object===undefined;
    return (p.destination_type==='ON_AD'&&p.optimization_goal==='LEAD_GENERATION'||p.destination_type==='WHATSAPP'&&p.optimization_goal==='CONVERSATIONS')
      &&same(p.promoted_object,{page_id:metaAds.pageId});
  }
  if(edge==='ads')return keys(p,[...base,'adset_id','creative','status'])&&p.status==='PAUSED'&&digits(p.adset_id)&&object(p.creative)
    &&keys(p.creative,['creative_id'])&&digits(p.creative.creative_id);
  if(edge==='adimages')return keys(p,[...base,'bytes'])&&typeof p.bytes==='string'&&p.bytes.length>0&&p.bytes.length<=42*1024*1024&&/^[A-Za-z0-9+/=]+$/.test(p.bytes);
  if(edge==='advideos') {
    if(!keys(p,[...base,'file_url'])||typeof p.file_url!=='string')return false;
    try {const u=new URL(p.file_url);return u.origin===assertProjectUrl(u.origin)&&u.pathname.startsWith('/storage/v1/object/sign/')&&!u.username&&!u.password&&!u.hash;}catch{return false;}
  }
  if(edge!=='adcreatives'||!keys(p,[...base,'object_story_spec','degrees_of_freedom_spec','contextual_multi_ads'])||!object(p.object_story_spec))return false;
  const o=p.object_story_spec;
  if(!keys(o,['page_id','instagram_user_id','link_data','video_data'])||o.page_id!==metaAds.pageId||o.instagram_user_id!==metaAds.instagramId||Boolean(o.link_data)===Boolean(o.video_data)
    ||!same(p.degrees_of_freedom_spec,creativeFeatureOptOut)||!same(p.contextual_multi_ads,{enroll_status:'OPT_OUT'}))return false;
  const d=o.link_data??o.video_data;
  if(!object(d)||!keys(d,['message','call_to_action','link','name','image_hash','child_attachments','video_id','image_url','title'])||typeof d.message!=='string'||!d.message.trim()||d.message.length>2200||!object(d.call_to_action))return false;
  const c=d.call_to_action;
  if(!keys(c,['type','value'])||!object(c.value))return false;
  if(c.type==='SIGN_UP') {if(!keys(c.value,['lead_gen_form_id'])||!digits(c.value.lead_gen_form_id))return false;}
  else if(c.type==='WHATSAPP_MESSAGE') {if(!same(c.value,{app_destination:'WHATSAPP'}))return false;}
  else if(c.type==='LEARN_MORE') {if(!keys(c.value,['link'])||!https(c.value.link))return false;}
  else return false;
  if(o.video_data)return digits(d.video_id)&&https(d.image_url)&&d.image_hash===undefined&&d.child_attachments===undefined;
  if(!https(d.link)||d.video_id!==undefined||d.image_url!==undefined)return false;
  if(d.child_attachments!==undefined) return d.image_hash===undefined&&Array.isArray(d.child_attachments)&&d.child_attachments.length>=2&&d.child_attachments.length<=10
    &&d.child_attachments.every(x=>object(x)&&keys(x,['link','image_hash','name','call_to_action'])&&x.link===d.link&&hash(x.image_hash)&&same(x.call_to_action,c));
  return hash(d.image_hash);
}
function hash(v:unknown){return typeof v==='string'&&/^[a-zA-Z0-9_-]{8,100}$/.test(v);}
function https(v:unknown){try{const u=new URL(String(v));return typeof v==='string'&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port;}catch{return false;}}
export function workflowEdge(url:URL,method:string):WorkflowEdge|null {
  if(!metaAds.pausedWorkflowEnabled||!metaAds.adAccountId||method!=='POST'||url.origin!=='https://graph.facebook.com'||url.search||url.hash||url.username||url.password)return null;
  const base=`/${metaAds.graphVersion}/act_${metaAds.adAccountId}/`;
  if(!url.pathname.startsWith(base))return null;
  const edge=url.pathname.slice(base.length);
  return ['adsets','adcreatives','ads','adimages','advideos'].includes(edge)?edge as WorkflowEdge:null;
}
