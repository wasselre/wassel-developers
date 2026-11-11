import binding from '../../../config/maqsam-voice.json';
import {PROJECT_REF} from '@/lib/isolation/policy';
import {supabase} from '@/lib/supabase';
export interface VoiceStatus {email:string;active:boolean;incomingEnabled:boolean;state:string}
export interface VoiceSession {url:string;status:VoiceStatus;expiresIn:number}
type Action='voice-status'|'voice-session';
let preview:((action:Action)=>Promise<unknown>)|null=null;
export function installVoicePreview(value:(action:Action)=>Promise<unknown>){if(!import.meta.env.DEV)throw new Error('Development preview only');preview=value;}
export const voiceEnabled=()=>binding.enabled;
export function validVoiceUrl(value:string){
 if(import.meta.env.DEV&&preview){try{const url=new URL(value);if(url.origin===window.location.origin&&url.pathname==='/maqsam-incoming-preview.html'&&url.search==='?voice=1'&&!url.hash)return true;}catch{/* Continue with production binding validation. */}}
 try{const url=new URL(value);return /^https:\/\/portal\.[a-z0-9-]+\.maqsam\.com$/.test(url.origin)&&!url.username&&!url.password&&url.pathname==='/autologin'&&!!url.searchParams.get('auth_token')&&url.searchParams.get('continue_path')==='/phone/dialer'&&!url.hash&&[...url.searchParams.keys()].every(key=>['auth_token','continue_path'].includes(key));}catch{return false;}
}
export async function voiceRequest<T>(action:Action):Promise<T>{
 if(import.meta.env.DEV&&preview)return preview(action) as Promise<T>;
 if(!binding.enabled||!supabase)throw new Error('Voice receiving is not activated');
 const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error('Sign in again');
 // Run next to the database: unpinned, Supabase picks the region nearest the caller and each of the function's queries may cross regions.
 // A query parameter rather than the x-region header, which the function's CORS allow-list would reject.
 const result=await fetch(`https://${PROJECT_REF}.supabase.co/functions/v1/${binding.functionName}?forceFunctionRegion=${binding.functionRegion}`,{method:'POST',headers:{Authorization:`Bearer ${session.access_token}`,'Content-Type':'application/json'},body:JSON.stringify({action}),signal:AbortSignal.timeout(55000)});
 const body=await result.json();if(!result.ok)throw new Error(body.error??'Receiving phone unavailable');return body;
}
