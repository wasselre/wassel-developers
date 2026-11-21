/** The original upload and after-photo association remain distinct; an unknown association is never replayed. */
import {useContext,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {Overlay} from '@/components/ui/standard/Overlay';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {useAct} from './parts';
import {PmCard,usePmText} from './standardPm';
import {PmFileBox,type PmUpload} from './PmFileBox';
import {PmRepairFacts} from './PmRepairFacts';
import {pmRepairAvailable,pmRepairContext} from './pmRepairDesign';
import {PmReceiptFailure,pmRetry,usePmReceipt} from './receiptDesign';
interface Draft{source:string;file:PmUpload|null;receipt:boolean}
export function PmRepairPhotoTask({draftId,row,current,onClose,onSaved,retire}:{draftId:string;row:Row;current:(row:Row)=>void;onClose:()=>void;onSaved:()=>void;retire:()=>void}){
 const {t}=usePmText(),api=useContext(PmApiContext),id=String(row.id),key='pm-repair-after-photo:'+id+':'+draftId,[f,set,clear]=usePmMemoryDraft<Draft>(key,()=>({source:pmRepairContext(row,null),file:null,receipt:false})),[uploading,setUploading]=useState(false),[review,setReview]=useState<Row|null>(null),[message,setMessage]=useState(''),pre=useAct(),once=useRef(false),finished=useRef(false),lost=(reason:unknown)=>{if(pmRecordReadLost(reason))retire();},command=usePmReceipt<Row>(key,()=>true,()=>set(old=>({...old,receipt:true})),lost,value=>current(value as Row)),busy=pre.busy||command.busy,frozen=busy||command.uncertain||f.receipt,allowed=pmRepairAvailable('photo_link',row,null);
 const submit=async()=>{if(once.current||f.receipt||!command.isCurrent())return false;once.current=true;setMessage('');try{
  if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
  if(uploading||!f.file)return false;let fresh:Row|null=null;if(!await pre.act(async()=>{try{return await api.request(id);}catch(reason){if(command.isCurrent())lost(reason);throw reason;}},value=>{fresh=value as Row;current(value as Row);} ))return false;if(!fresh||!command.isCurrent())return false;const latest=fresh as Row;
  if(!pmRepairAvailable('photo_link',latest,null)){setMessage(t('لم تعد إضافة صورة بعد العمل متاحة لهذا الطلب.','An after photo can no longer be added to this repair.'));return false;}
  if(pmRepairContext(latest,null)!==f.source){setReview(latest);setMessage(t('تغيّر الطلب؛ راجع قراءته الحالية قبل ربط الصورة.','The repair changed; review its current read before linking the photo.'));return false;}
  const file=f.file.id;return await command.run(()=>api.maintenanceAction('photo_link',{id,item_key:'after',file_id:file}),async report=>{const value=await api.request(id);report?.(value);if(((value.photos??[]) as Row[]).some(photo=>photo.item_key==='after'&&photo.file_id===file))return {ok:true};throw new UserFacingError(t('لم يتأكد ربط الصورة. لم نكرر الرفع أو الربط.','The photo link is unconfirmed. Uploading and linking have not been repeated.'));});
 }finally{once.current=false;}};
 const finish=()=>{if(!f.receipt||finished.current||!command.isCurrent())return;finished.current=true;clear();onSaved();};
 return <Overlay open title={t('صورة بعد العمل','After photo')} closeBlocked={busy} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} primary={{label:command.uncertain?t('التحقق من الصورة السابقة','Check the earlier photo'):t('ربط الصورة بالطلب','Link the photo to the repair'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,disabledReason:!command.uncertain&&!f.receipt?!allowed?t('لم تعد إضافة الصورة متاحة.','Adding the photo is no longer available.'):uploading?t('انتظر رفع الصورة.','Wait for the photo upload.'):!f.file?t('اختر صورة أولاً.','Choose a photo first.'):undefined:undefined,onClick:async()=>{await submit();}}}>
 <div className="pm-standard__form"><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>{pre.error&&<RevealedFailureBanner message={pre.error} attempt={pre.attempt} onClose={pre.clear} onRetry={()=>pmRetry(submit)}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}<PmRepairFacts row={row}/>{review&&<PmCard title={t('القراءة الحالية','Current read')}><PmRepairFacts row={review}/><Button tone="secondary" disabled={frozen} onClick={()=>{set(old=>({...old,source:pmRepairContext(review,null)}));setReview(null);setMessage('');}}>{t('راجعت القراءة الحالية','I reviewed the current read')}</Button></PmCard>}<PmFileBox draftKey={key} label={t('اختيار صورة بعد العمل','Choose an after photo')} accept="image/*" value={f.file} onChange={file=>{if(!frozen)set(old=>({...old,file}));}} onPending={setUploading} disabledReason={frozen?t('انتظر انتهاء الإجراء الحالي.','Wait for the current action to finish.'):!allowed?t('لم تعد إضافة الصورة متاحة.','Adding the photo is no longer available.'):undefined} hint={t('صورة واحدة؛ رفعها لا يعني ربطها بالطلب حتى تحفظ الربط.','One photo; uploading it does not link it to the repair until the link is saved.')}/></div></Overlay>;
}
