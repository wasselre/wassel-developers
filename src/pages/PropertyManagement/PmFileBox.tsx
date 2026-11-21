/** Upload-only draft: the selected file and its original upload promise survive closing in this private tab. */
import {useContext,useLayoutEffect,useRef} from 'react';
import {PmApiContext} from '@/lib/propertyManagement/api';
import {FileAdder} from '@/components/ui/standard/FileAdder';
import {UploadProgress} from '@/components/ui/standard/FileList';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmAuthoritySnapshot,pmFailure,usePmAuthorityKey,usePmMemoryDraft} from './designScope';
import {usePmText} from './standardPm';
export interface PmUpload{id:string;name:string}
interface Job{file:File;work:Promise<PmUpload>;attempt:number;error?:string}
export function PmFileBox({draftKey,label,value,onChange,onPending,disabledReason,accept='',hint}:{draftKey:string;label:string;value:PmUpload|null;onChange:(file:PmUpload)=>void;onPending:(value:boolean)=>void;disabledReason?:string;accept?:string;hint?:string}){
 const api=useContext(PmApiContext),scope=usePmAuthorityKey(),{t,isAr}=usePmText(),[job,setJob]=usePmMemoryDraft<Job|null>('pm-upload:'+draftKey,()=>null),lock=useRef(false),latest=useRef({scope,draftKey,onChange,onPending,disabledReason});latest.current={scope,draftKey,onChange,onPending,disabledReason};
 const current=()=>latest.current.scope===scope&&latest.current.draftKey===draftKey&&pmAuthoritySnapshot()===scope&&!latest.current.disabledReason;
 useLayoutEffect(()=>{let mounted=true;latest.current.onPending(!!job);if(job&&!job.error)job.work.then(file=>{if(mounted&&current()){latest.current.onChange(file);setJob(null);lock.current=false;latest.current.onPending(false);}},reason=>{if(mounted&&current()){setJob({...job,error:pmFailure(reason,isAr)});lock.current=false;}});return()=>{mounted=false;latest.current.onPending(false);};},[job?.work,job?.error,scope,draftKey]);
 const add=(file:File,attempt:number)=>{if(lock.current||!current())return false;lock.current=true;latest.current.onPending(true);const work=Promise.resolve().then(async()=>{if(!current())throw new UserFacingError(t('تغيّرت الصفحة؛ اختر الملف من جديد.','The page changed; choose the file again.'));return {id:await api.upload(file),name:file.name};});void work.catch(()=>undefined);setJob({file,work,attempt});return true;};
 return <div className="pm-standard__form">{value&&<bdi>{value.name}</bdi>}{job?<><bdi>{job.file.name}</bdi>{!job.error?<UploadProgress label={t('جارٍ الرفع','Uploading')}/>:<RevealedFailureBanner message={job.error} attempt={job.attempt} closeLabel={t('إزالة الملف المختار','Remove chosen file')} onClose={()=>{setJob(null);lock.current=false;onPending(false);}} onRetry={async()=>{if(!add(job.file,job.attempt+1))throw new UserFacingError(t('تعذّر رفع الملف.','The file could not be uploaded.'));}}/>}</>:<FileAdder accept={accept} label={label} multiple={false} disabledReason={disabledReason} onAdd={files=>{if(files[0])add(files[0],1);}} hint={hint??t('ملف واحد اختياري.','One optional file.')}/>}</div>;
}
