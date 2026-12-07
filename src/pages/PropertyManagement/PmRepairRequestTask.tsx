/**
 * «طلب صيانة» in one task (owner standard 6 Dec 2026): the unit and problem, a before photo, who does it (staff and
 * contractor), who pays, the quote, and the office's approval within its limit,
 * saved together by app_pm_repair_report in one transaction. Above the office's limit the quote waits for the owner,
 * as on the repair page. Its request key and unsaved fields survive close within the same authority; a retry with the
 * same key returns the repair already made and repeats nothing.
 */
import {useContext,useRef,useState} from 'react';
import {PmApiContext,requestKey,type PmApi,type Row,type Unit} from '@/lib/propertyManagement/api';
import {pmConfirmUnit,usePmUnitChoices} from './pmUnitChoices';
import {CATEGORY,COST_BEARER,URGENCY,word} from '@/lib/propertyManagement/labels';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {Button} from '@/components/ui/standard/Button';
import {FormRow,StandardForm,TextField,Tick,useStandardForm} from '@/components/ui/standard/Field';
import {sar} from '@/lib/commerce/format';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {useAct,usePmLoad} from './parts';
import {PmCard,usePmText} from './standardPm';
import {usePmUnitQuickAdd} from './pmQuickAdd';
import {PmFileBox,type PmUpload} from './PmFileBox';
import {PmMoneyField} from './PmMoneyField';
import {pmValidNumber} from './agreementDesign';
import {leaseMoneyWords} from './leaseDesign';
import {PmReceiptFailure,pmRetry,usePmReceipt} from './receiptDesign';
import {repairsApi} from './repairs/repairsApi';

type Staff=Awaited<ReturnType<PmApi['assignees']>>;
interface Draft{
 unit:string;unitLabel:string;title:string;description:string;category:string;urgency:string;blocks:boolean;requestKey:string;source:string;
 photo:PmUpload|null;assigned:string;contractor:string;contractorLabel:string;bearer:string;amount:string;scope:string;approve:boolean;receipt:Row|null;
}
// The chosen unit is confirmed by its id before saving (RV6-1): a list read holds at most 200 units.
interface Context{data:Row;unit:Unit|null}
const unitFacts=(unit:Unit|null|undefined)=>unit?[unit.id,unit.label,unit.unit_number,unit.building?.id??null]:null;

export function PmRepairRequestTask({draftId,data,onCurrent,onClose,onSaved,retire}:{draftId:string;data:Row;onCurrent:(value:Row)=>void;onClose:()=>void;onSaved:(id:string)=>void;retire:()=>void}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),key='pm-repair-intake:'+draftId;
 const [f,set,clear]=usePmMemoryDraft<Draft>(key,()=>({unit:'',unitLabel:'',title:'',description:'',category:'other',urgency:'normal',blocks:false,requestKey:requestKey(),source:'',photo:null,assigned:'',contractor:'',contractorLabel:'',bearer:'',amount:'',scope:'',approve:false,receipt:null}));
 const can=!!(data.can as Row)?.manage,mayApprove=can&&!!(data.can as Row)?.approve;
 const units=usePmUnitChoices(),staff=usePmLoad(client=>can?client.assignees():Promise.resolve([] as Staff),[can]);
 const [choiceLost,setChoiceLost]=useState(false),[review,setReview]=useState<Context|null>(null),[message,setMessage]=useState(''),[uploading,setUploading]=useState(false);
 // Rule A: a unit missing from the list is added to Properties from the field; the list is read again first, so the
 // check on save finds it.
 const unitQuickAdd=usePmUnitQuickAdd({buildings:units.buildings,onCreated:()=>units.reload()});
 const pre=useAct(),once=useRef(false),finished=useRef(false);
 const lost=(reason:unknown)=>{if(pmRecordReadLost(reason))retire();};
 const command=usePmReceipt<Row>(key,()=>true,receipt=>set(old=>({...old,receipt})),lost,value=>onCurrent(value as Row));
 const busy=pre.busy||command.busy,frozen=busy||command.uncertain||!!f.receipt,available=!choiceLost&&units.ready,repeated=!!f.receipt?.repeated;
 const contractors=((data.contractors??[]) as Row[]),people=staff.data??[];
 const change=(patch:Partial<Draft>)=>{if(!frozen){set(old=>({...old,...patch,source:''}));setReview(null);setMessage('');}};
 const snapshot=(value:Context)=>JSON.stringify([(value.data.can as Row)?.manage,unitFacts(value.unit)]);
 const quoted=f.amount.trim()!=='';
 // The office's limit is read before saving, so the tick says what it can approve and is greyed above it (owner rule 3).
 const limit=usePmLoad(client=>mayApprove&&f.unit?repairsApi(client).repairLimit(f.unit):Promise.resolve(null),[mayApprove,f.unit]);
 const limitKnown=mayApprove&&!!f.unit&&typeof limit.data==='number',limitText=limitKnown?sar(Number(limit.data),isAr):'',above=quoted&&limitKnown&&Number(f.amount.replace(/,/g,''))>Number(limit.data);
 const approveOn=quoted&&mayApprove&&f.approve&&limitKnown&&!above;
 const payload=():Row=>({
  pm_unit_id:f.unit,title:f.title,description:f.description,category:f.category,urgency:f.urgency,source:'staff',blocks_letting:f.blocks,request_key:f.requestKey,
  ...(f.assigned?{assigned_to:f.assigned}:{}),
  ...(f.photo?{photos:[f.photo.id]}:{}),
  ...(f.contractor?{contractor_party_id:f.contractor}:{}),
  ...(f.bearer?{cost_bearer:f.bearer}:{}),
  ...(quoted?{quote:{amount:f.amount.trim(),scope:f.scope.trim()}}:{}),
  ...(approveOn?{approve:'office'}:{}),
 });
 const submit=async()=>{
  if(once.current||f.receipt||!command.isCurrent()||!command.uncertain&&!form.check())return false;
  once.current=true;setMessage('');
  try{
   // One transaction on the server: asking again with the same key returns the first result and repeats nothing.
   const body=payload(),ask=async()=>{const result=await repairsApi(api).report(body);if(!result?.ok||!result.id)throw new Error('Unconfirmed repair intake response');return result;};
   if(command.uncertain)return await command.run(ask,async()=>({...await ask(),repeated:false}));
   if(!available||!f.unit||f.title.trim().length<2){setMessage(t('اختر الوحدة واكتب ما يحتاج إلى إصلاح.','Choose the unit and describe what needs fixing.'));return false;}
   if(uploading)return false;
   const before=f.source||snapshot({data,unit:units.unitOf(f.unit)??null});let value:Context|null=null;
   if(!await pre.act(async()=>{let current:Row;try{current=await api.maintenance({closed:'true'});}catch(reason){if(command.isCurrent())lost(reason);throw reason;}try{return {data:current,unit:await pmConfirmUnit(api,f.unit)};}catch(reason){if(command.isCurrent()&&pmRecordReadLost(reason))setChoiceLost(true);throw reason;}},current=>{value=current as Context;onCurrent(value.data);if(value.unit)units.remember(value.unit);}))return false;
   if(!value||!command.isCurrent())return false;
   const latest=value as Context;
   if(!(latest.data.can as Row)?.manage){setMessage(t('لم تعد صلاحية إدارة الصيانة متاحة.','Maintenance management permission is no longer available.'));return false;}
   if(!latest.unit){setMessage(t('الوحدة المختارة غير موجودة في القراءة الحالية.','The selected unit is not in the current read.'));return false;}
   if(snapshot(latest)!==before){setReview(latest);setMessage(t('تغيّرت بيانات الوحدة؛ راجعها قبل إرسال الطلب.','The unit data changed; review it before sending the request.'));return false;}
   set(old=>({...old,source:snapshot(latest)}));
   return await command.run(ask,async()=>({...await ask(),repeated:false}));
  }finally{once.current=false;}
 };
 const finish=()=>{if(!f.receipt?.id||finished.current||!command.isCurrent())return;finished.current=true;const id=String(f.receipt.id);clear();onSaved(id);};
 const retry=async()=>{await units.retry();setChoiceLost(false);};
 const ownerNeeded=f.receipt?.approval==='owner_needed';
 const unitsFailed=!available&&(!!units.error||choiceLost);
 const unitOptions=units.options.slice();if(f.unit&&!unitOptions.some(option=>option.value===f.unit))unitOptions.push({value:f.unit,label:f.unitLabel||units.labelOf(f.unit)});
 const label=repeated||ownerNeeded?t('تم','Done'):command.uncertain?t('التحقق من الطلب السابق','Check the earlier request'):approveOn?t('إرسال الطلب واعتماد العرض','Send the request and approve the quote'):t('إرسال طلب الصيانة','Send the repair request');
 const disabledReason=!command.uncertain&&!f.receipt?!can?t('تحتاج صلاحية إدارة الصيانة.','Maintenance management permission is required.'):!available?unitsFailed?t('أعد قراءة الوحدات بزر «إعادة المحاولة» أعلاه.','Read the units again with “Try again” above.'):t('انتظر قراءة الوحدات.','Wait for the units to be read.'):uploading?t('انتظر رفع الصورة.','Wait for the photo upload.'):undefined:undefined;
 const contractorLabel=String(contractors.find(c=>String(c.id)===f.contractor)?.name??f.contractorLabel??'');
 const staffName=(s:Staff[number]|undefined)=>s?String((isAr?s.name:s.name_en??s.name)??'—'):'';
 return <TaskPage title={t('طلب صيانة','Repair request')} closeBlocked={busy}
  onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}}
  primary={{label,busy,result:f.receipt&&!repeated&&!ownerNeeded?'saved':undefined,onResultEnd:finish,disabledReason,onClick:async()=>{if(repeated||ownerNeeded)finish();else await submit();}}}>
  <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}>
   <PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>
   {pre.error&&<RevealedFailureBanner message={pre.error} attempt={pre.attempt} onClose={pre.clear} onRetry={()=>pmRetry(submit)}/>}
   {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
   {repeated&&<p role="status">{t('الطلب موجود مسبقاً. لم يُنشأ طلب آخر.','The request is already on file. Another request was not created.')}</p>}
   {ownerNeeded&&<p role="status">{t('سُجّل الطلب والعرض. العرض يتجاوز حد المكتب','The request and quote are saved. The quote is above the office’s limit')} (<bdi>{sar(Number(f.receipt?.office_limit??0),isAr)}</bdi>){t('، فينتظر رد المالك.',', so it waits for the owner’s reply.')}</p>}
   {review&&<PmCard title={t('الوحدة الحالية','Current unit')}><p>{review.unit?.label??'—'}</p><Button tone="secondary" disabled={frozen} onClick={()=>{set(old=>({...old,source:snapshot(review)}));setReview(null);setMessage('');}}>{t('راجعت الوحدة الحالية','I reviewed the current unit')}</Button></PmCard>}
   {unitsFailed&&<RevealedFailureBanner placement="in-place" message={t('تعذرت قراءة الوحدات، فلا يمكن اختيار الوحدة الآن. ما كتبته محفوظ؛ أعد المحاولة.','The units could not be read, so the unit cannot be chosen yet. What you typed is kept; try again.')} attempt={1} onRetry={retry}/>}
   <div className="pm-standard__form">
    <fieldset className="pm-standard__form" disabled={frozen}>
     <PmCard title={t('المشكلة','The problem')}>
      <FormRow><SearchPicker noRecent disabled={!available} placeholder={!available?unitsFailed?t('لم تُقرأ الوحدات','Units not read'):t('جارٍ قراءة الوحدات…','Reading the units…'):undefined} label={t('الوحدة','Unit')} quickAdd={unitQuickAdd} onSearch={units.onSearch} value={f.unit} valueLabel={f.unitLabel||units.labelOf(f.unit)} options={unitOptions} onChange={(unit,option)=>change({unit,unitLabel:option.label})}/>
      <SearchPicker noRecent label={t('النوع','Kind')} value={f.category} valueLabel={word(CATEGORY,f.category,isAr)} options={Object.keys(CATEGORY).map(value=>({value,label:word(CATEGORY,value,isAr)}))} onChange={category=>change({category})}/></FormRow>
      <TextField label={t('ما المطلوب إصلاحه','What needs fixing')} value={f.title} onChange={title=>change({title})} required maxLength={160} validate={value=>value.trim().length>=2?undefined:t('اكتب حرفين على الأقل.','Write at least two characters.')}/>
      <ChoiceButtons label={t('الأولوية','Urgency')} value={f.urgency} onChange={urgency=>change({urgency})} options={Object.keys(URGENCY).map(value=>({value,label:word(URGENCY,value,isAr)}))}/>
      <Tick label={t('يمنع إعادة التأجير','Blocks re-letting')} checked={f.blocks} onChange={blocks=>change({blocks})}/>
      <TextField label={t('التفاصيل','Details')} value={f.description} onChange={description=>change({description})} textarea maxLength={4000}/>
      <PmFileBox draftKey={key} label={t('صورة قبل العمل (اختياري)','Before photo (optional)')} accept="image/*" value={f.photo} onChange={photo=>change({photo})} onPending={setUploading} disabledReason={frozen?t('انتظر انتهاء الإجراء الحالي.','Wait for the current action to finish.'):undefined}/>
     </PmCard>
     {can&&<PmCard title={t('من ينفذ ومن يدفع (اختياري)','Who does it and who pays (optional)')}>
      <FormRow><SearchPicker noRecent label={t('يُسند إلى','Assign to')} value={f.assigned} valueLabel={staffName(people.find(p=>p.id===f.assigned))} options={people.map(s=>({value:s.id,label:staffName(s)}))} onChange={assigned=>change({assigned})}/>
      <SearchPicker noRecent label={t('المقاول','Contractor')} value={f.contractor} valueLabel={contractorLabel} options={contractors.map(c=>({value:String(c.id),label:String(c.name)}))} onChange={contractor=>change({contractor,contractorLabel:''})}/></FormRow>
      <SearchPicker noRecent label={t('يتحمل التكلفة','Cost borne by')} value={f.bearer} valueLabel={f.bearer?word(COST_BEARER,f.bearer,isAr):''} options={Object.keys(COST_BEARER).map(value=>({value,label:word(COST_BEARER,value,isAr)}))} onChange={bearer=>change({bearer})}/>
     </PmCard>}
     {can&&<PmCard title={t('العرض (اختياري)','Quote (optional)')}>
      <PmMoneyField label={t('السعر الكامل للعمل','The work’s whole price')} value={f.amount} onChange={amount=>change({amount,...(amount.trim()?{}:{approve:false})})} inputMode="decimal" hint={leaseMoneyWords(f.amount,language)} validate={value=>!value.trim()||pmValidNumber(value,2,99999999999999n)?undefined:t('اكتب مبلغاً غير سالب بالريال بدقة هللة.','Write a nonnegative SAR amount with halala precision.')}/>
      {quoted&&<TextField label={t('ما يشمله العمل','What the work covers')} value={f.scope} onChange={scope=>change({scope})} textarea maxLength={2000} hint={t('يُستخدم «ما المطلوب إصلاحه» إن تركته فارغاً.','“What needs fixing” is used if you leave it empty.')}/>}
      {quoted&&mayApprove&&<Tick label={<>{t('اعتماد العرض ضمن حد المكتب','Approve the quote within the office’s limit')}{limitKnown&&<> (<bdi>{limitText}</bdi>)</>}</>}
       description={!f.unit?t('اختر الوحدة لقراءة حد المكتب في اتفاقيتها.','Choose the unit to read the office’s limit in its agreement.'):limit.error?t('تعذرت قراءة حد المكتب؛ يُرسل العرض بانتظار الاعتماد.','The office’s limit could not be read; the quote is sent waiting for approval.'):!limitKnown?t('جارٍ قراءة حد المكتب…','Reading the office’s limit…'):above?t('العرض يتجاوز حد المكتب؛ يُرسل بانتظار رد المالك من صفحة الطلب.','The quote is above the office’s limit; send it to the owner from the repair page.'):t('ضمن حد المكتب في اتفاقية الوحدة.','Within the office’s limit in the unit’s agreement.')}
       checked={approveOn} disabled={!limitKnown||above} onChange={approve=>change({approve})}/>}
     </PmCard>}
    </fieldset>
   </div>
  </StandardForm>
 </TaskPage>;
}
