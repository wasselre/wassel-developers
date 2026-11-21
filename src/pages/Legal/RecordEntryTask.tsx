/** Private note append and working-file attachment use read-only recovery. */
import {useContext,useRef,useState} from 'react';
import {LegalApiContext,type Note,type LegalFile} from '@/lib/legal/api';
import {personName} from '@/lib/legal/labels';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {TextField,useStandardForm} from '@/components/ui/standard/Field';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {useAppStore} from '@/stores/appStore';
import {legalFailure,useLegalMemoryDraft} from './designScope';
import {momentText,useLegalText} from './legalStandard';
import {LegalFileButton} from './FilePreview';
import {LegalFileBox,type LegalUpload} from './FileBox';
import {LegalTask} from './LegalTask';
import {useLegalReceipt,LegalReceiptFailure} from './receiptDesign';
import {useAct} from './parts';
export interface EntrySnapshot{notes:Note[]|null;files:LegalFile[];can:{note:boolean;attach:boolean}}
export type EntryReceipt={kind:'note';value:Note}|{kind:'file';value:LegalFile};
type Entity='request'|'agreement'|'matter';
interface Fields{text:string;file:LegalUpload|null;receipt:EntryReceipt|null}
export function RecordEntryTask({entity,id,kind,title,allowed,readCurrent,onDone,onClose,onUnavailable}:{entity:Entity;id:string;kind:'note'|'file';title:string;allowed:()=>boolean;readCurrent:()=>Promise<EntrySnapshot>;onDone:(receipt:EntryReceipt)=>void;onClose:()=>void;onUnavailable?:()=>void}){
 const {t,isAr,language}=useLegalText(),api=useContext(LegalApiContext),key=entity+':'+id+':'+kind,form=useStandardForm(),preflight=useAct(),once=useRef(false),[pending,setPending]=useState(false),pendingRef=useRef(false),[fields,setFields,clear]=useLegalMemoryDraft<Fields>('record-entry:'+key,()=>({text:'',file:null,receipt:null})),completed=useRef(false);
 const mayReadReceipt:()=>boolean=()=>(allowed()||command.uncertain)&&!fields.receipt;
 const command=useLegalReceipt<EntryReceipt>('record-entry:'+key,mayReadReceipt,value=>setFields(old=>({...old,receipt:value}))),busy=preflight.busy||command.busy,frozen=command.uncertain||!!fields.receipt;
 const preRead=async()=>{try{return await readCurrent();}catch(reason){if(command.isCurrent()&&/42501|forbidden|permission|denied|\b40[134]\b|\bnot_found\b/i.test(String(reason)))onUnavailable?.();throw new UserFacingError(legalFailure(reason,isAr,true));}};
 const submit=async()=>{
  if(once.current||pendingRef.current||fields.receipt||!allowed()&&!command.uncertain||!command.isCurrent()||!command.uncertain&&!form.check()||kind==='file'&&!fields.file)return false;
  once.current=true;setPreflightError('');let refusedWrite:unknown=null;
  async function checkedWrite<T>(write:()=>Promise<T>){try{return await write();}catch(reason){if(/42501|forbidden|permission|denied|\b40[134]\b|\bnot_found\b/i.test(String(reason)))refusedWrite=reason;throw reason;}}
  try{
   if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
   // Take a fresh baseline before beginning the non-idempotent note write. Leaving during this read never starts a write.
   let current:EntrySnapshot|null=null;if(!await preflight.act(preRead,value=>{current=value as EntrySnapshot;}))return false;
   const snapshot=current as EntrySnapshot|null;if(!snapshot||!command.isCurrent()||!allowed())return false;
   if(!(kind==='note'?snapshot.can.note:snapshot.can.attach)){preflight.clear();throw new UserFacingError(t('لم يعد هذا الإجراء متاحاً على السجل. إدخالك ما زال هنا.','This action is no longer available on the record. Your entries are still here.'));}
   const actor=useAppStore.getState().currentUserId;
   if(kind==='note'){
    if(!snapshot.notes)throw new UserFacingError(t('تعذرت قراءة الملاحظات الحالية.','The current notes could not be read.'));
    const before=new Set(snapshot.notes.map(note=>note.id)),body=fields.text.trim();
    return await command.run(async()=>{const note=await checkedWrite(()=>api.addNote(entity,id,body));if(!note?.id||typeof note.body!=='string')throw new Error('Unconfirmed note receipt');return {kind:'note',value:note};},async()=>{const fresh=await preRead(),note=fresh.notes?.find(note=>!before.has(note.id)&&note.by?.id===actor&&note.body===body);if(!note)throw new UserFacingError(t('لم تتأكد الملاحظة الجديدة في هذه القراءة. لم نكرر إضافتها؛ إدخالك ما زال هنا.','This read has not confirmed the new note. It has not been added again; your entries are still here.'));return {kind:'note',value:note};});
   }
   const file=fields.file!,existing=snapshot.files.find(value=>value.file_id===file.id);
   return await command.run(async()=>{const value=existing??await checkedWrite(()=>api.attach(entity,id,file.id,file.sha256,null));if(!value?.id||value.file_id!==file.id)throw new Error('Unconfirmed attachment receipt');return {kind:'file',value};},async()=>{const fresh=await preRead(),value=fresh.files.find(value=>value.file_id===file.id);if(!value)throw new UserFacingError(t('لم يتأكد إرفاق الملف في هذه القراءة. لم نرفعه أو نرفقه مرة أخرى.','This read has not confirmed the attachment. It has not been uploaded or attached again.'));return {kind:'file',value};});
  }catch(reason){if(command.isCurrent())setPreflightError(legalFailure(reason,isAr,true));return false;}
  finally{once.current=false;if(refusedWrite&&command.isCurrent())onUnavailable?.();}
 };
 const [preflightError,setPreflightError]=useState('');
 const finish=()=>{if(!fields.receipt||completed.current||!command.isCurrent())return;completed.current=true;const receipt=fields.receipt;clear();onDone(receipt);};
 const failure=preflightError||preflight.error,receipt=fields.receipt;
 return <LegalTask page title={title} form={form} busy={busy} pending={pending} saved={!!receipt} onSavedEnd={finish} action={kind==='note'?t('حفظ الملاحظة','Save the note'):t('إرفاق الملف','Attach the file')} onClose={()=>{if(!once.current)onClose();}} onSubmit={submit} disabledReason={!allowed()&&!command.uncertain&&!receipt?t('لم يعد هذا الإجراء متاحاً.','This action is no longer available.'):kind==='file'&&!fields.file?t('اختر الملف وارفعه أولاً.','Choose and upload the file first.'):undefined}>
 <LegalReceiptFailure command={command} retry={async()=>{if(!await submit())throw new UserFacingError('');}}/>{failure&&<RevealedFailureBanner message={failure} attempt={preflight.attempt+1} onClose={()=>{preflight.clear();setPreflightError('');}} onRetry={async()=>{setPreflightError('');if(!await submit())throw new UserFacingError('');}}/>}
 {receipt?receipt.kind==='note'?<><p className="legal-text">{receipt.value.body}</p><p>{personName(receipt.value.by,isAr)} · {momentText(receipt.value.at,language)}</p></>:<><LegalFileButton fileId={receipt.value.file_id} name={receipt.value.name??undefined}>{receipt.value.name??t('الملف','File')}</LegalFileButton><p>{personName(receipt.value.added_by,isAr)} · {momentText(receipt.value.added_at,language)}</p>{receipt.value.sha256&&<p className="legal-meta"><bdi>{receipt.value.sha256}</bdi></p>}</>:<fieldset disabled={busy||frozen} className="legal-form">{kind==='note'?<TextField label={t('الملاحظة الخاصة','Private note')} textarea rows={6} value={fields.text} onChange={value=>setFields(old=>({...old,text:value}))} required maxLength={4000}/>:<LegalFileBox draftKey={'working-file:'+key} label={t('الملف','File')} value={fields.file} onChange={file=>setFields(old=>({...old,file}))} onPending={value=>{pendingRef.current=value;setPending(value);}} disabledReason={busy||frozen?t('انتظر تأكيد الإجراء.','Wait for the action to be confirmed.'):undefined}/>}</fieldset>}
 </LegalTask>;
}
