/** Unknown Property Management command results remain bound to a pure existing read, even after closing the form. */
import {useEffect,useRef,useState} from 'react';
import {hasWords} from '@/lib/propertyManagement/labels';
import {refusalCode} from '@/lib/parties/errors';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmFailure,usePmMemoryDraft} from './designScope';
import {useAct,useIsAr} from './parts';
export function confirmedPmRefusal(reason:unknown){if(reason instanceof UserFacingError)return true;const code=refusalCode(reason);return !!code&&hasWords(code);}
export async function pmRetry(work:()=>Promise<boolean>){if(!await work())throw new UserFacingError('');}
export function usePmReceipt<T>(key:string,allowed:()=>boolean,onSaved:(value:T)=>void|Promise<unknown>,onReadFailure?:(reason:unknown)=>void,onReadObserved?:(value:unknown)=>void){
 const command=useAct(),ar=useIsAr(),[memory,setMemory]=usePmMemoryDraft<{read:(report?:(value:unknown)=>void)=>Promise<T>}|null>(`receipt:${key}`,()=>null),pending=useRef(memory),active=useRef(false),[uncertain,setUncertain]=useState(!!memory),[readingError,setReadingError]=useState(''),[refused,setRefused]=useState(''),callback=useRef(onSaved),failedRead=useRef(onReadFailure),observedRead=useRef(onReadObserved);callback.current=onSaved;failedRead.current=onReadFailure;observedRead.current=onReadObserved;
 const finish=(value:T)=>{pending.current=null;setMemory(null);setUncertain(false);setReadingError('');return callback.current(value);};
 const run=async(write:()=>Promise<T>,read:(report?:(value:unknown)=>void)=>Promise<T>)=>{
  if(active.current||!command.isCurrent()||!allowed())return false;active.current=true;setRefused('');
  try{return await command.act(async()=>{
   if(pending.current){try{return await pending.current.read(value=>{if(command.isCurrent())observedRead.current?.(value);});}catch(reason){if(command.isCurrent()){setReadingError(pmFailure(reason,ar,true));failedRead.current?.(reason);}throw reason;}}
   const recovery={read};setMemory(recovery);
   try{return await write();}catch(reason){if(command.isCurrent()){if(!confirmedPmRefusal(reason)){pending.current=recovery;setMemory(recovery);setUncertain(true);}else{setMemory(null);setRefused(refusalCode(reason));}}throw reason;}
  },value=>finish(value as T));}finally{active.current=false;}
 };
 const retry=()=>pmRetry(()=>run(()=>Promise.reject(new UserFacingError('')),pending.current?.read??(()=>Promise.reject(new UserFacingError('')))));
 return {...command,uncertain,readingError,refused,run,retry,reviewed:()=>{if(active.current||!command.isCurrent()||!allowed())return;pending.current=null;setMemory(null);setUncertain(false);setReadingError('');command.clear();}};
}
/**
 * A refusal about one box the person typed (an amount over what is left, say): sending the same value again cannot
 * succeed, so the banner offers no «Try again»; it names the reason and puts the person back in that box (owner feedback
 * 7 Dec 2026).
 */
export interface PmReceiptFix{codes:string[];label:string;target:()=>HTMLElement|null}
export function PmReceiptFailure({command,retry,fix}:{command:Pick<ReturnType<typeof usePmReceipt<unknown>>,'error'|'uncertain'|'readingError'|'attempt'|'clear'|'retry'>&{refused?:string};retry:()=>Promise<void>;fix?:PmReceiptFix}){
 const ar=useIsAr(),toField=!!fix&&!command.uncertain&&!!command.error&&!!command.refused&&fix.codes.includes(command.refused),target=useRef(fix?.target);target.current=fix?.target;
 useEffect(()=>{if(!toField)return;/* after the banner takes the focus to announce itself */const timer=window.setTimeout(()=>target.current?.()?.focus(),0);return()=>window.clearTimeout(timer);},[toField,command.attempt]);
 if(toField)return <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.clear} retryLabel={fix.label} onRetry={()=>undefined} returnFocusRef={{get current(){return target.current?.()??null;}}}/>;
 if(command.uncertain&&!command.error)return <div role="status"><p>{ar?'لم تتأكد النتيجة بعد.':'The result is still not confirmed.'}</p><Button tone="quiet" onClick={command.retry}>{ar?'إعادة المحاولة':'Try again'}</Button></div>;
 return <>{command.error&&<RevealedFailureBanner message={command.uncertain?ar?'لم تتأكد النتيجة. إعادة المحاولة تقرأ السجل دون تكرار الإجراء.':'The result is not confirmed. Retry reads the record without repeating the action.':command.error} attempt={command.attempt} onClose={command.clear} onRetry={command.uncertain?command.retry:retry}/>} {command.uncertain&&command.readingError&&<p className="pm-standard__note">{command.readingError}</p>}</>;
}
