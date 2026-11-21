/** The existing server deduplicates these specific operations; keep the original private intent and key. */
import {useRef} from 'react';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {useLegalMemoryDraft} from './designScope';
import {confirmedLegalRefusal} from './receiptDesign';
import {useAct,useT} from './parts';
export function useLegalIntent<T,R>(key:string,initial:()=>T,allowed:()=>boolean,write:(intent:T,recovering:boolean)=>Promise<R>,onSaved:(value:R)=>void|Promise<unknown>){
 const [draft,setDraft,clear]=useLegalMemoryDraft<{fields:T;intent:T|null;receipt:R|null}>(`intent:${key}`,()=>({fields:initial(),intent:null,receipt:null})),command=useAct(),active=useRef(false),receipt=draft.receipt,completed=useRef(false),recorded=useRef(!!draft.receipt),callback=useRef(onSaved);callback.current=onSaved;
 const run=async()=>{if(active.current||recorded.current||!allowed()||!command.isCurrent())return false;active.current=true;try{return await command.act(async()=>{const intent=draft.intent??structuredClone(draft.fields);setDraft({fields:intent,intent,receipt:null});try{return await write(intent,!!draft.intent);}catch(reason){if(command.isCurrent()&&!draft.intent&&confirmedLegalRefusal(reason))setDraft({fields:intent,intent:null,receipt:null});throw reason;}},value=>{recorded.current=true;setDraft({fields:draft.intent??draft.fields,intent:null,receipt:value as R});});}finally{active.current=false;}};
 const set=<K extends keyof T>(key:K,value:T[K])=>{if(!recorded.current&&!draft.intent&&!command.busy&&allowed())setDraft(old=>({...old,fields:{...old.fields,[key]:value}}));};
 const complete=()=>{if(!receipt||completed.current||!command.isCurrent())return;completed.current=true;clear();return callback.current(receipt);};
 return {...command,run,receipt,complete,saved:!!receipt,fields:draft.fields,frozen:!!draft.intent,set,reviewed:(fields:T)=>{if(recorded.current||active.current||!command.isCurrent()||!allowed())return;setDraft({fields,intent:null,receipt:null});command.clear();}};
}
export function LegalIntentFailure({command,retry}:{command:{frozen:boolean;error:string;attempt:number;busy:boolean;clear:()=>void};retry:()=>Promise<boolean>}){
 const t=useT(),message=command.frozen?t('لم تتأكد النتيجة. إعادة المحاولة تتحقق من المحاولة نفسها أو تكملها؛ لا تبدأ إجراءً آخر.','The result is not confirmed. Retry checks or completes the same attempt; it does not start another action.'):command.error;
 if(command.error)return <RevealedFailureBanner message={message} attempt={command.attempt} onClose={command.clear} onRetry={async()=>{if(!await retry())throw new UserFacingError('');}}/>;
 return command.frozen&&!command.busy?<div role="status"><p>{message}</p><Button tone="quiet" onClick={retry}>{t('إعادة المحاولة','Try again')}</Button></div>:null;
}
