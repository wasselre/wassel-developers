/**
 * Rule A in Property management (Prototype 1, owner decision 6 Dec 2026): add a missing owner, tenant, contractor,
 * supplier, building or unit from the field that points to it, without leaving the form.
 *
 * Each hook returns the `quickAdd` setting for a SearchPicker. The small form asks only what the prototype lists for that
 * record type, fills in what was typed in the search box, looks for the same record first (same mobile or identity
 * number for a person; the existing likely-match read for a building or unit) and offers to choose it instead, then
 * saves through the record type's existing create path:
 *   - a person: app_pm_party_action('save'), which requires pm.parties.manage and refuses a second person with the same
 *     phone or identity number;
 *   - a building or unit: app_pm_property_action('building_save' | 'unit_save'), which requires pm.properties.manage,
 *     keeps its request key (a lost reply is not saved twice) and its rule that a likely duplicate needs a reason.
 * The add line follows that same permission, so a role's access does not change; the browser only hides it.
 */
import {useContext,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight} from 'lucide-react';
import {Button} from '@/components/ui/standard/Button';
import {useHas} from '@/lib/access/useAccess';
import {PmApiContext,requestKey,type PmApi,type PropertyMatch,type Row} from '@/lib/propertyManagement/api';
import {TextField,FormRow,Tick} from '@/components/ui/standard/Field';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {SearchPicker,type SearchOption} from '@/components/ui/standard/SearchPicker';
import {QuickAddForm,typedKind,type QuickAddConfig,type QuickAddContext,type QuickAddMatch} from '@/components/ui/standard/QuickAdd';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {MATCH_WHY,pmError,word} from '@/lib/propertyManagement/labels';
import {usePmText} from './standardPm';

/** Called after the save, before the record is selected: the caller may reload its own options (awaited). */
export type Created=(id:string)=>void|Promise<void>;
export type PmPartyRole='owner'|'tenant'|'contractor'|'supplier';
type T=(ar:string,en:string)=>string;

const latin=(value:string)=>value.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776));
const digitsOf=(value:string)=>latin(value).replace(/\D/g,'');
const hasArabic=(value:string)=>/[؀-ۿ]/.test(value);
/** The server's error code, the part before the colon («party_duplicate: …»). */
const codeOf=(reason:unknown)=>reason instanceof Error?reason.message.split(':')[0]?.trim()??'':'';

/** A refusal in plain words (W4, W5): what went wrong and what to do; never the server's code. */
function refusal(reason:unknown,t:T,isAr:boolean):Error{
 if(reason instanceof UserFacingError)return reason;
 const code=codeOf(reason);
 const words:Record<string,[string,string]>={
  permission_required:['لم تعد لديك صلاحية الإضافة هنا. ما كتبته ما زال هنا.','You no longer have permission to add this. What you typed is still here.'],
  party_phone:['رقم الجوال غير صحيح. اكتبه كما في «05XXXXXXXX».','The mobile number is not valid. Write it as 05XXXXXXXX.'],
  party_identity:['اختر نوع الهوية واكتب رقمها (4 خانات على الأقل).','Choose the identity type and write its number (at least 4 characters).'],
  party_name:['اكتب الاسم.','Write the name.'],
  building_name:['اكتب اسم المبنى.','Write the building’s name.'],
  building_duplicate:['في هذا المشروع مبنى بالرقم نفسه.','This project already has a building with this number.'],
  unit_identity:['اكتب رقم الوحدة.','Write the unit number.'],
  building_not_found:['المبنى المختار لم يعد متاحاً. اختر مبنى آخر.','The chosen building is no longer available. Choose another.'],
  unit_no_manager:['لم يعد لهذا المبنى مسؤول. ارجع إلى نتائج البحث وأعد اختيار المبنى لتؤكد إضافتها بلا مسؤول، أو اختر مبنى له مسؤول.','This building no longer has anyone in charge. Go back to the results and choose the building again to confirm adding it with nobody in charge, or choose a building that has someone.'],
  sign_in_required:['انتهت الجلسة. سجّل الدخول ثم أعد المحاولة؛ ما كتبته ما زال هنا.','Your session ended. Sign in and try again; what you typed is still here.'],
 };
 const pair=words[code];
 if(pair)return new UserFacingError(t(...pair));
 // Any other refusal in the module's own words; a lost connection says so and that what was typed is kept.
 return new UserFacingError(/^[a-z][a-z0-9_]*:/.test(reason instanceof Error?reason.message:'')?pmError(reason,isAr):t('لم تتم الإضافة. ما كتبته ما زال هنا، ويمكنك إعادة المحاولة.','Could not add it. What you typed is still here; you can try again.'));
}

const ROLE_WORDS:Record<PmPartyRole,{add:[string,string];title:[string,string];save:[string,string]}>={
 owner:{add:['إضافة مالك جديد','Add new owner'],title:['مالك جديد','New owner'],save:['إضافة المالك واختياره','Add the owner and choose them']},
 tenant:{add:['إضافة مستأجر جديد','Add new tenant'],title:['مستأجر جديد','New tenant'],save:['إضافة المستأجر واختياره','Add the tenant and choose them']},
 contractor:{add:['إضافة مقاول جديد','Add new contractor'],title:['مقاول جديد','New contractor'],save:['إضافة المقاول واختياره','Add the contractor and choose them']},
 supplier:{add:['إضافة مورد جديد','Add new supplier'],title:['مورد جديد','New supplier'],save:['إضافة المورد واختياره','Add the supplier and choose them']},
};
const ID_TYPES:Array<[string,string,string]>=[['national_id','هوية وطنية','National ID'],['iqama','إقامة','Iqama'],['passport','جواز سفر','Passport'],['commercial_registration','سجل تجاري','Commercial registration'],['other','أخرى','Other']];

function personOption(row:Row):SearchOption{
 const name=String(row.name??row.name_ar??row.name_en??'');
 return {value:String(row.id),label:name,description:row.phone?String(row.phone):undefined};
}

/** People with the same mobile (its last 9 digits), as the server's own people search finds them. The search does not match
 *  identity numbers (they may be hidden from the role), so a same-identity person is caught by the server's refusal. */
async function samePeople(api:PmApi,phone:string,t:T,role:PmPartyRole):Promise<QuickAddMatch[]>{
 const tail=digitsOf(phone).slice(-9);
 if(tail.length<8)return [];
 const rows=await api.parties({q:tail});
 const contractorField=role==='contractor'||role==='supplier';
 return rows.parties.filter(row=>digitsOf(String(row.phone??'')).endsWith(tail)).map(row=>({option:personOption(row),reason:t('نفس رقم الجوال','Same mobile number'),
  // A contractor or supplier field only takes someone marked as a contractor; the server refuses anyone else, and the phone
  // cannot be added twice. Say what to do instead of offering a choice that fails on save.
  unavailable:contractorField&&!row.is_contractor?t('مسجّل في «الأشخاص» لكنه غير معلَّم مقاولاً أو مورداً. افتح صفحته في «الأشخاص» وعلّمه مقاولاً، ثم اختره هنا.','In People but not marked as a contractor or supplier. Open their page in People and mark them as a contractor, then choose them here.'):undefined}));
}

/** The short form's boxes, kept by the picker while its panel is closed, so reopening the field returns what was typed (L4.4). */
function useDraftState<T>(context:QuickAddContext,init:()=>T){
 const [f,setF]=useState<T>(()=>(context.draft?.current as T|undefined)??init());
 const draft=context.draft;
 useEffect(()=>{if(draft)draft.current=f;},[draft,f]);
 return [f,setF] as const;
}

function PartyQuickForm({role,context,onCreated}:{role:PmPartyRole;context:QuickAddContext;onCreated?:Created}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),kind=typedKind(context.query),words=ROLE_WORDS[role],person=role==='owner'||role==='tenant';
 const [f,setF]=useDraftState(context,()=>({name:kind==='text'?context.query:'',phone:kind==='phone'?context.query:'',id_type:'',id_number:kind==='number'&&person?context.query:'',trade:''}));
 const [tried,setTried]=useState(false);
 const change=(patch:Partial<typeof f>)=>setF(old=>({...old,...patch}));
 const name=f.name.trim();
 return <QuickAddForm
  title={t(...words.title)}
  description={t('يُضاف إلى «الأشخاص» ويُختار في هذا الحقل. تُكمل بقية بياناته لاحقاً من صفحته.','Added to People and chosen in this field. Complete the rest later from their page.')}
  saveLabel={t(...words.save)}
  matchesTitle={t('يوجد شخص بنفس رقم الجوال أو الهوية','A person with the same mobile or identity number exists')}
  onBack={context.back}
  onDone={option=>context.done(option)}
  onSave={async()=>{
   setTried(true);
   if(person&&!f.id_type)throw new UserFacingError(t('اختر نوع الهوية.','Choose the identity type.'));
   let matches:QuickAddMatch[];
   try{matches=await samePeople(api,f.phone,t,role);}catch(reason){throw refusal(reason,t,isAr);}
   if(matches.length)return {matches};
   const body:Row={kind:person&&f.id_type==='commercial_registration'?'organisation':'person',name_ar:hasArabic(name)?name:'',name_en:hasArabic(name)?'':name,phone:latin(f.phone).trim(),
    ...(person?{id_type:f.id_type,id_number:latin(f.id_number).trim()}:{}),
    ...(role==='contractor'||role==='supplier'?{is_contractor:true}:{}),
    ...(role==='contractor'?{trade:f.trade.trim()}:{})};
   let saved:Row;
   try{saved=await api.partyAction('save',body);}catch(reason){
    // A second person with this phone or identity: show who it is (a lost reply to our own save lands here too).
    if(codeOf(reason)==='party_duplicate'){
     const again=await samePeople(api,f.phone,t,role).catch(()=>[]);
     if(again.length)return {matches:again};
     throw new UserFacingError(t('يوجد في «الأشخاص» شخص بنفس رقم الجوال أو الهوية لا يمكنك رؤيته. راجع الرقم، أو اطلب ممن يرى كل الأشخاص أن يختاره.','Someone in People already has this mobile or identity number, but you cannot see them. Check the number, or ask someone who sees all people to choose them.'));
    }
    throw refusal(reason,t,isAr);
   }
   if(!saved?.id)throw refusal(new Error('unconfirmed'),t,isAr);
   // The caller refreshes its own list first, so its re-check on submit finds the new record; a failed refresh does not undo the save.
   await Promise.resolve(onCreated?.(String(saved.id))).catch(()=>undefined);
   return {value:String(saved.id),label:name,description:latin(f.phone).trim()||undefined};
  }}>
  <TextField label={t('الاسم','Name')} value={f.name} onChange={value=>change({name:value})} required maxLength={160} autoFocus validate={value=>value.trim()?undefined:t('اكتب الاسم.','Write the name.')}/>
  <TextField label={t('الجوال','Mobile')} value={f.phone} onChange={value=>change({phone:value})} type="tel" inputMode="tel" dir="ltr" required maxLength={30}
   validate={value=>{const d=digitsOf(value);return d.length>=9&&d.length<=15?undefined:t('اكتب رقم الجوال كاملاً، مثل 05XXXXXXXX.','Write the whole mobile number, like 05XXXXXXXX.');}}/>
  {person&&<>
   <div className="standard-select-field" data-select-kind="choices"><span className="standard-select-field__label" aria-hidden="true">{t('نوع الهوية','Identity type')}<span aria-hidden="true"> *</span></span>
    <ChoiceButtons label={t('نوع الهوية','Identity type')} value={f.id_type} onChange={id_type=>change({id_type})} options={ID_TYPES.map(([value,ar,en])=>({value,label:t(ar,en)}))}/>
    {tried&&!f.id_type&&<p className="standard-field__error" role="alert">{t('اختر نوع الهوية.','Choose the identity type.')}</p>}</div>
   <TextField label={t('رقم الهوية','Identity number')} value={f.id_number} onChange={value=>change({id_number:value})} dir="ltr" required maxLength={40}
    validate={value=>latin(value).trim().length>=4?undefined:t('اكتب رقم الهوية (4 خانات على الأقل).','Write the identity number (at least 4 characters).')}/>
  </>}
  {role==='contractor'&&<TextField label={t('التخصص','Specialty')} value={f.trade} onChange={value=>change({trade:value})} required maxLength={80} placeholder={t('سباكة، كهرباء، تكييف…','Plumbing, electrical, air conditioning…')}
   validate={value=>value.trim()?undefined:t('اكتب التخصص.','Write the specialty.')}/>}
 </QuickAddForm>;
}

/** Owner, tenant, contractor or supplier, added to People from the field. */
export function usePmPartyQuickAdd(role:PmPartyRole,options:{onCreated?:Created}={}):QuickAddConfig{
 const {t}=usePmText(),allowed=useHas('property','pm.parties.manage');
 const onCreated=useRef(options.onCreated);onCreated.current=options.onCreated;
 return {
  addLabel:t(...ROLE_WORDS[role].add),
  allowed,
  deniedReason:t('لم تجده؟ يضيف الأشخاص من لديه صلاحية «إضافة الأشخاص وتعديلهم» في إدارة الأملاك؛ اطلبها من مدير الأدوار.','Can’t find them? People are added by anyone with the “Add and edit people” permission in Property management; ask whoever manages roles.'),
  form:context=><PartyQuickForm role={role} context={context} onCreated={id=>onCreated.current?.(id)}/>,
 };
}

/** The portfolio gives `name` (Arabic first) and `name_en` (English first). */
function buildingLabel(row:Row,isAr:boolean){return String((isAr?row.name||row.name_ar||row.name_en:row.name_en||row.name||row.name_ar)??row.label??'');}
/** The likely matches the server found, as the full Properties form lists them; one the role cannot open is counted, not named. */
function matchOptions(rows:PropertyMatch[],isAr:boolean,t:T):QuickAddMatch[]{
 return rows.map((m,i)=>{
  const why=word(MATCH_WHY,m.why,isAr);
  if(!m.visible||!m.id)return {option:{value:`hidden-${i}`,label:m.kind==='building'?t('مبنى لا يمكنك فتحه','A building you cannot open'):t('وحدة لا يمكنك فتحها','A unit you cannot open')},reason:why,unavailable:t('لا يمكنك اختياره هنا.','You cannot choose it here.')};
  const label=m.kind==='building'?String((isAr?m.name||m.name_en:m.name_en||m.name)??''):String(m.label||m.unit_number||'');
  const where=m.kind==='building'?[m.number,m.district,m.city]:[m.unit_number&&m.unit_number!==label?t(`رقم ${m.unit_number}`,`No. ${m.unit_number}`):null,isAr?m.building?.name||m.building?.name_en:m.building?.name_en||m.building?.name];
  return {option:{value:m.id,label,description:where.filter(Boolean).join(' · ')||undefined},reason:why};
 });
}

function BuildingQuickForm({context,onCreated}:{context:QuickAddContext;onCreated?:Created}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),key=useRef(requestKey());
 const [f,setF]=useDraftState(context,()=>({name:context.query,city:'',district:'',reason:''}));
 const change=(patch:Partial<typeof f>)=>setF(old=>({...old,...patch}));
 return <QuickAddForm
  title={t('مبنى جديد','New building')}
  description={t('يُضاف إلى «العقارات» ويُختار في هذا الحقل. تُكمل بقية بياناته لاحقاً من صفحته.','Added to Properties and chosen in this field. Complete the rest later from its page.')}
  saveLabel={t('إضافة المبنى واختياره','Add the building and choose it')}
  matchesTitle={t('مبانٍ قد تكون هي نفسها','Buildings that may be the same one')}
  addAnywayLabel={t('ليس أحدها: إضافة المبنى','None of these: add the building')}
  addAnywayFields={<TextField label={t('لماذا هو مبنى مختلف؟','Why is it a different building?')} value={f.reason} onChange={reason=>change({reason})} required maxLength={300} validate={value=>value.trim().length>=3?undefined:t('اكتب السبب في 3 أحرف على الأقل.','Write the reason in at least 3 characters.')}/>}
  onBack={context.back}
  onDone={option=>context.done(option)}
  onSave={async confirmed=>{
   const name=f.name.trim(),payload:Row={name_ar:hasArabic(name)?name:'',name_en:hasArabic(name)?'':name,city:f.city.trim(),district:f.district.trim(),request_key:key.current};
   if(!confirmed){let seen;try{seen=await api.propertyMatches('building',payload);}catch(reason){throw refusal(reason,t,isAr);}if(seen.length)return {matches:matchOptions(seen,isAr,t)};}
   let saved:Row;
   try{saved=await api.property('building_save',confirmed?{...payload,duplicate_reason:f.reason.trim()}:payload);}catch(reason){
    if(codeOf(reason)==='possible_duplicate'){const seen=await api.propertyMatches('building',payload).catch(():PropertyMatch[]=>[]);if(seen.length)return {matches:matchOptions(seen,isAr,t)};}
    throw refusal(reason,t,isAr);
   }
   if(!saved?.id)throw refusal(new Error('unconfirmed'),t,isAr);
   // The caller refreshes its own list first, so its re-check on submit finds the new record; a failed refresh does not undo the save.
   await Promise.resolve(onCreated?.(String(saved.id))).catch(()=>undefined);
   return {value:String(saved.id),label:name,description:[f.city.trim(),f.district.trim()].filter(Boolean).join(' · ')||undefined};
  }}>
  <TextField label={t('اسم المبنى','Building name')} value={f.name} onChange={name=>change({name})} required maxLength={160} autoFocus validate={value=>value.trim()?undefined:t('اكتب اسم المبنى.','Write the building’s name.')}/>
  <FormRow keepTogether>
   <TextField label={t('المدينة','City')} value={f.city} onChange={city=>change({city})} maxLength={80} optional/>
   <TextField label={t('الحي','District')} value={f.district} onChange={district=>change({district})} maxLength={80} optional/>
  </FormRow>
 </QuickAddForm>;
}

/** A building added to Properties from the field. */
export function usePmBuildingQuickAdd(options:{onCreated?:Created}={}):QuickAddConfig{
 const {t}=usePmText(),allowed=useHas('property','pm.properties.manage');
 const onCreated=useRef(options.onCreated);onCreated.current=options.onCreated;
 return {
  addLabel:t('إضافة مبنى جديد','Add new building'),
  allowed,
  deniedReason:t('لم تجده؟ يضيف المباني من لديه صلاحية «إضافة المباني والوحدات وتعديلها» في إدارة الأملاك؛ اطلبها من مدير الأدوار.','Can’t find it? Buildings are added by anyone with the “Add and edit buildings and units” permission in Property management; ask whoever manages roles.'),
  form:context=><BuildingQuickForm context={context} onCreated={id=>onCreated.current?.(id)}/>,
 };
}

/** The portfolio's `manager` is {id, name, name_en} (pm_user_name). */
function managerName(row:Row,ar:boolean){
 const m=row.manager as Row|string|null|undefined;
 if(!m)return '';
 if(typeof m==='string')return m;
 return String((ar?m.name:m.name_en)||m.name||m.name_en||'');
}

function UnitQuickForm({context,buildings,onCreated}:{context:QuickAddContext;buildings:Row[];onCreated?:Created}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),key=useRef(requestKey());
 const [f,setF]=useDraftState(context,()=>({label:context.query,building_id:'',unit_type:'',reason:'',noManager:false}));
 const [tried,setTried]=useState(false);
 const change=(patch:Partial<typeof f>)=>setF(old=>({...old,...patch}));
 // Each building says who is in charge before anything is typed (the unit follows its building's manager).
 const buildingOptions=buildings.map(row=>({value:String(row.id),label:buildingLabel(row,isAr),description:row.manager_id?t(`المسؤول: ${managerName(row,true)}`,`In charge: ${managerName(row,false)}`):t('لا أحد مسؤول عن هذا المبنى','No one is in charge of this building')}));
 const chosen=buildings.find(row=>String(row.id)===f.building_id),unmanaged=Boolean(chosen&&!chosen.manager_id);
 return <QuickAddForm
  title={t('وحدة جديدة','New unit')}
  description={t('تُضاف إلى «العقارات» وتُختار في هذا الحقل. تُكمل بقية بياناتها لاحقاً من صفحتها.','Added to Properties and chosen in this field. Complete the rest later from its page.')}
  saveLabel={t('إضافة الوحدة واختيارها','Add the unit and choose it')}
  matchesTitle={t('وحدات قد تكون هي نفسها','Units that may be the same one')}
  addAnywayLabel={t('ليست إحداها: إضافة الوحدة','None of these: add the unit')}
  addAnywayFields={<TextField label={t('لماذا هي وحدة مختلفة؟','Why is it a different unit?')} value={f.reason} onChange={reason=>change({reason})} required maxLength={300} validate={value=>value.trim().length>=3?undefined:t('اكتب السبب في 3 أحرف على الأقل.','Write the reason in at least 3 characters.')}/>}
  onBack={context.back}
  onDone={option=>context.done(option)}
  onSave={async confirmed=>{
   setTried(true);
   if(!f.building_id)throw new UserFacingError(t('اختر المبنى.','Choose the building.'));
   if(unmanaged&&!f.noManager)throw new UserFacingError(t('أكّد أن الوحدة تبقى بلا مسؤول، أو اختر مبنى له مسؤول.','Confirm the unit stays with nobody in charge, or choose a building that has someone.'));
   const label=f.label.trim(),payload:Row={building_id:f.building_id,manager_user_id:null,label,unit_number:label,unit_type:f.unit_type.trim(),request_key:key.current,...(unmanaged&&f.noManager?{confirm_no_manager:true}:{})};
   if(!confirmed){let seen;try{seen=await api.propertyMatches('unit',payload);}catch(reason){throw refusal(reason,t,isAr);}if(seen.length)return {matches:matchOptions(seen,isAr,t)};}
   let saved:Row;
   try{saved=await api.property('unit_save',confirmed?{...payload,duplicate_reason:f.reason.trim()}:payload);}catch(reason){
    if(codeOf(reason)==='possible_duplicate'){const seen=await api.propertyMatches('unit',payload).catch(():PropertyMatch[]=>[]);if(seen.length)return {matches:matchOptions(seen,isAr,t)};}
    throw refusal(reason,t,isAr);
   }
   if(!saved?.id)throw refusal(new Error('unconfirmed'),t,isAr);
   // The caller refreshes its own list first, so its re-check on submit finds the new record; a failed refresh does not undo the save.
   await Promise.resolve(onCreated?.(String(saved.id))).catch(()=>undefined);
   // A role that sees only its own or its team's units may add a unit it then cannot see: say so instead of an empty choice.
   const seen=await api.unit(String(saved.id)).then(()=>true,reason=>!/not_found|permission|not_allowed|42501/.test(String(reason instanceof Error?reason.message:reason)));
   if(!seen)throw new UserFacingError(t('أُضيفت الوحدة إلى «العقارات»، لكنها تتبع مسؤولاً آخر فلا يمكنك اختيارها هنا. اطلب من مسؤول المبنى المتابعة.','The unit was added to Properties, but it belongs to someone else in charge, so you cannot choose it here. Ask the building’s person in charge to continue.'));
   const building=buildingOptions.find(option=>option.value===f.building_id)?.label;
   return {value:String(saved.id),label,description:building};
  }}>
  <TextField label={t('رقم الوحدة','Unit number')} value={f.label} onChange={value=>change({label:value})} required maxLength={80} autoFocus validate={value=>value.trim()?undefined:t('اكتب رقم الوحدة.','Write the unit number.')}/>
  <SearchPicker noRecent label={t('المبنى','Building')} required value={f.building_id} options={buildingOptions} onChange={building_id=>change({building_id,noManager:false})} placeholder={buildingOptions.length?t('اختر المبنى','Choose the building'):t('لا توجد مبانٍ بعد','No buildings yet')} disabled={!buildingOptions.length}/>
  {tried&&!f.building_id&&<p className="standard-field__error" role="alert">{t('اختر المبنى.','Choose the building.')}</p>}
  {unmanaged&&<><p className="standard-quick-add__description">{t('لا أحد مسؤول عن هذا المبنى، فلن يرى الوحدة إلا من يرى كل الوحدات. يمكنك تعيين مسؤولها لاحقاً من «العقارات».','No one is in charge of this building, so only people who see every unit will see this one. You can set who is in charge later in Properties.')}</p>
   <Tick label={t('أؤكد إضافتها بلا مسؤول','I confirm adding it with nobody in charge')} checked={f.noManager} onChange={noManager=>change({noManager})}/>
   {tried&&!f.noManager&&<p className="standard-field__error" role="alert">{t('أكّد، أو اختر مبنى له مسؤول.','Confirm, or choose a building that has someone in charge.')}</p>}</>}
  <TextField label={t('النوع','Type')} value={f.unit_type} onChange={unit_type=>change({unit_type})} maxLength={40} optional placeholder={t('شقة، فيلا، مكتب…','Flat, villa, office…')}/>
 </QuickAddForm>;
}

/** A unit added to Properties from the field. `buildings` are the buildings the form may choose from. */
export function usePmUnitQuickAdd(options:{buildings:Row[];onCreated?:Created}):QuickAddConfig{
 const {t}=usePmText(),allowed=useHas('property','pm.properties.manage');
 const onCreated=useRef(options.onCreated);onCreated.current=options.onCreated;
 const buildings=options.buildings;
 return {
  addLabel:t('إضافة وحدة جديدة','Add new unit'),
  allowed,
  deniedReason:t('لم تجدها؟ يضيف الوحدات من لديه صلاحية «إضافة المباني والوحدات وتعديلها» في إدارة الأملاك؛ اطلبها من مدير الأدوار.','Can’t find it? Units are added by anyone with the “Add and edit buildings and units” permission in Property management; ask whoever manages roles.'),
  form:context=><UnitQuickForm context={context} buildings={buildings} onCreated={id=>onCreated.current?.(id)}/>,
 };
}

/** What was typed in the search box, split for the contract request's own new-owner boxes. */
export interface TypedOwner{name_ar:string;name_en:string;phone:string;id_number:string}
export function typedOwner(query:string):TypedOwner{
 const kind=typedKind(query),text=query.trim();
 return {name_ar:kind==='text'&&hasArabic(text)?text:'',name_en:kind==='text'&&!hasArabic(text)?text:'',phone:kind==='phone'?latin(text):'',id_number:kind==='number'?latin(text):''};
}

function NewOwnerInRequest({context,onUse}:{context:QuickAddContext;onUse:(typed:TypedOwner)=>void}){
 const {t,language}=usePmText();
 const BackIcon=language==='ar'?ArrowRight:ArrowLeft;
 return <section className="standard-quick-add" aria-label={t('مالك جديد في الطلب','New owner in the request')}>
  <Button tone="quiet" icon={<BackIcon/>} className="standard-quick-add__back" onClick={context.back}>{t('رجوع إلى نتائج البحث','Back to the search results')}</Button>
  <h3 className="standard-quick-add__title">{t('مالك جديد','New owner')}</h3>
  <p className="standard-quick-add__description">{t('يُكتب المالك الجديد داخل هذا الطلب، ولا يُضاف إلى «الأشخاص» إلا بعد اعتماد العقد. سيُنقل ما كتبته إلى خانات المالك الجديد لتكملها.','A new owner is written inside this request and is added to People only once the contract is approved. What you typed moves to the new owner’s boxes for you to complete.')}</p>
  <div className="standard-quick-add__actions">
   <Button autoFocus onClick={()=>onUse(typedOwner(context.query))}>{t(`كتابة «${context.query.trim()}» مالكاً جديداً`,`Write “${context.query.trim()}” as a new owner`)}</Button>
   <Button tone="quiet" onClick={context.back}>{t('إلغاء','Cancel')}</Button>
  </div>
 </section>;
}

/**
 * The contract request's owner field: a missing owner is not added to People here (the request's owner stays inside the
 * request until the contract is approved). The add line switches the request to «مالك جديد» with what was typed. No
 * record is created, so no create permission is involved: it follows the request editor's own permission.
 */
export function usePmRequestOwnerQuickAdd(onUse:(typed:TypedOwner)=>void):QuickAddConfig{
 const {t}=usePmText();
 const use=useRef(onUse);use.current=onUse;
 return {addLabel:t('كتابة مالك جديد','Write a new owner'),allowed:true,form:context=><NewOwnerInRequest context={context} onUse={typed=>use.current(typed)}/>};
}
