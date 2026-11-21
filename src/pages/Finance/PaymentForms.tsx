/** Private, actor-scoped entries. Existing payment RPCs deduplicate by request key / request ID. */
import {useState} from 'react';
import {Button} from '@/components/ui/standard/Button';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {DecimalMoneyField} from '@/components/ui/standard/DecimalMoneyField';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {Num} from '@/components/ui/standard/Num';
import {Overlay} from '@/components/ui/standard/Overlay';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {finRequestKey,type PayableBill,type PaymentRequest} from '@/lib/finance/api';
import {financeMay,useFinanceCommand} from './designForms';
import {useFinanceMemoryDraft} from './memoryDraft';
import {nameOf,useFinApi} from './parts';
import {confirmedFinanceRefusal} from './receiptDesign';
import {costLine,FileBox,riyadhDay,sar,useLang} from './standardFinance';

type Completion=(value:PaymentRequest,repeated:boolean)=>Promise<void>;
interface Draft<T>{fields:T;intent:T|null}
function usePaymentIntent<T>(key:string,initial:()=>T,permission:string,onDone:Completion,write:(intent:T)=>Promise<PaymentRequest>,matches:(value:PaymentRequest,intent:T)=>boolean){
 const [draft,setDraft,clearDraft]=useFinanceMemoryDraft<Draft<T>>(key,()=>({fields:initial(),intent:null}));
 const command=useFinanceCommand(()=>financeMay(permission));
 const finish=async(value:PaymentRequest)=>{const intent=draft.intent??draft.fields;const repeated=!matches(value,intent);clearDraft();await onDone(value,repeated);};
 const submit=()=>command.run(async()=>{
  const intent=draft.intent??structuredClone(draft.fields);
  setDraft({fields:intent,intent});
  try{const value=await write(intent);if(!value?.id||!value.ref||!value.bill?.id||!value.status)throw new Error('Unconfirmed payment response');return value;}
  catch(error){if(command.isCurrent()&&!draft.intent&&confirmedFinanceRefusal(error))setDraft({fields:intent,intent:null});throw error;}
 },finish);
 const set=<K extends keyof T>(key:K,value:T[K])=>{if(!draft.intent&&!command.busy)setDraft(current=>({...current,fields:{...current.fields,[key]:value}}));};
 return {draft,command,submit,set,finish,frozen:!!draft.intent};
}
function IntentFailure({command,frozen,retry}:{command:ReturnType<typeof useFinanceCommand>;frozen:boolean;retry:()=>Promise<unknown>}){
 const {t}=useLang();
 const message=frozen?t('لم تتأكد النتيجة. إعادة المحاولة تتحقق من الطلب نفسه أو تكمله، ولا تنشئ طلباً آخر.','The result is not confirmed. Retry checks or completes the same request; it does not create another request.'):command.error;
 if(command.error)return <RevealedFailureBanner message={message} attempt={command.attempt} onClose={command.closeError} onRetry={async()=>{if(!await retry())throw new UserFacingError('');}}/>;
 return frozen&&!command.busy?<div role="status"><p>{message}</p><Button tone="quiet" onClick={retry}>{t('إعادة المحاولة','Try again')}</Button></div>:null;
}
interface RequestFields{amount:string;note:string;key:string}
export function RequestPaymentForm({bill,onClose,onDone}:{bill:PayableBill;onClose:()=>void;onDone:Completion}){
 const api=useFinApi(),{lang,isAr,t}=useLang(),form=useStandardForm();
 const state=usePaymentIntent<RequestFields>(`payment-request:${bill.id}`,()=>({amount:bill.askable,note:'',key:finRequestKey('payment')}),'finance.payments.request',onDone,
  intent=>api.requestPayment(bill.id,intent.amount,intent.note||null,intent.key),
  (value,intent)=>Number(value.amount)===Number(intent.amount)&&(value.note??'').trim()===intent.note.trim());
 const {fields}=state.draft,{command,frozen}=state,cost=costLine(bill,lang);
 const submit=async()=>{if(command.busy||(!frozen&&!form.check()))return false;return state.submit();};
 const close=()=>{if(!command.busy)onClose();};
 return <Overlay open onClose={close} title={`${t('طلب السداد','Request payment')} · ${bill.ref}`} closeBlocked={command.busy}
  primary={{label:t('طلب السداد','Request payment'),busy:command.busy,onClick:async()=>{await submit();}}} secondary={{label:t('إغلاق','Close'),onClick:close,disabledReason:command.busy?t('انتظر اكتمال الإجراء.','Wait for the action to finish.'):undefined}}>
  <StandardForm form={form} className="fin-std__dialog" onSubmit={()=>{void submit();}}>
   <p className="fin-std__body">{nameOf(bill.supplier,isAr)} · {t('المتبقي','Outstanding')} <strong><Num>{sar(bill.outstanding,lang)}</Num></strong></p>
   <IntentFailure command={command} frozen={frozen} retry={submit}/>
   <fieldset disabled={command.busy||frozen} className="fin-std__fieldset" aria-label={t('بيانات طلب السداد','Payment request fields')}>
    <DecimalMoneyField label={t('المبلغ (ريال)','Amount (SAR)')} value={fields.amount} onChange={value=>state.set('amount',value)} required
     hint={<>{t('يمكن طلب','Can be asked for')}: <Num>{sar(bill.askable,lang)}</Num>{cost?.below&&<> · {t('تكلفة الصيانة المعتمدة','approved repair cost')}: <Num>{sar(bill.repair_cost_now,lang)}</Num></>}</>}/>
    <TextField label={t('ملاحظة','Note')} value={fields.note} onChange={value=>state.set('note',value)} maxLength={500}/>
   </fieldset>
  </StandardForm>
 </Overlay>;
}
interface RecordFields{paidOn:string;reference:string;file:string|null;fileName:string|null}
export function RecordPaymentForm({request,onClose,onDone}:{request:PaymentRequest;onClose:()=>void;onDone:Completion}){
 const api=useFinApi(),{lang,t}=useLang(),form=useStandardForm(),[filePending,setFilePending]=useState(false);
 const state=usePaymentIntent<RecordFields>(`payment-record:${request.id}`,()=>({paidOn:riyadhDay(),reference:'',file:null,fileName:null}),'finance.payments.record',onDone,
  async intent=>{const value=await api.recordPayment(request.id,intent.paidOn,intent.reference,intent.file);if(value.id!==request.id||value.status!=='paid'||!value.payment?.reference)throw new Error('Unconfirmed payment receipt');return value;},
  (value,intent)=>value.payment?.paid_on===intent.paidOn&&value.payment?.reference===intent.reference.trim()&&(value.payment?.evidence_file_id??null)===intent.file);
 const {command,frozen}=state,{fields}=state.draft;
 const submit=async()=>{if(command.busy||filePending||(!frozen&&(!form.check()||!fields.paidOn)))return false;return state.submit();};
 const close=()=>{if(!command.busy&&!filePending)onClose();};
 const readReceipt=()=>command.run(async()=>{const data=await api.payments({status:['paid']}),value=data.requests.find(value=>value.id===request.id&&value.status==='paid'&&!!value.payment);if(!value)throw new UserFacingError(t('لم تتأكد نتيجة السداد بعد. احتفظنا ببياناتك؛ أعد المحاولة.','The payment result is still unconfirmed. Your entries are kept; try again.'));return value;},state.finish);
 return <Overlay open onClose={close} title={`${t('تسجيل الإثبات','Record the evidence')} · ${request.ref}`} closeBlocked={command.busy||filePending}
  primary={{label:t('تسجيل السداد','Record the payment'),busy:command.busy,disabledReason:filePending?t('أكمل الملف المختار أو أزله أولاً.','Finish the selected file or remove it first.'):undefined,onClick:async()=>{await submit();}}}
  secondary={{label:t('إغلاق','Close'),onClick:close,disabledReason:command.busy||filePending?t('انتظر اكتمال الإجراء أو الملف.','Wait for the action or file to finish.'):undefined}}>
  <StandardForm form={form} className="fin-std__dialog" onSubmit={()=>{void submit();}}>
   <p className="fin-std__body"><Num>{sar(request.amount,lang)}</Num> · {request.bank?.account_name??'—'}</p>
   <IntentFailure command={command} frozen={frozen} retry={submit}/>
   {frozen&&<Button tone="quiet" busy={command.busy} onClick={readReceipt}>{t('تحقق من السداد المسجل','Check the recorded payment')}</Button>}
   <fieldset disabled={command.busy||frozen} className="fin-std__fieldset" aria-label={t('بيانات إثبات السداد','Payment evidence fields')}>
    <DatePicker label={t('تاريخ السداد','Paid on')} value={fields.paidOn} onChange={value=>state.set('paidOn',value)} allowPast max={riyadhDay()}/>
    <TextField label={t('مرجع البنك أو النظام المحاسبي','Bank or accounting reference')} value={fields.reference} onChange={value=>state.set('reference',value)} maxLength={80} required validate={value=>value.trim().length>=3?undefined:t('اكتب المرجع كما في البنك أو النظام المحاسبي (3 أحرف على الأقل).','Write the reference as the bank or accounting system shows it (at least 3 characters).')}/>
    <FileBox label={t('إشعار البنك (اختياري)','Bank advice (optional)')} fileId={fields.file} fileName={fields.fileName} onChange={(value,name)=>{state.set('file',value);state.set('fileName',name??null);}} onBusy={setFilePending} disabledReason={command.busy||frozen?t('انتظر تأكيد نتيجة التسجيل.','Wait for the recording result to be confirmed.'):undefined}/>
   </fieldset>
  </StandardForm>
 </Overlay>;
}
