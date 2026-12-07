/** Short inspection decisions. Missing replies are checked against the original pure reader. */
import {useContext,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {Overlay} from '@/components/ui/standard/Overlay';
import {Button} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {useAct} from './parts';
import {PmCard,usePmText} from './standardPm';
import {PmFileBox,type PmUpload} from './PmFileBox';
import {PmReceiptFailure,pmRetry,usePmReceipt} from './receiptDesign';
import {inspectionSource,type InspectionItem} from './inspectionDesign';
import {InspectionReadFacts} from './InspectionPanel';
interface Props{row:Row;current:(row:Row)=>void;retire:()=>void;onClose:()=>void;onSaved:()=>void}
function useInspectionPreflight(row:Row,current:Props['current'],retire:Props['retire']){
 const api=useContext(PmApiContext),check=useAct(),{t}=usePmText();
 const lost=(reason:unknown)=>{if(pmRecordReadLost(reason))retire();};
 const read=async()=>{try{const value=await api.inspection(String(row.id));if(check.isCurrent())current(value);return value;}catch(reason){if(check.isCurrent())lost(reason);throw reason;}};
 const editable=async()=>{const value=await read();if(value.status!=='open'||!value.can_edit)throw new UserFacingError(t('لم يعد الفحص مفتوحاً للتعديل.','The inspection is no longer open for editing.'));return value;};
 return {api,check,lost,read,editable};
}
export function InspectionCompletion({row,current,retire,onClose,onSaved}:Props){
 const {t}=usePmText(),id=String(row.id),[f,set,clear]=usePmMemoryDraft<{source:string;outcome:string;receipt:boolean}>('inspection-complete:'+id,()=>({source:inspectionSource(row),outcome:'',receipt:false})),[review,setReview]=useState<Row|null>(null),[message,setMessage]=useState(''),once=useRef(false),finished=useRef(false),pre=useInspectionPreflight(row,current,retire);
 const command=usePmReceipt<Row>('inspection-complete:'+id,()=>true,()=>set(old=>({...old,receipt:true})),pre.lost,value=>current(value as Row)),busy=command.busy||pre.check.busy,frozen=busy||command.uncertain||f.receipt;
 const submit=async()=>{if(once.current||f.receipt||!command.isCurrent())return false;once.current=true;setMessage('');try{
  if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
  let fresh:Row|null=null;if(!await pre.check.act(pre.editable,value=>{fresh=value as Row;}))return false;if(!fresh||!command.isCurrent())return false;
  const latest=fresh as Row;if(inspectionSource(latest)!==f.source){setReview(latest);setMessage(t('تغيّر الفحص. راجع القراءة الحالية قبل الإكمال.','The inspection changed. Review the current read before completing it.'));return false;}
  if((latest.missing as string[]??[]).length){setMessage(t('أكمل المتطلبات المحفوظة أولاً.','Complete the saved requirements first.'));return false;}
  if(latest.kind==='move_out'&&!f.outcome){setMessage(t('اختر ما تحتاجه الوحدة بعد الفحص.','Choose what the unit needs after the inspection.'));return false;}
  const actor=useAppStore.getState().currentUserId,outcome=f.outcome||null;
  return await command.run(async()=>{await pre.api.inspectionAction('complete',{id,outcome:outcome||undefined});return {ok:true};},async report=>{const value=await pre.api.inspection(id);report?.(value);if(value.status!=='completed'||value.completed_by!==actor||(value.outcome??null)!==outcome)throw new UserFacingError(t('لم تؤكد القراءة إكمالك للفحص؛ لم نكرر الإكمال.','The read has not confirmed your completion; it has not been repeated.'));return value;});
 }finally{once.current=false;}};
 const finish=()=>{if(!f.receipt||finished.current||!command.isCurrent())return;finished.current=true;clear();onSaved();};
 return <Overlay open title={t('إكمال الفحص','Complete the inspection')} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy} primary={{label:command.uncertain?t('التحقق من الإكمال السابق','Check the earlier completion'):t('إكمال الفحص','Complete the inspection'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,disabledReason:!command.uncertain&&!f.receipt&&(row.status!=='open'||!row.can_edit)?t('الفحص غير متاح للتعديل.','The inspection is unavailable for editing.'):undefined,onClick:async()=>{await submit();}}}>
 <div className="pm-standard__form lr-form"><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>{pre.check.error&&<RevealedFailureBanner message={pre.check.error} attempt={pre.check.attempt} onClose={pre.check.clear} onRetry={()=>pmRetry(submit)}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 <p className="pm-standard__note">{t('يُغلق الفحص للتعديل. تبقى قائمة الفحص على نسختها الأصلية.','Closes the inspection to edits. Its original checklist version is retained.')}</p>
 <InspectionReadFacts row={row}/>{row.kind==='move_out'&&<><p className="pm-standard__note">{t('يتطلب تسجيل الخروج واستلام المفاتيح أولاً. قد تتحول النتيجة «جاهزة» إلى «تنظيف» إذا منعت العوائق الجاهزية.','Requires move-out and returned keys first. A Ready outcome may become Cleaning if readiness is blocked.')}</p><ChoiceButtons label={t('ما تحتاجه الوحدة بعده','What the unit needs next')} value={f.outcome} onChange={outcome=>{if(!frozen)set(old=>({...old,outcome}));}} options={[{value:'ready',label:t('جاهزة','Ready'),disabled:frozen},{value:'cleaning',label:t('تنظيف','Cleaning'),disabled:frozen},{value:'repair',label:t('صيانة','Repair'),disabled:frozen}]}/></>}
 {review&&<PmCard title={t('القراءة الحالية','Current read')}><InspectionReadFacts row={review}/><Button tone="secondary" disabled={frozen} onClick={()=>{set(old=>({...old,source:inspectionSource(review)}));setReview(null);setMessage('');}}>{t('راجعت القراءة الحالية','I reviewed the current read')}</Button></PmCard>}</div></Overlay>;
}
export function InspectionPhoto({row,item,current,retire,onClose,onSaved}:Props&{item:InspectionItem}){
 const {t,isAr}=usePmText(),id=String(row.id),key=id+':'+item.key,[f,set,clear]=usePmMemoryDraft<{file:PmUpload|null;receipt:boolean}>('inspection-photo:'+key,()=>({file:null,receipt:false})),[uploading,setUploading]=useState(false),pending=useRef(false),once=useRef(false),finished=useRef(false),pre=useInspectionPreflight(row,current,retire),command=usePmReceipt<Row>('inspection-photo:'+key,()=>true,()=>set(old=>({...old,receipt:true})),pre.lost,value=>current(value as Row)),busy=command.busy||pre.check.busy,frozen=busy||command.uncertain||f.receipt;
 const submit=async()=>{if(once.current||pending.current||f.receipt||!command.isCurrent())return false;once.current=true;try{
  if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
  if(!f.file)return false;if(!await pre.check.act(pre.editable))return false;if(!command.isCurrent())return false;
  const file=f.file.id;return await command.run(async()=>{await pre.api.inspectionAction('photo_link',{id,item_key:item.key,file_id:file});return {ok:true};},async report=>{const value=await pre.api.inspection(id);report?.(value);if(!((value.photos??[]) as Row[]).some(photo=>photo.item_key===item.key&&photo.file_id===file))throw new UserFacingError(t('لم تؤكد القراءة ربط الصورة؛ لم نكرر الرفع أو الربط.','The read has not confirmed the photo link; it has not been uploaded or linked again.'));return value;});
 }finally{once.current=false;}};
 const finish=()=>{if(!f.receipt||finished.current||!command.isCurrent())return;finished.current=true;clear();onSaved();};
 return <Overlay open title={t('صورة للفحص','Inspection photo')} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy} primary={{label:command.uncertain?t('التحقق من الصورة السابقة','Check the earlier photo'):t('ربط الصورة','Link photo'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,disabledReason:uploading?t('انتظر رفع الصورة.','Wait for the photo upload.'):!f.file?t('اختر صورة أولاً.','Choose a photo first.'):undefined,onClick:async()=>{await submit();}}}>
 <div className="pm-standard__form"><p>{isAr?item.label_ar:item.label_en} · {String(row.unit??'')}</p><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>{pre.check.error&&<RevealedFailureBanner message={pre.check.error} attempt={pre.check.attempt} onClose={pre.check.clear} onRetry={()=>pmRetry(submit)}/>}<PmFileBox draftKey={'inspection-photo:'+key} label={t('صورة','Photo')} accept="image/*" hint={t('صورة واحدة لهذا البند.','One photo for this item.')} value={f.file} onChange={file=>set(old=>({...old,file}))} onPending={value=>{pending.current=value;setUploading(value);}} disabledReason={frozen?t('انتظر تأكيد الربط.','Wait for the link to be confirmed.'):row.status!=='open'||!row.can_edit?t('الفحص غير متاح للتعديل.','The inspection is unavailable for editing.'):undefined}/></div></Overlay>;
}
