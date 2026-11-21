/** Remaining Finance forms reuse the shared kit; database permissions and original payloads remain authoritative. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';
import type { FinApi } from '@/lib/finance/api';
import { finError } from '@/lib/finance/labels';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useFinApi, useIsAr } from './parts';
let financeAuthorityEpoch=0;
function financeAccessIdentity(me:ReturnType<typeof useAccessStore.getState>['me']){return JSON.stringify([me?.user_id,me?.is_owner,me?.model_grants,me?.workspaces.map(workspace=>[workspace.id,workspace.kind,workspace.member,workspace.permissions])]);}
// Retire old work permanently, including an A -> B -> A cycle before React paints.
useAppStore.subscribe((state,previous)=>{if(state.currentUserId!==previous.currentUserId||state.authUid!==previous.authUid)financeAuthorityEpoch++;});
useAccessStore.subscribe((state,previous)=>{if(state.me!==previous.me&&financeAccessIdentity(state.me)!==financeAccessIdentity(previous.me))financeAuthorityEpoch++;});
export function financeMay(key: string) {
  const me = useAccessStore.getState().me;
  return !!useAppStore.getState().authUid && !!me && me.user_id === useAppStore.getState().currentUserId && scopeFor(me, 'finance', key) !== 'none';
}
export function financeFailure(reason: unknown, ar: boolean) {
  if (reason instanceof UserFacingError) return reason.message;
  const raw = reason instanceof Error ? reason.message : String(reason), translated = finError(reason, ar);
  if(translated!==raw)return translated;
  if (/42501|forbidden|permission|denied|\b40[13]\b/i.test(raw)) return ar ? 'ليست لديك صلاحية إكمال هذا الإجراء.' : 'You do not have permission to complete this action.';
  return translated !== raw ? translated : ar ? 'لم يكتمل الإجراء. بياناتك ما زالت هنا؛ حاول مرة أخرى.' : 'The action did not finish. Your entries are still here; try again.';
}
/** A failed read must not tell the person that an earlier acknowledged change failed. */
export function financeReadFailure(reason:unknown,ar:boolean){
 const raw=reason instanceof Error?reason.message:String(reason),known=finError(reason,ar);
 if(reason instanceof UserFacingError||known!==raw||/42501|forbidden|permission|denied|\b40[13]\b/i.test(raw))return financeFailure(reason,ar);
 return ar?'تعذّرت قراءة التفاصيل. أعد المحاولة لتحديثها.':'The details could not be loaded. Try again to reload them.';
}
export function useFinanceRead<T>(read: (api: FinApi) => Promise<T>, key: string, ready = true) {
  const api=useFinApi(),ar=useIsAr(),authority=useFinanceAuthorityKey(),scope=JSON.stringify([authority,key,ready]);
  const [state,setState]=useState<{scope:string;data:T|null;loading:boolean;error:string;attempt:number}>(()=>({scope,data:null,loading:ready,error:'',attempt:0}));
  const ticket=useRef(0),mounted=useRef(true),latest=useRef({read,authority,scope,ready});latest.current={read,authority,scope,ready};
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ticket.current++; }; }, []);
  const reload=useCallback(async()=>{
   if(!mounted.current)return false;
   const request=++ticket.current,start=latest.current,current=()=>mounted.current&&ticket.current===request&&latest.current.scope===start.scope&&financeAuthoritySnapshot()===start.authority;
   if(!start.ready){setState({scope:start.scope,data:null,loading:false,error:'',attempt:0});return false;}
   setState(old=>old.scope===start.scope?{...old,loading:true}:{scope:start.scope,data:null,loading:true,error:'',attempt:0});
   try{const data=await start.read(api);if(!current())return false;setState(old=>({scope:start.scope,data,loading:false,error:'',attempt:old.scope===start.scope?old.attempt:0}));return true;}
   catch(reason){if(current())setState(old=>({scope:start.scope,data:old.scope===start.scope&&!/42501|forbidden|permission|denied|\b40[134]\b|\bnot_found\b/i.test(String(reason))?old.data:null,loading:false,error:financeReadFailure(reason,ar),attempt:(old.scope===start.scope?old.attempt:0)+1}));return false;}
  },[api,ar,scope]);
  useEffect(()=>{void reload();return()=>{ticket.current++;};},[reload]);
  return {...(state.scope===scope?state:{scope,data:null,loading:ready,error:'',attempt:0}),reload,closeError:()=>setState(old=>({...old,error:''})),retry:async()=>{if(!await reload())throw new UserFacingError(ar?'تعذر تحديث البيانات.':'The details could not be refreshed.');}};
}
export function useFinanceCommand(allowed: () => boolean) {
  const ar = useIsAr(), actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [saved, setSaved] = useState(false);
  const authority=financeAuthoritySnapshot();
  const lock = useRef(false), mounted = useRef(true), latest = useRef({ actor, allowed }); latest.current = { actor, allowed };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!saved) return; const timer = setTimeout(() => setSaved(false), 2000); return () => clearTimeout(timer); }, [saved]);
  const run = async <T,>(work: () => Promise<T>, acknowledged?: (result: T) => void | Promise<unknown>) => {
    const startActor = actor, current = () => mounted.current && latest.current.actor === startActor && `${useAppStore.getState().currentUserId}:${useAppStore.getState().authUid??''}`===startActor&&financeAuthoritySnapshot()===authority;
    if (lock.current || !current() || !latest.current.allowed()) return false;
    lock.current = true; setBusy(true); setSaved(false);
    try {
      let result: T;
      try { result = await work(); }
      catch (reason) { if (current()) { setError(financeFailure(reason, ar)); setAttempt((number) => number + 1); } return false; }
      if (!current()) return true;
      setError(''); setSaved(true);
      // Follow-up reads own their failure state. An acknowledged write cannot enter the save retry branch.
      await acknowledged?.(result);
      return true;
    } finally { lock.current = false; if (current()) setBusy(false); }
  };
  return { busy, error, attempt, saved, run, isCurrent:()=>mounted.current&&latest.current.actor===actor&&`${useAppStore.getState().currentUserId}:${useAppStore.getState().authUid??''}`===actor&&financeAuthoritySnapshot()===authority, closeError: () => setError('') };
}

/** Actor/model/workspace grants are read synchronously as well as subscribed, fencing replies before React rerenders. */
export function financeAuthoritySnapshot(extraKinds:string[]=[]){
 const state=useAppStore.getState(),access=useAccessStore.getState().me;
 return JSON.stringify([financeAuthorityEpoch,`${state.currentUserId}:${state.authUid??''}`,access?.user_id,access?.is_owner,access?.model_grants,access?.workspaces.filter(workspace=>workspace.kind==='finance'||extraKinds.includes(workspace.kind)).map(workspace=>[workspace.id,workspace.member,workspace.permissions])]);
}
export function useFinanceAuthorityKey(extraKinds:string[]=[]){
 useAppStore(state=>`${state.currentUserId}:${state.authUid??''}`);useAccessStore(state=>state.me);return financeAuthoritySnapshot(extraKinds);
}

/** Serial partial settings writes preserve their owning context while waiting. */
export function createFinanceQueue(allowed:()=>boolean){
 const authority=financeAuthoritySnapshot();let tail=Promise.resolve();
 return <T,>(work:()=>Promise<T>):Promise<T>=>{const next=tail.then(()=>{if(!allowed()||financeAuthoritySnapshot()!==authority)throw new UserFacingError(useAppStore.getState().language==='ar'?'لم تعد صلاحية الإعدادات متاحة.':'Settings permission is no longer available.');return work();});tail=next.then(()=>undefined,()=>undefined);return next;};
}
