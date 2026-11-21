/** Finance commands retain an uncertain intent until an existing read confirms its result. */
import {useRef,useState} from 'react';
import {FIN_ERRORS} from '@/lib/finance/labels';
import {GROUNDWORK_ERRORS,refusalCode} from '@/lib/parties/errors';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner as FailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {useFinanceCommand} from './designForms';
import {useIsAr} from './parts';
export function confirmedFinanceRefusal(error:unknown){
 if(error instanceof UserFacingError)return true;
 const code=refusalCode(error);
 return !!code&&code!=='stale_version'&&code!=='draft_exists'&&code!=='budget_not_draft'&&(Object.prototype.hasOwnProperty.call(FIN_ERRORS,code)||Object.prototype.hasOwnProperty.call(GROUNDWORK_ERRORS,code));
}
export async function financeRetry(work:()=>Promise<boolean>){if(!await work())throw new UserFacingError('');}
export function useFinanceReceipt<T>(allowed:()=>boolean,onSaved:(value:T)=>void|Promise<unknown>,memory?:{current:{read:()=>Promise<T>}|null}){
 const command=useFinanceCommand(allowed),pending=useRef<null|{read:()=>Promise<T>}>(memory?.current??null),active=useRef(false),[uncertain,setUncertain]=useState(!!pending.current),callback=useRef(onSaved);callback.current=onSaved;
 const finish=(value:T)=>{pending.current=null;if(memory)memory.current=null;setUncertain(false);return callback.current(value);};
 const run=async(write:()=>Promise<T>,read:()=>Promise<T>)=>{
  if(active.current)return false;active.current=true;
  try{return await command.run(async()=>{
   if(pending.current)return pending.current.read();
   const recovery={read};if(memory)memory.current=recovery;
   try{return await write();}catch(error){if(command.isCurrent()){if(!confirmedFinanceRefusal(error)){pending.current=recovery;if(memory)memory.current=recovery;setUncertain(true);}else if(memory?.current===recovery)memory.current=null;}throw error;}
  },finish);}finally{active.current=false;}
 };
 const retry=()=>financeRetry(()=>run(()=>Promise.reject(new UserFacingError('')),pending.current?.read??(()=>Promise.reject(new UserFacingError('')))));
 return {...command,uncertain,run,retry,reviewed:()=>{if(active.current||!command.isCurrent()||!allowed())return;pending.current=null;if(memory)memory.current=null;setUncertain(false);command.closeError();}};
}
export function FinanceReceiptFailure({command,retry}:{command:Pick<ReturnType<typeof useFinanceReceipt<unknown>>,'error'|'uncertain'|'attempt'|'closeError'|'retry'>;retry:()=>Promise<void>}){
 const ar=useIsAr();
 if(command.uncertain&&!command.error)return <div role="status"><p>{ar?'لم تتأكد النتيجة بعد.':'The result is still not confirmed.'}</p><Button tone="quiet" onClick={command.retry}>{ar?'إعادة المحاولة':'Try again'}</Button></div>;
 return command.error?<FailureBanner message={command.uncertain?ar?'لم تتأكد النتيجة. إعادة المحاولة تقرأ السجل دون تكرار الإجراء.':'The result is not confirmed. Retry reads the record without repeating the action.':command.error} attempt={command.attempt} onClose={command.closeError} onRetry={command.uncertain?command.retry:retry}/>:null;
}
