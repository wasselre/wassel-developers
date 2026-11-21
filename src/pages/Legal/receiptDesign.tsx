/** Unknown Legal command results remain bound to a pure existing read, even after closing the form. */
import {useRef,useState} from 'react';
import {LEGAL_ERRORS} from '@/lib/legal/labels';
import {GROUNDWORK_ERRORS,refusalCode} from '@/lib/parties/errors';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {useLegalMemoryDraft} from './designScope';
import {useAct,useIsAr} from './parts';
export function confirmedLegalRefusal(reason:unknown){if(reason instanceof UserFacingError)return true;const code=refusalCode(reason);return !!code&&!['stale_version','pack_changed','origin_changed'].includes(code)&&(Object.prototype.hasOwnProperty.call(LEGAL_ERRORS,code)||Object.prototype.hasOwnProperty.call(GROUNDWORK_ERRORS,code));}
export async function legalRetry(work:()=>Promise<boolean>){if(!await work())throw new UserFacingError('');}
export function useLegalReceipt<T>(key:string,allowed:()=>boolean,onSaved:(value:T)=>void|Promise<unknown>){
 const command=useAct(),[memory,setMemory]=useLegalMemoryDraft<{read:()=>Promise<T>}|null>(`receipt:${key}`,()=>null),pending=useRef(memory),active=useRef(false),[uncertain,setUncertain]=useState(!!memory),callback=useRef(onSaved);callback.current=onSaved;
 const finish=(value:T)=>{pending.current=null;setMemory(null);setUncertain(false);return callback.current(value);};
 const run=async(write:()=>Promise<T>,read:()=>Promise<T>)=>{
  if(active.current||!command.isCurrent()||!allowed())return false;active.current=true;
  try{return await command.act(async()=>{
   if(pending.current)return pending.current.read();
   const recovery={read};setMemory(recovery);
   try{return await write();}catch(reason){if(command.isCurrent()){if(!confirmedLegalRefusal(reason)){pending.current=recovery;setMemory(recovery);setUncertain(true);}else setMemory(null);}throw reason;}
  },value=>finish(value as T));}finally{active.current=false;}
 };
 const retry=()=>legalRetry(()=>run(()=>Promise.reject(new UserFacingError('')),pending.current?.read??(()=>Promise.reject(new UserFacingError('')))));
 return {...command,uncertain,run,retry,reviewed:()=>{if(active.current||!command.isCurrent()||!allowed())return;pending.current=null;setMemory(null);setUncertain(false);command.clear();}};
}
export function LegalReceiptFailure({command,retry}:{command:Pick<ReturnType<typeof useLegalReceipt<unknown>>,'error'|'uncertain'|'attempt'|'clear'|'retry'>;retry:()=>Promise<void>}){
 const ar=useIsAr();
 if(command.uncertain&&!command.error)return <div role="status"><p>{ar?'لم تتأكد النتيجة بعد.':'The result is still not confirmed.'}</p><Button tone="quiet" onClick={command.retry}>{ar?'إعادة المحاولة':'Try again'}</Button></div>;
 return command.error?<RevealedFailureBanner message={command.uncertain?ar?'لم تتأكد النتيجة. إعادة المحاولة تقرأ السجل دون تكرار الإجراء.':'The result is not confirmed. Retry reads the record without repeating the action.':command.error} attempt={command.attempt} onClose={command.clear} onRetry={command.uncertain?command.retry:retry}/>:null;
}
