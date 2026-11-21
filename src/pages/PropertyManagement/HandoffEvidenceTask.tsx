/** Original manual evidence policy: a colleague, receiver off, same handoff, original uploaded file. */
import {useContext,useRef,useState} from 'react';
import {PmApiContext} from '@/lib/propertyManagement/api';
import type {Handoff} from '@/lib/handoffs/api';
import {EVIDENCE_HINT_WORDS} from '@/lib/handoffs/api';
import {useAppStore} from '@/stores/appStore';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmMemoryDraft,pmFailure} from './designScope';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {useAct,riyadhToday} from './parts';
import {PmFileBox,type PmUpload} from './PmFileBox';
import {usePmText,pmDay} from './standardPm';
export function HandoffEvidenceTask({handoff,onClose,onSaved}:{handoff:Handoff;onClose:()=>void;onSaved:()=>void}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),[f,set,clear]=usePmMemoryDraft('handoff-evidence:'+handoff.id,()=>({source:handoff,version:handoff.version,date:riyadhToday(),note:'',file:null as PmUpload|null,receipt:null as Handoff|null})),inspect=useAct(),once=useRef(false),pending=useRef(false),[uploading,setUploading]=useState(false),[message,setMessage]=useState(''),completed=useRef(false),command=usePmReceipt<Handoff>('handoff-evidence:'+handoff.id,()=>true,value=>set(old=>({...old,receipt:value}))),busy=inspect.busy||command.busy,frozen=command.uncertain||!!f.receipt;
 const checked=async()=>{const current=await api.handoff(handoff.id);if(!current.can.record_evidence||current.receiver_on||current.version!==f.version)throw new UserFacingError(t('تغيّرت الإحالة أو صلاحية الإثبات. أعد قراءة السجل؛ إدخالك ما زال هنا.','The handoff or evidence permission changed. Reload the record; your entries are still here.'));return current;};
 const submit=async()=>{if(once.current||pending.current||f.receipt||!command.isCurrent()||!command.uncertain&&!form.check())return false;once.current=true;setMessage('');try{
  if(command.uncertain)return command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
  if(!await inspect.act(checked)||!command.isCurrent())return false;const actor=useAppStore.getState().currentUserId,date=f.date,note=f.note.trim(),file=f.file?.id??null;
  return command.run(async()=>{const value=await api.recordEvidence(handoff.id,date,note,file);if(value.id!==handoff.id||value.status!=='answered'||value.answered_mode!=='manual')throw new Error('Unconfirmed evidence receipt');return value as unknown as Handoff;},async()=>{const value=await api.handoff(handoff.id);if(value.status!=='answered'||value.answered_mode!=='manual'||value.evidence?.by?.id!==actor||value.evidence.date!==date||value.evidence.note!==note||value.evidence.file_id!==file)throw new UserFacingError(t('لم تؤكد القراءة تسجيل الإثبات. لم نكرر التسجيل أو رفع الملف.','This read has not confirmed the evidence. It has not been recorded or uploaded again.'));return value;});
 }catch(reason){if(command.isCurrent())setMessage(pmFailure(reason,isAr));return false;}finally{once.current=false;}};
 const finish=()=>{if(!f.receipt||completed.current||!command.isCurrent())return;completed.current=true;clear();onSaved();};
 return <TaskPage title={t('سجّل ما تم خارج التطبيق','Record what happened outside the app')} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy} primary={{label:command.uncertain?t('التحقق من الإثبات السابق','Check the earlier evidence'):t('تسجيل الإثبات','Record evidence'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,disabledReason:uploading?t('انتظر اكتمال رفع الملف.','Wait for the file upload.'):undefined,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>{inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(submit)}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 {f.receipt?<><p>{t('تأكد تسجيل الإثبات.','The evidence is confirmed.')}</p><p>{pmDay(f.receipt.evidence?.date,language)}</p><p className="pm-standard__text">{f.receipt.evidence?.note}</p></>:<fieldset className="pm-standard__form" disabled={busy||frozen}><p className="pm-standard__note">{EVIDENCE_HINT_WORDS[isAr?0:1]}</p><DatePicker label={t('متى','When')} value={f.date} onChange={date=>{if(!busy&&!frozen)set(old=>({...old,date}));}} allowPast max={riyadhToday()}/><TextField label={t('ما الذي تم، ومن أين علمت','What happened, and how you know')} value={f.note} onChange={note=>set(old=>({...old,note}))} textarea required maxLength={2000} validate={raw=>raw.trim().length<3?t('اكتب ثلاثة أحرف على الأقل.','Write at least three characters.'):undefined}/><PmFileBox draftKey={'handoff-evidence:'+handoff.id} label={t('إثبات (اختياري)','Proof (optional)')} value={f.file} onChange={file=>set(old=>({...old,file}))} onPending={value=>{pending.current=value;setUploading(value);}} disabledReason={busy||frozen?t('انتظر تأكيد الإجراء.','Wait for the action to be confirmed.'):undefined}/></fieldset>}
 </StandardForm></TaskPage>;
}
