import {PmMoneyField} from './PmMoneyField';
/** Receipt evidence retains its original request id and upload. A matching public read is not a request-id ACK. */
import {useContext,useRef,useState} from 'react';
import {PmApiContext,requestKey,type Row} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {METHODS,word} from '@/lib/propertyManagement/labels';
import {Overlay} from '@/components/ui/standard/Overlay';
import {Button} from '@/components/ui/standard/Button';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmMemoryDraft} from './designScope';
import {riyadhToday,useAct} from './parts';
import {usePmText} from './standardPm';
import {PmFileBox,type PmUpload} from './PmFileBox';
import {leaseMoneyValid,leaseMoneyWords} from './leaseDesign';
import {matchingPublicReceipt,rentLease,rentReadLost,rentSource} from './rentDesign';
import {RentBalanceFacts,RentReceiptFacts} from './RentFacts';
import {PmReceiptFailure,pmRetry,usePmReceipt} from './receiptDesign';
import {PaymentPreviewCard} from './money/PaymentPreviewCard';
export type RentReceiptResult={kind:'new'|'duplicate';id:string}|{kind:'matching-read';row:Row};
interface Draft{request:string;amount:string;received_on:string;method:string;reference:string;external_key:string;file:PmUpload|null;source:string;receipt:RentReceiptResult|null}
export function RentReceiptTask({lease,draftId='current',data,current,retire,onClose,onSaved}:{lease:string;draftId?:string;data:Row;current:(data:Row)=>void;retire:()=>void;onClose:()=>void;onSaved:(result:RentReceiptResult)=>void}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),[f,set,clear]=usePmMemoryDraft<Draft>('rent-receipt:'+lease+':'+draftId,()=>({request:requestKey(),amount:'',received_on:riyadhToday(),method:'bank_transfer',reference:'',external_key:'',file:null,source:rentSource(data,lease),receipt:null})),[review,setReview]=useState<Row|null>(null),[message,setMessage]=useState(''),[uploading,setUploading]=useState(false),pending=useRef(false),once=useRef(false),finished=useRef(false),pre=useAct();
 const lost=(reason:unknown)=>{if(rentReadLost(reason))retire();};
 const command=usePmReceipt<RentReceiptResult>('rent-receipt:'+lease+':'+draftId,()=>true,result=>set(old=>({...old,receipt:result})),lost,value=>current(value as Row)),busy=pre.busy||command.busy,frozen=busy||command.uncertain||!!f.receipt,selected=rentLease(data,lease);
 // Construct only the original payload. The private request is never regenerated for a retry or sent as a different bank key.
 const body=():Row=>({lease_id:lease,amount:f.amount,received_on:f.received_on,method:f.method,reference:f.reference,external_key:f.external_key||null,request_id:f.request,note:'',evidence:f.file?[f.file.id]:[]});
 const change=(patch:Partial<Draft>)=>{if(!frozen)set(old=>({...old,...patch}));};
 const submit=async()=>{
  if(once.current||pending.current||f.receipt||!command.isCurrent()||!command.uncertain&&!form.check())return false;once.current=true;setMessage('');
  try{
   if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
   if(!f.received_on||f.received_on>riyadhToday())return false;
   let fresh:Row|null=null;if(!await pre.act(async()=>{try{return await api.rent({lease});}catch(reason){if(command.isCurrent())lost(reason);throw reason;}},value=>{fresh=value as Row;current(value as Row);} ))return false;
   if(!fresh||!command.isCurrent())return false;const latest=fresh as Row;
   if(!rentLease(latest,lease)){retire();return false;}
   if(!(latest.can as Row)?.record){setMessage(t('لم تعد صلاحية تسجيل المقبوض متاحة.','Receipt recording permission is no longer available.'));return false;}
   if(rentSource(latest,lease)!==f.source){setReview(latest);setMessage(t('تغيّرت قراءة العقد؛ راجعها قبل تسجيل المقبوض.','The lease read changed; review it before recording the receipt.'));return false;}
   const actor=useAppStore.getState().currentUserId;if(!actor)return false;const payload=body(),baseline=new Set(((latest.receipts??[]) as Row[]).map(row=>row.id));
   return await command.run(async()=>{const receipt=await api.rentAction('receipt_record',payload);if(!receipt.id)throw new Error('Unconfirmed receipt record reply');return {kind:receipt.duplicate?'duplicate':'new',id:String(receipt.id)};},async report=>{
    const read=await api.rent({lease});report?.(read);
    if(!rentLease(read,lease))throw new UserFacingError(t('العقد غير موجود في القراءة الحالية. لم نكرر تسجيل المقبوض.','The lease is not in the current read. The receipt has not been recorded again.'));
    const candidates=((read.receipts??[]) as Row[]).filter(row=>!baseline.has(row.id)&&matchingPublicReceipt(row,payload,actor));
    if(candidates.length===1)return {kind:'matching-read',row:candidates[0]!};
    throw new UserFacingError(t('لم تتأكد نتيجة التسجيل. إعادة المحاولة تقرأ المقبوضات دون تكرار التسجيل أو رفع الملف.','The recording result is not confirmed. Retry reads receipts without recording or uploading again.'));
   });
  }finally{once.current=false;}
 };
 const finish=(result=f.receipt)=>{if(!result||finished.current||!command.isCurrent())return;finished.current=true;clear();onSaved(result);};
 const adopt=async()=>{if(once.current||f.receipt?.kind!=='matching-read'||!command.isCurrent())return;once.current=true;try{const id=f.receipt.row.id,payload=body(),actor=useAppStore.getState().currentUserId;if(!actor)return;await pre.act(async()=>{try{return await api.rent({lease});}catch(reason){if(command.isCurrent())lost(reason);throw reason;}},value=>{const read=value as Row;current(read);const row=((read.receipts??[]) as Row[]).find(row=>row.id===id);if(!row||!matchingPublicReceipt(row,payload,actor)){setMessage(t('لم تعد القراءة تؤكد هذه التفاصيل؛ راجع المقبوضات الحالية.','The read no longer confirms these details; review the current receipts.'));return;}finish({kind:'matching-read',row});});}finally{once.current=false;}};
 const candidateId=f.receipt?.kind==='matching-read'?f.receipt.row.id:null,candidate=candidateId?((data.receipts??[]) as Row[]).find(row=>row.id===candidateId):null;
 return <Overlay open title={t('تسجيل مقبوض','Record a receipt')} closeBlocked={busy} onClose={()=>{if(!busy){if(f.receipt&&f.receipt.kind!=='matching-read')finish();else onClose();}}} primary={{label:f.receipt?.kind==='duplicate'?t('تم','Done'):f.receipt?.kind==='matching-read'?t('استخدام المقبوض الذي راجعته','Use the receipt I reviewed'):command.uncertain?t('التحقق من التسجيل السابق','Check the earlier recording'):t('تسجيل المقبوض','Record the receipt'),busy,result:f.receipt?.kind==='new'?'saved':undefined,onResultEnd:()=>finish(),disabledReason:uploading?t('انتظر رفع ملف الإثبات.','Wait for the evidence upload.'):!command.uncertain&&!f.receipt&&!(data.can as Row)?.record?t('تحتاج صلاحية تسجيل المقبوضات.','Receipt recording permission is required.'):undefined,onClick:async()=>{if(f.receipt?.kind==='duplicate')finish();else if(f.receipt?.kind==='matching-read')await adopt();else await submit();}}}>
 <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>{pre.error&&<RevealedFailureBanner message={pre.error} attempt={pre.attempt} onClose={pre.clear} onRetry={f.receipt?.kind==='matching-read'?adopt:()=>pmRetry(submit)}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 {selected&&<RentBalanceFacts row={selected}/>} {review&&<><RentBalanceFacts row={rentLease(review,lease)??{}}/><Button tone="secondary" disabled={frozen} onClick={()=>{set(old=>({...old,source:rentSource(review,lease)}));setReview(null);setMessage('');}}>{t('متابعة إدخالي على القراءة الحالية','Continue my entries on the current read')}</Button></>}
 {f.receipt?.kind==='duplicate'?<p role="status">{t('المقبوض موجود مسبقاً. لم يُضف هذا الطلب مقبوضاً أو يربط ملف إثبات جديداً.','This receipt is already on file. This attempt did not add a receipt or link a new evidence file.')}</p>:f.receipt?.kind==='matching-read'?<><p role="status">{t('توجد قراءة مقبوض مطابقة لهذه التفاصيل. لم يتأكد الرد السابق؛ راجع السجل قبل استخدامه. لا تتضمن هذه القراءة رقم عملية البنك.','The current read contains a receipt matching these details. The earlier reply is unconfirmed; review the record before using it. This read does not include the bank transaction ID.')}</p>{candidate?<RentReceiptFacts row={candidate}/>:<p>{t('المقبوض المطابق غير موجود في القراءة الحالية.','The matching receipt is not in the current read.')}</p>}</>:<fieldset className="pm-standard__form" disabled={frozen}>
 <PmMoneyField label={t('المبلغ','Amount')} value={f.amount} onChange={amount=>change({amount})} required inputMode="decimal" hint={leaseMoneyWords(f.amount,language)} validate={value=>leaseMoneyValid(value,true)?undefined:t('اكتب مبلغاً موجباً بالريال بدقة هللة.','Write a positive SAR amount with halala precision.')}/><PaymentPreviewCard data={data} amount={leaseMoneyValid(f.amount,true)?f.amount:''}/><DatePicker label={t('تاريخ الاستلام','Received on')} value={f.received_on} onChange={received_on=>change({received_on})} allowPast max={riyadhToday()}/><SearchPicker noRecent label={t('الطريقة','Method')} value={f.method} valueLabel={word(METHODS,f.method,isAr)} options={Object.keys(METHODS).map(value=>({value,label:word(METHODS,value,isAr)}))} onChange={method=>change({method})}/><TextField label={t('المرجع','Reference')} value={f.reference} onChange={reference=>change({reference})} maxLength={120}/><TextField label={t('رقم العملية لدى البنك','The bank’s transaction ID')} value={f.external_key} onChange={external_key=>change({external_key})} maxLength={120}/><PmFileBox draftKey={'rent-receipt:'+f.request} label={t('صورة الإيصال','Receipt image')} accept="image/*,application/pdf" value={f.file} onChange={file=>change({file})} onPending={value=>{pending.current=value;setUploading(value);}} disabledReason={frozen||!(data.can as Row)?.record?t('انتظر تأكيد الإجراء وصلاحية التسجيل.','Wait for the action and recording permission to be confirmed.'):undefined}/></fieldset>}
 </StandardForm></Overlay>;
}
