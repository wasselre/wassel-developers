/** Private tab state belongs to the current signed-in person and live grants, including outside this workspace. */
import {Fragment,useRef,useState,type ReactNode,type SetStateAction} from 'react';
import {useAppStore} from '@/stores/appStore';
import {scopeFor,useAccessStore} from '@/lib/access/useAccess';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmError,hasWords} from '@/lib/propertyManagement/labels';
let authorityEpoch=0;
export function pmAuthoritySnapshot(){
 const state=useAppStore.getState(),me=useAccessStore.getState().me,user=state.users?.find(u=>u.id===state.currentUserId),profile=state.profiles?.find(p=>p.id===user?.profile_id);
 return JSON.stringify([authorityEpoch,typeof location==='undefined'?'preview':location.origin,state.currentUserId,state.authUid,user?.profile_id,user?.is_active,profile?.is_admin,me?.user_id,me?.is_owner,me?.model_grants,me?.workspaces.map(w=>[w.id,w.kind,w.member,w.permissions])]);
}
let active:{scope:string;values:Map<string,unknown>}|null=null;
// A -> B -> A is a new authority lifetime even before React paints the intermediate state.
const forget=()=>{authorityEpoch++;active?.values.clear();active=null;};
function grants(me:ReturnType<typeof useAccessStore.getState>['me']){return JSON.stringify([me?.user_id,me?.is_owner,me?.model_grants,me?.workspaces.map(w=>[w.id,w.kind,w.member,w.permissions])]);}
function personScope(state:ReturnType<typeof useAppStore.getState>){const user=state.users?.find(u=>u.id===state.currentUserId),profile=state.profiles?.find(p=>p.id===user?.profile_id);return JSON.stringify([state.currentUserId,state.authUid,user?.profile_id,user?.is_active,profile?.is_admin]);}
useAppStore.subscribe((state,previous)=>{if(personScope(state)!==personScope(previous))forget();});
useAccessStore.subscribe((state,previous)=>{if(state.me!==previous.me&&grants(state.me)!==grants(previous.me))forget();});
export function usePmAuthorityKey(){useAppStore(s=>s.currentUserId+':'+s.authUid);useAppStore(s=>s.users);useAppStore(s=>s.profiles);useAccessStore(s=>s.me);const scope=pmAuthoritySnapshot();if(active?.scope!==scope)active={scope,values:new Map()};return scope;}
export function PropertyAuthority({children}:{children:ReactNode}){const scope=usePmAuthorityKey();return <Fragment key={scope}>{children}</Fragment>;}
/** Read-only discovery for reopening an unresolved command after its record's status changed. */
export function pmPendingDraftKeys(prefix:string){return active?.scope===pmAuthoritySnapshot()?Array.from(active.values.entries()).filter(([key,value])=>key.startsWith(prefix)&&!!value).map(([key])=>key):[];}
export function pmMay(permission:string){const state=useAppStore.getState(),me=useAccessStore.getState().me;return !!state.authUid&&!!me&&me.user_id===state.currentUserId&&scopeFor(me,'property',permission)!=='none';}
export function pmFailure(reason:unknown,ar:boolean,read=false){
 if(reason instanceof UserFacingError)return reason.message;
 const raw=reason instanceof Error?reason.message:String(reason),code=raw.split(':')[0]?.trim();
 if(read&&!hasWords(code??''))return ar?'تعذرت قراءة التفاصيل. أعد المحاولة لتحديثها.':'The details could not be loaded. Try again to reload them.';
 return pmError(reason,ar);
}
/** A separate history refusal does not revoke the readable record that owns it. */
export function pmRecordReadLost(reason:unknown){const raw=String(reason);return !/pm\.history\.view/.test(raw)&&/not_found|permission_required|forbidden|denied|42501|\b40[134]\b/i.test(raw);}
export function usePmMemoryDraft<T>(key:string,initial:()=>T){
 const scope=usePmAuthorityKey();if(active?.scope!==scope)active={scope,values:new Map()};const store=active.values,fresh=useRef(initial);fresh.current=initial;
 const load=()=>store.has(key)?store.get(key) as T:fresh.current(),[state,setState]=useState(()=>({key,store,value:load()})),value=state.key===key&&state.store===store?state.value:load();
 if(state.key!==key||state.store!==store)setState({key,store,value});const latest=useRef({key,store,value});latest.current={key,store,value};
 const set=(next:SetStateAction<T>)=>{if(pmAuthoritySnapshot()!==scope)return;const current=latest.current,value=typeof next==='function'?(next as (value:T)=>T)(current.value):next;current.store.set(current.key,value);latest.current={...current,value};setState({key:current.key,store:current.store,value});};
 const clear=(value:T=fresh.current())=>{if(pmAuthoritySnapshot()!==scope)return;const current=latest.current;current.store.delete(current.key);latest.current={...current,value};setState({...current,value});};
 return [value,set,clear] as const;
}
export function createPmQueue(allowed:()=>boolean){
 const scope=pmAuthoritySnapshot();let tail=Promise.resolve();
 return <T,>(work:()=>Promise<T>):Promise<T>=>{const next=tail.then(()=>{if(!allowed()||pmAuthoritySnapshot()!==scope)throw new UserFacingError(useAppStore.getState().language==='ar'?'لم يعد هذا الإجراء متاحاً.':'This action is no longer available.');return work();});tail=next.then(()=>undefined,()=>undefined);return next;};
}
