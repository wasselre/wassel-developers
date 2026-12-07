import {partyReadLost} from './peopleReadDesign';
/** Same party_save endpoint; private entries, real expected_version, and explicit identity preservation. */
import {useContext,useId,useRef,useState} from 'react';
import {IdCard,Phone,StickyNote,UserRound,Wrench} from 'lucide-react';
import {MissingFields,type MissingField} from '@/components/ui/standard/MissingFields';
import {ppPhone,PpCell,PpKey,PpSection} from './PmPeopleParts';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {StandardForm,TextField,Tick,useStandardForm} from '@/components/ui/standard/Field';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmMemoryDraft} from './designScope';
import {PmCard,usePmText} from './standardPm';
import {useAct} from './parts';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
/** The saved number shown as people read it (050 123 4567); an unchanged box saves the number exactly as it was stored. */
function phoneForBox(value:unknown){return value?ppPhone(value):'';}
type IdentityMode='keep'|'change'|'clear';
interface Draft{base:Row|null;kind:string;name_ar:string;name_en:string;phone:string;email:string;trade:string;notes:string;is_contractor:boolean;identityMode:IdentityMode;id_type:string;id_number:string;receipt:Row|null}
function initial(party?:Row):Draft{return {base:party??null,kind:String(party?.kind??'person'),name_ar:String(party?.name_ar??''),name_en:String(party?.name_en??''),phone:phoneForBox(party?.phone),email:String(party?.email??''),trade:String(party?.trade??''),notes:String(party?.notes??''),is_contractor:!!party?.is_contractor,identityMode:party?'keep':'change',id_type:party?String(party.id_type??''):'',id_number:'',receipt:null};}
/** Omitting both fields only preserves an existing identity for a reader without the identity key. */
export function partySaveBody(f:Draft,current:Row|null):Row{
 const body:Row={kind:f.kind,name_ar:f.name_ar,name_en:f.name_en,phone:f.base&&f.phone===phoneForBox(f.base.phone)?f.base.phone??'':f.phone,email:f.email,trade:f.trade,notes:f.notes,is_contractor:f.is_contractor,...(current?{id:current.id,expected_version:current.version}:{})};
 if(current&&current.id_number&&!(current.can as Row)?.identity)return body;
 if(current&&f.identityMode==='keep'){if((current.can as Row)?.identity){body.id_type=current.id_type??null;body.id_number=current.id_number??null;}}
 else{body.id_type=f.identityMode==='clear'?null:f.id_type||null;body.id_number=f.identityMode==='clear'?null:f.id_number||null;}
 return body;
}
export function PartyEditor({party,allowed,onClose,onSaved,onUnavailable,onReadCurrent}:{party?:Row;onReadCurrent?:(row:Row)=>void;onUnavailable?:()=>void;allowed:()=>boolean;onClose:()=>void;onSaved:(id:string)=>void}){
 const {t}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),key=party?.id??'create',[f,set,clear]=usePmMemoryDraft<Draft>('party-editor:'+key,()=>initial(party)),inspect=useAct(),[message,setMessage]=useState(''),[observed,setObserved]=useState<Row|null>(null),[reader,setReader]=useState<Row|null>(party??null),once=useRef(false),[missing,setMissing]=useState<MissingField[]>([]),baseId=useId(),nameId=baseId+'-name-ar',typeId=baseId+'-id-type',numberId=baseId+'-id-number',completed=useRef(false),command=usePmReceipt<Row>('party-editor:'+key,allowed,value=>set(old=>({...old,receipt:value})),reason=>{if(partyReadLost(reason))onUnavailable?.();},value=>{const row=value as Row;setReader(row);onReadCurrent?.(row);}),busy=inspect.busy||command.busy,frozen=command.uncertain||!!f.receipt;
 const change=(patch:Partial<Draft>)=>{if(!busy&&!frozen)set(old=>({...old,...patch}));};
 const submit=async()=>{if(once.current||f.receipt||!allowed()||!command.isCurrent()||!command.uncertain&&!form.check())return false;once.current=true;setMessage('');try{
  if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
  if(!f.name_ar.trim()&&!f.name_en.trim()){setMissing([{id:nameId,label:t('الاسم بالعربية أو الإنجليزية','Name in Arabic or English'),where:t('من هو','Who')}]);return false;}
  if(f.identityMode==='change'&&mayChangeIdentity&&Boolean(f.id_type)!==Boolean(f.id_number.trim())){setMissing([f.id_type?{id:numberId,label:t('رقم الهوية','Identity number'),where:t('الهوية','Identity')}:{id:typeId,label:t('نوع الهوية','Identity type'),where:t('الهوية','Identity')}]);return false;}
  let current:Row|null=null,before:Row[]|null=null,baseline:Row[]=[],complete=true;
  const digits=f.phone.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776)).replace(/\D/g,''),query=digits.length>=8?digits.slice(-8):(f.name_ar||f.name_en).trim();
  if(!await inspect.act(async()=>{if(party){let value:Row;try{value=await api.party(String(party.id));}catch(reason){if(command.isCurrent()&&partyReadLost(reason))onUnavailable?.();throw reason;}return value;}let rows:Awaited<ReturnType<typeof api.parties>>;try{rows=await api.parties({q:query});}catch(reason){if(command.isCurrent()&&partyReadLost(reason))onUnavailable?.();throw reason;}if(!rows.can.manage)throw new UserFacingError(t('لم تعد صلاحية إنشاء شخص متاحة.','Permission to create a person is no longer available.'));baseline=rows.parties;complete=rows.total<=rows.parties.length;return null;},value=>{current=value as Row|null;}))return false;
  if(!command.isCurrent()||!allowed())return false;const actual=current as Row|null;
  if(actual){setReader(actual);onReadCurrent?.(actual);}
  if(party&&actual&&(actual.version!==f.base?.version||Boolean((actual.can as Row)?.identity)!==Boolean((f.base?.can as Row)?.identity))){setObserved(actual);setMessage(t('تغيّر سجل الشخص. راجع القراءة الحالية قبل الحفظ؛ إدخالك ما زال هنا.','The person’s record changed. Review the current read before saving; your entries are still here.'));return false;}
  if(actual&&!(actual.can as Row)?.manage){setMessage(t('لم تعد صلاحية إدارة هذا الشخص متاحة.','Permission to manage this person is no longer available.'));return false;}
  if(party){try{before=await api.history('party',String(party.id));}catch{/* A separate history permission is not required for the original save. */}if(!command.isCurrent())return false;}
  const body=partySaveBody(f,actual),actor=useAppStore.getState().currentUserId,ids=new Set(baseline.map(row=>row.id)),oldEvents=before?new Set(before.map(row=>row.id)):null;
  return await command.run(async()=>{const value=await api.partyAction('save',body);if(!value.id||!Number.isInteger(value.version))throw new Error('Unconfirmed person receipt');return value;},async report=>{
   const rows=party?[await api.party(String(party.id))]:(await api.parties({q:query})).parties;if(!party&&!complete)throw new UserFacingError(t('قراءة البحث السابقة محدودة؛ لا تكفي لتأكيد الإنشاء. لم نكرره.','The earlier search was limited and cannot confirm creation. It has not been repeated.'));
   for(const candidate of rows){if(party)report?.(candidate);if(!party&&ids.has(candidate.id))continue;const row=party?candidate:await api.party(String(candidate.id));if(party&&Number(row.version)<=Number(f.base?.version))continue;
    const expected={kind:f.kind,name_ar:f.name_ar.trim()||null,name_en:f.name_en.trim()||null,email:f.email.trim()||null,trade:f.trade.trim()||null,notes:f.notes.trim()||null,is_contractor:f.is_contractor};if(Object.entries(expected).some(([key,value])=>(row[key]??null)!==value))continue;
    // Phone normalization remains with the original server. Compare its canonical digits to the submitted suffix.
    const phone=String(row.phone??'');if(digits&&!(phone===digits||phone.endsWith(digits.replace(/^00/, '').replace(/^0/,''))))continue;if(!digits&&phone)continue;
    const history=await api.history('party',String(row.id)),event=history.find(event=>(event.actor as Row)?.id===actor&&event.action===(party?'party_updated':'party_created')&&(!party||!!oldEvents&&!oldEvents.has(event.id)));
    if(!event)continue;
    if(f.identityMode==='change'&&f.id_number.trim()&&row.id_number!==f.id_number.trim())continue;
    if(f.identityMode==='clear'&&row.id_number)continue;
    return {ok:true,id:row.id,version:row.version};
   }throw new UserFacingError(t('لم تؤكد القراءة الحفظ السابق. لم نكرره؛ إدخالك ما زال هنا.','This read has not confirmed the earlier save. It has not been repeated; your entries are still here.'));
  });
 }finally{once.current=false;}};
 const finish=()=>{if(!f.receipt||completed.current||!command.isCurrent())return;completed.current=true;const id=String(f.receipt.id);clear();onSaved(id);};
 const existingIdentity=!!reader?.id_number,canIdentity=!!(reader?.can as Row)?.identity,mayChangeIdentity=!party||canIdentity||!existingIdentity;
 return <TaskPage title={party?t('تعديل الشخص','Edit person'):t('شخص جديد','New person')} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy} primary={{label:command.uncertain?t('التحقق من الحفظ السابق','Check the earlier save'):t('حفظ','Save'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,disabledReason:!allowed()||!!party&&!!reader&&!(reader.can as Row)?.manage&&!command.uncertain?t('تحتاج صلاحية إدارة الأشخاص.','People management permission is required.'):undefined,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="pm-standard__form pp-form" onSubmit={()=>{void submit();}}><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>{inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(submit)}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 <MissingFields items={missing} onClose={()=>setMissing([])}/>
 {observed&&<PmCard title={t('القراءة الحالية','Current read')}><p>{String(observed.name)} · <bdi>{String(observed.phone??'')}</bdi> · {t('النسخة','Version')} <bdi>{String(observed.version)}</bdi></p><p className="pm-standard__text">{String(observed.notes??'')}</p><Button tone="secondary" disabled={busy||frozen} onClick={()=>{change({base:observed});setObserved(null);setMessage('');}}>{t('متابعة إدخالي على القراءة الحالية','Continue my entries on the current read')}</Button></PmCard>}
 <PpKey>{t('المربعات الملوّنة مطلوبة للحفظ، والبيضاء اختيارية.','Tinted boxes are needed to save; white boxes are optional.')}</PpKey>
 {f.receipt?<p>{t('تأكد الحفظ.','The save is confirmed.')}</p>:<fieldset disabled={busy||frozen} className="pm-standard__form pp-form__body">
 {/* Who, how to reach them, their work, their identity, notes: short boxes a few to a row (owner feedback 6 Dec 2026). */}
 <PpSection icon={<UserRound aria-hidden="true"/>} title={t('من هو','Who')} line={t('اكتب الاسم بإحدى اللغتين على الأقل.','Write the name in at least one language.')}><div className="pp-grid">
  <PpCell span={12}><ChoiceButtons label={t('النوع','Kind')} value={f.kind} onChange={kind=>change({kind})} options={[{value:'person',label:t('شخص','Person')},{value:'organisation',label:t('جهة','Organisation')}]}/></PpCell>
  <PpCell span={6} required><TextField id={nameId} label={t('الاسم بالعربية','Name in Arabic')} value={f.name_ar} onChange={name_ar=>change({name_ar})} maxLength={160} dir="rtl"/></PpCell>
  <PpCell span={6} required><TextField label={t('الاسم بالإنجليزية','Name in English')} value={f.name_en} onChange={name_en=>change({name_en})} maxLength={160} dir="ltr"/></PpCell>
 </div></PpSection>
 <PpSection icon={<Phone aria-hidden="true"/>} title={t('التواصل','Contact')}><div className="pp-grid">
  <PpCell span={6}><TextField label={t('الجوال أو الهاتف','Mobile or telephone')} value={f.phone} onChange={phone=>change({phone})} type="tel" inputMode="tel" dir="ltr" hint={t('يقبل الأرقام المحلية والدولية، بما فيها الهاتف الثابت.','Accepts local and international numbers, including landlines.')}/></PpCell>
  <PpCell span={6}><TextField label={t('البريد','Email')} value={f.email} onChange={email=>change({email})} inputMode="email" dir="ltr" maxLength={200}/></PpCell>
 </div></PpSection>
 <PpSection icon={<Wrench aria-hidden="true"/>} title={t('العمل','Work')} line={t('للمقاولين والموردين.','For contractors and suppliers.')}><div className="pp-grid">
  <PpCell span={4} tick><Tick label={t('مقاول أو مورد','Contractor or supplier')} checked={f.is_contractor} onChange={is_contractor=>change({is_contractor})}/></PpCell>
  <PpCell span={8}><TextField label={t('المهنة (للمقاول)','Trade (contractors)')} value={f.trade} onChange={trade=>change({trade})} maxLength={80}/></PpCell>
 </div></PpSection>
 <PpSection icon={<IdCard aria-hidden="true"/>} title={t('الهوية','Identity')}><div className="pp-grid">
  {party&&<><PpCell span={4}><div className="pp-readout"><span>{t('الهوية المسجلة','Saved identity')}</span><strong><bdi>{String(reader?.id_number??'—')}</bdi></strong></div></PpCell><PpCell span={8}>{mayChangeIdentity?<ChoiceButtons label={t('الهوية','Identity')} value={f.identityMode} onChange={identityMode=>change({identityMode:identityMode as IdentityMode})} options={[{value:'keep',label:t('إبقاء الهوية الحالية','Keep the current identity')},{value:'change',label:t('تغيير الهوية','Change identity')},...(canIdentity?[{value:'clear',label:t('مسح الهوية','Clear identity')}]:[])]}/>:<p className="pm-standard__note">{t('يبقى الرقم المخفي كما هو؛ تغيير الهوية الحالية يتطلب صلاحية الهوية.','The hidden number stays unchanged. Changing the current identity requires identity permission.')}</p>}</PpCell></>}
  {f.identityMode==='change'&&mayChangeIdentity&&<><PpCell span={12} id={typeId}><ChoiceButtons label={t('نوع الهوية','Identity type')} value={f.id_type} onChange={id_type=>change({id_type})} options={[{value:'',label:t('بلا هوية','No identity')},{value:'national_id',label:t('هوية وطنية','National ID')},{value:'iqama',label:t('إقامة','Iqama')},{value:'passport',label:t('جواز سفر','Passport')},{value:'commercial_registration',label:t('سجل تجاري','Commercial registration')},{value:'other',label:t('أخرى','Other')}]}/></PpCell><PpCell span={6} required={!!f.id_type}><TextField id={numberId} label={t('رقم الهوية','Identity number')} value={f.id_number} onChange={id_number=>change({id_number})} dir="ltr" maxLength={40}/></PpCell></>}
  {f.identityMode==='clear'&&canIdentity&&<PpCell span={12}><p className="pm-standard__note">{t('يُمسح نوع الهوية ورقمها من هذا الشخص عند الحفظ.','Saving clears this person’s identity type and number.')}</p></PpCell>}
 </div></PpSection>
 <PpSection icon={<StickyNote aria-hidden="true"/>} title={t('ملاحظات','Notes')}><TextField label={t('ملاحظات','Notes')} value={f.notes} onChange={notes=>change({notes})} textarea maxLength={2000}/></PpSection></fieldset>}
 </StandardForm></TaskPage>;
}
