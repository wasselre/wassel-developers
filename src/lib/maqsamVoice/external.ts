import {create} from 'zustand';
import {useAppStore} from '@/stores/appStore';
import {validVoiceUrl,voiceEnabled,voiceRequest,type VoiceSession} from './client';

export function prefersExternalPhone(platform=navigator){
 return /iPad|iPhone|iPod/.test(platform.userAgent)||(platform.platform==='MacIntel'&&platform.maxTouchPoints>1);
}
interface ExternalPhone {owner:string|null;url:string|null;expiresAt:number;loading:boolean;error:string;generation:number;reset():void;set(value:Partial<Omit<ExternalPhone,'reset'|'set'>>):void}
const empty={owner:null,url:null,expiresAt:0,loading:false,error:''};
// Fresh provider login is kept only in memory and explicitly opened by a second tap.
// This avoids popup blocking after the authenticated asynchronous request.
export const useExternalPhone=create<ExternalPhone>(set=>({...empty,generation:0,reset:()=>set(s=>({...empty,generation:s.generation+1})),set}));
export async function prepareExternalPhone(){
 const actor=useAppStore.getState().currentUserId;if(!actor||!voiceEnabled())return;
 let state=useExternalPhone.getState();if(state.owner&&state.owner!==actor){state.reset();state=useExternalPhone.getState();}
 if(state.loading)return;
 if(state.url&&state.expiresAt>Date.now())return;
 const generation=state.generation,started=Date.now();
 const current=()=>useAppStore.getState().currentUserId===actor&&useExternalPhone.getState().generation===generation;
 state.set({owner:actor,url:null,expiresAt:0,loading:true,error:''});
 try{
  const result=await voiceRequest<VoiceSession>('voice-session');if(!current())return;
  if(!validVoiceUrl(result.url))throw new Error('Invalid receiving phone address');
  if(!Number.isFinite(result.expiresIn)||result.expiresIn<=5)throw new Error('Receiving phone login expired');
  const expiresAt=started+(Math.min(result.expiresIn,60)-5)*1000;
  if(expiresAt<=Date.now())throw new Error('Receiving phone login expired');
  state.set({url:result.url,expiresAt});
 }catch(e){if(current())state.set({error:e instanceof Error?e.message:'Receiving phone unavailable'});}
 finally{if(current())state.set({loading:false});}
}
// Check again on tap: a backgrounded Home Screen app can suspend expiry timers.
export function externalPhoneIsCurrent(){
 const state=useExternalPhone.getState();return !!state.url&&state.owner===useAppStore.getState().currentUserId&&state.expiresAt>Date.now();
}
