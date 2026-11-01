import binding from '../../../config/maqsam-incoming.json';
import {supabase} from '@/lib/supabase';
import {PROJECT_REF} from '@/lib/isolation/policy';
export interface IncomingCall {provider_id:string;recipient_id:string;caller_phone:string|null;state:'ringing'|'active'|'ended'|'expired';started_at:string;expires_at:string}
export interface IncomingSettings {enabled:boolean;recipient_id:string|null}
export interface Preview {settings():Promise<IncomingSettings|null>;save(value:IncomingSettings):Promise<void>;calls(user:string):Promise<IncomingCall[]>;device(action:string,endpoint?:string):Promise<Record<string,unknown>>}
let preview:Preview|null=null;
export function installIncomingPreview(value:Preview){if(!import.meta.env.DEV)throw new Error('Development preview only');preview=value;}
export const incomingEnabled=()=>binding.enabled||(import.meta.env.DEV&&!!preview);
export const incomingPreview=()=>import.meta.env.DEV&&!!preview;
export const maqsamPhoneUrl=binding.portalUrl;
export function liveCalls(rows:IncomingCall[],now=Date.now()) {return rows.filter(c=>c.state==='ringing'&&Number.isFinite(Date.parse(c.expires_at))&&Date.parse(c.expires_at)>now);}
export async function loadSettings():Promise<IncomingSettings|null>{
 if(incomingPreview())return preview!.settings();if(!incomingEnabled()||!supabase)return null;
 const {data,error}=await supabase.from('app_maqsam_incoming_settings').select('enabled,recipient_id').eq('singleton',true).maybeSingle();if(error)throw new Error('Call alert settings unavailable');return data;
}
/** Window event after routing is saved here, so this tab's alerts reread it at once. */
export const SETTINGS_SAVED_EVENT='maqsam-incoming-settings-saved';
export async function saveSettings(value:IncomingSettings){
 if(incomingPreview())await preview!.save(value);
 else{
  if(!incomingEnabled()||!supabase)throw new Error('Call alerts not activated');
  const {data,error}=await supabase.from('app_maqsam_incoming_settings').update(value).eq('singleton',true).select('singleton');if(error||data?.length!==1)throw new Error('Could not save call alert routing');
 }
 window.dispatchEvent(new Event(SETTINGS_SAVED_EVENT));
}
export async function loadCalls(user:string):Promise<IncomingCall[]>{
 if(incomingPreview())return preview!.calls(user);if(!incomingEnabled()||!supabase)return [];
 const {data,error}=await supabase.from('app_maqsam_incoming_calls').select('provider_id,recipient_id,caller_phone,state,started_at,expires_at').eq('recipient_id',user).eq('state','ringing').gt('expires_at',new Date().toISOString()).order('started_at',{ascending:false}).limit(10);if(error)throw new Error('Incoming call connection unavailable');return data??[];
}
export async function deviceRequest(action:'device-status'|'test',endpoint?:string):Promise<Record<string,unknown>>{
 if(incomingPreview())return preview!.device(action,endpoint);
 if(!incomingEnabled()||!supabase)throw new Error('Call alerts not activated');
 const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error('Sign in again');
 const res=await fetch(`https://${PROJECT_REF}.supabase.co/functions/v1/${binding.functionName}`,{method:'POST',headers:{Authorization:`Bearer ${session.access_token}`,'Content-Type':'application/json'},body:JSON.stringify({action,...(endpoint?{endpoint}:{})}),signal:AbortSignal.timeout(55000)});
 const result=await res.json();if(!res.ok)throw new Error(result.error??'Call alert request failed');return result;
}
