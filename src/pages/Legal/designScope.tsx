/** Legal's private UI state follows the current person and live grants; never stored on the device. */
import {useRef,useState,type SetStateAction} from 'react';
import {useAppStore} from '@/stores/appStore';
import {scopeFor,useAccessStore} from '@/lib/access/useAccess';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {legalError} from '@/lib/legal/labels';
let authorityEpoch=0;
export function legalAuthoritySnapshot(){
 const state=useAppStore.getState(),me=useAccessStore.getState().me;
 return JSON.stringify([authorityEpoch,typeof location==='undefined'?'preview':location.origin,state.currentUserId,state.authUid,me?.user_id,me?.is_owner,me?.model_grants,me?.workspaces.map(workspace=>[workspace.id,workspace.kind,workspace.member,workspace.permissions])]);
}
export function useLegalAuthorityKey(){useAppStore(state=>`${state.currentUserId}:${state.authUid??''}`);useAccessStore(state=>state.me);const scope=legalAuthoritySnapshot();if(active?.scope!==scope)active={scope,values:new Map()};return scope;}
export function legalMay(permission:string){const state=useAppStore.getState(),me=useAccessStore.getState().me;return !!state.authUid&&!!me&&me.user_id===state.currentUserId&&scopeFor(me,'legal',permission)!=='none';}
export function legalFailure(reason:unknown,ar:boolean,read=false){
 if(reason instanceof UserFacingError)return reason.message;
 const raw=reason instanceof Error?reason.message:String(reason),translated=legalError(reason,ar);
 if(translated!==raw)return translated;
 if(/42501|forbidden|permission|denied|\b40[13]\b/i.test(raw))return ar?'ليست لديك صلاحية إكمال هذا الإجراء.':'You do not have permission to complete this action.';
 return read?ar?'تعذّرت قراءة التفاصيل. أعد المحاولة لتحديثها.':'The details could not be loaded. Try again to reload them.':ar?'لم يكتمل الإجراء. بياناتك ما زالت هنا؛ حاول مرة أخرى.':'The action did not finish. Your entries are still here; try again.';
}
let active:{scope:string;values:Map<string,unknown>}|null=null;
// Observe identity/grant transitions even while this workspace is unmounted. Switching back must not resurrect a prior draft.
function forgetPrivateEntries(){authorityEpoch++;active?.values.clear();active=null;}
function accessIdentity(me:ReturnType<typeof useAccessStore.getState>['me']){return JSON.stringify([me?.user_id,me?.is_owner,me?.model_grants,me?.workspaces.map(workspace=>[workspace.id,workspace.kind,workspace.member,workspace.permissions])]);}
useAppStore.subscribe((state,previous)=>{if(state.currentUserId!==previous.currentUserId||state.authUid!==previous.authUid)forgetPrivateEntries();});
useAccessStore.subscribe((state,previous)=>{if(state.me!==previous.me&&accessIdentity(state.me)!==accessIdentity(previous.me))forgetPrivateEntries();});

/** Closing a form keeps its entries in this tab. A change of person or grants discards the old store permanently. */
export function useLegalMemoryDraft<T>(key:string,initial:()=>T){
 const scope=useLegalAuthorityKey();if(active?.scope!==scope)active={scope,values:new Map()};const store=active.values,fresh=useRef(initial);fresh.current=initial;
 const load=()=>store.has(key)?store.get(key) as T:fresh.current();
 const [state,setState]=useState(()=>({key,store,value:load()})),value=state.key===key&&state.store===store?state.value:load();
 if(state.key!==key||state.store!==store)setState({key,store,value});
 const latest=useRef({key,store,value});latest.current={key,store,value};
 const set=(next:SetStateAction<T>)=>{if(legalAuthoritySnapshot()!==scope)return;const current=latest.current,value=typeof next==='function'?(next as (value:T)=>T)(current.value):next;current.store.set(current.key,value);latest.current={...current,value};setState({key:current.key,store:current.store,value});};
 const clear=(value:T=fresh.current())=>{if(legalAuthoritySnapshot()!==scope)return;const current=latest.current;current.store.delete(current.key);latest.current={...current,value};setState({...current,value});};
 return [value,set,clear] as const;
}

/** Partial settings are queued only for the original actor/grants, including before React rerenders. */
export function createLegalQueue(allowed:()=>boolean){
 const authority=legalAuthoritySnapshot();let tail=Promise.resolve();
 return <T,>(work:()=>Promise<T>):Promise<T>=>{const next=tail.then(()=>{if(!allowed()||legalAuthoritySnapshot()!==authority)throw new UserFacingError(useAppStore.getState().language==='ar'?'لم تعد صلاحية الإعدادات متاحة.':'Settings permission is no longer available.');return work();});tail=next.then(()=>undefined,()=>undefined);return next;};
}
