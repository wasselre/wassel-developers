/** Upload only. A pending file and its original promise survive in this actor's private tab draft. */
import {useContext,useLayoutEffect,useRef} from 'react';
import {LegalApiContext} from '@/lib/legal/api';
import {FileAdder} from '@/components/ui/standard/FileAdder';
import {UploadProgress} from '@/components/ui/standard/FileList';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {legalAuthoritySnapshot,legalFailure,useLegalAuthorityKey,useLegalMemoryDraft} from './designScope';
import {LegalFileButton} from './FilePreview';
import {useIsAr,useT} from './parts';
export interface LegalUpload{id:string;sha256:string;name:string}
interface UploadJob{file:File;work:Promise<LegalUpload>;attempt:number;error?:string}
export function LegalFileBox({draftKey,label,value,onChange,onPending,disabledReason,hideLabel=false}:{draftKey:string;label:string;value:LegalUpload|null;onChange:(value:LegalUpload)=>void;onPending?:(pending:boolean)=>void;disabledReason?:string;hideLabel?:boolean}){
 const api=useContext(LegalApiContext),scope=useLegalAuthorityKey(),ar=useIsAr(),t=useT(),[state,setState]=useLegalMemoryDraft<UploadJob|null>('file-upload:'+draftKey,()=>null),lock=useRef(false),latest=useRef({scope,draftKey,onChange,onPending,disabledReason});latest.current={scope,draftKey,onChange,onPending,disabledReason};
 const current=()=>latest.current.scope===scope&&latest.current.draftKey===draftKey&&legalAuthoritySnapshot()===scope&&!latest.current.disabledReason;
 useLayoutEffect(()=>{
  let active=true;latest.current.onPending?.(!!state);
  if(state&&!state.error)state.work.then(result=>{if(active&&current()){latest.current.onChange(result);setState(null);lock.current=false;latest.current.onPending?.(false);}},reason=>{if(active&&current()){setState({...state,error:legalFailure(reason,ar)});lock.current=false;}});
  return()=>{active=false;latest.current.onPending?.(false);};
 },[state?.work,state?.error,scope,draftKey]);
 const add=(file:File,attempt:number)=>{
  if(lock.current||!current())return false;lock.current=true;latest.current.onPending?.(true);
  const work=Promise.resolve().then(async()=>{if(!current())throw new UserFacingError(t('\u062a\u063a\u064a\u0651\u0631\u062a \u0627\u0644\u0635\u0641\u062d\u0629\u061b \u0627\u062e\u062a\u0631 \u0627\u0644\u0645\u0644\u0641 \u0645\u0646 \u062c\u062f\u064a\u062f.','The page changed; choose the file again.'));const uploaded=await api.upload(file);return {...uploaded,name:file.name};});
  // A route can leave before the effect subscribes. Keep the result for reopening without an unhandled rejection.
  void work.catch(()=>undefined);setState({file,work,attempt});return true;
 };
 return <div className="legal-file-adder">{!hideLabel&&<span className="legal-field__label">{label}</span>}{value&&<LegalFileButton fileId={value.id} name={value.name}>{value.name}</LegalFileButton>}
  {state?<><bdi>{state.file.name}</bdi>{!state.error?<UploadProgress label={t('\u062c\u0627\u0631\u064d \u0627\u0644\u0631\u0641\u0639','Uploading')}/>:<RevealedFailureBanner message={state.error} attempt={state.attempt} onClose={()=>{setState(null);lock.current=false;latest.current.onPending?.(false);}} closeLabel={t('\u0625\u0632\u0627\u0644\u0629 \u0627\u0644\u0645\u0644\u0641 \u0627\u0644\u0645\u062e\u062a\u0627\u0631','Remove chosen file')} onRetry={async()=>{if(!add(state.file,state.attempt+1))throw new UserFacingError(t('\u062a\u0639\u0630\u0651\u0631 \u0631\u0641\u0639 \u0627\u0644\u0645\u0644\u0641.','The file could not be uploaded.'));}}/>}</>:<FileAdder label={label} accept="" multiple={false} disabledReason={disabledReason} onAdd={files=>{if(files[0])add(files[0],1);}} hint={t('\u0645\u0644\u0641 \u0648\u0627\u062d\u062f.','One file.')}/>}
 </div>;
}
