import {create} from 'zustand';
import {useAppStore} from '@/stores/appStore';
import {validVoiceUrl,voiceEnabled,voiceRequest,type VoiceStatus,type VoiceSession} from './client';
import {prefersExternalPhone,prepareExternalPhone} from './external';
interface VoiceState {owner:string|null;url:string|null;status:VoiceStatus|null;loading:boolean;error:string;minimized:boolean;opened:boolean;generation:number;reset():void;set(value:Partial<Omit<VoiceState,'reset'|'set'>>):void}
const empty={owner:null,url:null,status:null,loading:false,error:'',minimized:false,opened:false};
// The one-minute login URL is memory-only. Never put it in storage, analytics, or logs.
export const useVoicePhone=create<VoiceState>(set=>({...empty,generation:0,reset:()=>set(s=>({...empty,generation:s.generation+1})),set}));
export async function openVoicePhone(){
 const actor=useAppStore.getState().currentUserId;if(!actor||!voiceEnabled())return;
 let state=useVoicePhone.getState();if(state.owner&&state.owner!==actor){state.reset();state=useVoicePhone.getState();}
 if(state.loading)return;
 if(state.url){state.set({minimized:false});return;} // Never reconnect a phone that may be in a call.
 if(prefersExternalPhone()){await prepareExternalPhone();return;}
 const generation=state.generation;const current=()=>useAppStore.getState().currentUserId===actor&&useVoicePhone.getState().generation===generation;
 state.set({owner:actor,loading:true,error:'',minimized:false,opened:true});
 try{const result=await voiceRequest<VoiceSession>('voice-session');if(!current())return;if(!validVoiceUrl(result.url))throw new Error('Invalid receiving phone address');state.set({url:result.url,status:result.status});}
 catch(e){if(current())state.set({error:e instanceof Error?e.message:'Receiving phone unavailable'});}
 finally{if(current())state.set({loading:false});}
}
export async function refreshVoiceStatus(){
 const actor=useAppStore.getState().currentUserId;if(!actor||!voiceEnabled())return;const state=useVoicePhone.getState(),generation=state.generation;
 try{const status=await voiceRequest<VoiceStatus>('voice-status');if(useAppStore.getState().currentUserId===actor&&useVoicePhone.getState().generation===generation)state.set({owner:actor,status,error:''});}
 catch(e){if(useAppStore.getState().currentUserId===actor&&useVoicePhone.getState().generation===generation)state.set({owner:actor,error:e instanceof Error?e.message:'Receiving phone unavailable'});}
}
