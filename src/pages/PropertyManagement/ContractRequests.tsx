/**
 * Contract requests (طلبات التعاقد; migration 20261205140000): an owner who is not in the system yet asks the office to
 * manage their property. One request holds the would-be owner, the buildings, the units, the agreement's terms, the
 * responsible employee and an assessment note; nothing reaches People or Properties until the Manager approves it.
 * Every save is a numbered version that goes to Legal by itself; after Legal clears the current version the signed copy
 * is uploaded, then the Manager approves (owner, buildings, units and an active agreement are created) or the owner
 * declines. The responsible employee then marks the management started from Today.
 *
 * Every write names the version the person read (expected_version) and a create carries a request key, so a repeat
 * after a dropped reply changes nothing twice; a failed reply is checked against a fresh read before it is reported.
 */
import {useContext,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {ArrowLeft,ArrowRight,RefreshCw} from 'lucide-react';
import {printContractVersion} from '@/lib/propertyManagement/contractDocument';
import {companyLogoUrl,useCompanyProfile,useCompanyStore} from '@/lib/companyProfile/client';
import {PmApiContext,requestKey,type Person,type PmHandoff,type Row} from '@/lib/propertyManagement/api';
import {HANDOFF_STATUS_WORDS,RECEIVER_OFF_WORDS,type Handoff} from '@/lib/handoffs/api';
import {FEE_BASIS,HISTORY_ACTIONS,LEGAL_OUTCOME,storedText,word} from '@/lib/propertyManagement/labels';
import {refusalCode} from '@/lib/parties/errors';
import {sar,percent} from '@/lib/commerce/format';
import {useHas} from '@/lib/access/useAccess';
import {useAppStore} from '@/stores/appStore';
import {Button} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {StatusChip,type StatusTone} from '@/components/ui/standard/Chips';
import {DataList,type DataSort} from './PmDataList';
import {PmTwoLines,usePmCards} from './pmRoom';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {FormRow,StandardForm,TextField,Tick,useStandardForm} from '@/components/ui/standard/Field';
import {FilePreview} from '@/components/ui/standard/FilePreview';
import {downloadFile,type StandardFile} from '@/components/ui/standard/files';
import {phone as phoneText} from '@/components/ui/standard/format';
import {icons} from '@/components/ui/standard/icons';
import {Num} from '@/components/ui/standard/Num';
import {Overlay} from '@/components/ui/standard/Overlay';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {SelectField} from '@/components/ui/standard/SelectField';
import {StepBar} from '@/components/ui/standard/StageBar';
import {ScreenState} from '@/components/ui/standard/States';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmMemoryDraft} from './designScope';
import {personText,riyadhToday,text,useAct,usePmLoad} from './parts';
import {PmCard,pmDay,pmMoment,usePmText} from './standardPm';
import {usePmRequestOwnerQuickAdd} from './pmQuickAdd';
import {PmFileBox,type PmUpload} from './PmFileBox';
import {AgreementTermsFields} from './AgreementTermsFields';
import {blankAgreementTerms,pmNumberText,pmScaled,pmValidNumber,type AgreementTerms} from './agreementDesign';
import {HandoffEvidenceTask} from './HandoffEvidenceTask';
import {PmPapersContext} from './papersDesign';
import {usePlaceOpen} from './placeLinks';
import {buildingName as pieceBuildingName} from './properties/pieces';

type Say=(ar:string,en:string)=>string;
type W=[string,string];
type Can=Record<string,boolean>;
type ListRow=Row&{id:string};

const STAGE:Record<string,W>={under_legal_review:['تحت مراجعة الشؤون القانونية','Under legal review'],awaiting_owner:['بانتظار اعتماد المالك','Awaiting owner approval'],approved:['معتمد','Approved'],owner_declined:['رفض المالك','Owner declined']};
const STEPS:W[]=[['تحت مراجعة الشؤون القانونية','Under legal review'],['بانتظار اعتماد المالك','Awaiting owner approval'],['معتمد','Approved']];
export const UNIT_STATE:Record<string,W>={leased:['مؤجرة','Leased'],vacant_ready:['شاغرة جاهزة','Vacant and ready'],needs_preparation:['تحتاج تجهيز','Needs preparation']};
const ID_TYPE:Record<string,W>={national_id:['هوية وطنية','National ID'],iqama:['إقامة','Iqama'],passport:['جواز سفر','Passport'],commercial_registration:['سجل تجاري','Commercial registration'],other:['أخرى','Other']};
const PAPER_KIND:Record<string,W>={contract:['عقد','Contract'],photo:['صورة','Photo'],document:['مستند','Document']};
const MISSING:Record<string,W>={owner_phone:['جوال المالك','The owner’s mobile number'],owner_identity:['هوية المالك','The owner’s identity'],unit_lease:['عقد الإيجار الحالي (الوحدة مؤجرة)','The current lease (the unit is leased)'],unit_ready:['تسجيلها جاهزة بعد استلام المفاتيح','Marking it ready once the keys are with the office']};

const say=(words:Record<string,W>,key:unknown,isAr:boolean)=>words[String(key)]?.[isAr?0:1]??'—';
const can=(row:Row|null|undefined):Can=>(row?.can??{}) as Can;
const list=(value:unknown)=>(Array.isArray(value)?value:[]) as Row[];
const dataOf=(row:Row)=>(row.data??{}) as Row;
const termsOf=(row:Row)=>(dataOf(row).terms??{}) as Row;
const day=(value:unknown)=>text(value).slice(0,10);
const isPhoto=(name:string)=>/\.(png|jpe?g|gif|webp|heic|heif|avif)$/i.test(name);
export function requestStageTone(stage:unknown):StatusTone{return stage==='approved'?'success':stage==='owner_declined'?'quiet':'sand';}
export function requestStageWord(row:Row,isAr:boolean){return say(STAGE,row.stage,isAr);}
function buildingName(b:Row,isAr:boolean){return (isAr?text(b.name_ar)||text(b.name_en):text(b.name_en)||text(b.name_ar))||'—';}
function areaLabel(c:Row,isAr:boolean){return isAr?text(c.label_ar)||text(c.label_en):text(c.label_en)||text(c.label_ar);}
function ownerName(row:Row,isAr:boolean){const o=(dataOf(row).owner??{}) as Row;return (isAr?text(o.name_ar)||text(o.name_en):text(o.name_en)||text(o.name_ar))||text(row.owner)||'—';}
/** The handoffs Legal holds or answered for one version of the request, newest first. */
function reviewsOf(row:Row,version:number){return (list(row.handoffs) as unknown as PmHandoff[]).filter(h=>Number(h.agreement_version??h.source_version)===version);}
function legalWords(h:PmHandoff|undefined,t:Say,isAr:boolean){
 if(!h)return t('لم تُرسل','Not sent');
 const notes=text(h.answer?.notes),conditions=text(h.answer?.conditions),reason=h.reason&&['withdrawn','refused'].includes(h.status)?storedText(h.reason,isAr):'';
 return [HANDOFF_STATUS_WORDS[h.status]?.[isAr?0:1]??'—',h.outcome?word(LEGAL_OUTCOME,h.outcome,isAr):'',conditions?t('الشروط','Conditions')+': '+conditions:'',notes?t('التعديلات المطلوبة','Changes asked for')+': '+notes:'',reason?t('السبب','Reason')+': '+reason:''].filter(Boolean).join(' · ');
}

/** A read shown in its five states, the last good read kept under a failed refresh (S2-S4). */
function RequestRead({read,children,noAccess}:{read:{data:unknown;error:string;retry:()=>Promise<void>};children:ReactNode;noAccess?:string}){
 const {t}=usePmText();
 return <>{!!read.data&&read.error&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة؛ أعد المحاولة.',' The last read is shown; try again.')} attempt={1} onRetry={read.retry}/>}
 <ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:noAccess??t('لا تتوفر صلاحية قراءة طلبات التعاقد.','Permission to read contract requests is unavailable.')}} failed={{message:read.error,onRetry:read.retry}}>{children}</ScreenState></>;
}

// ---------------------------------------------------------------- the list

/** The requests as the Agreements page lists them in its «Contract requests» view (L1, P10). */
export function ContractRequestList({rows,filtered,onOpen,limit,onLimitChange,sort,onSortChange,resetKey}:{rows:Row[];filtered:boolean;onOpen:(id:string)=>void;limit:number;onLimitChange:(limit:number)=>void;sort?:DataSort;onSortChange:(sort:DataSort)=>void;resetKey:string}){
 const {t,isAr,language}=usePmText(),cards=usePmCards();
 // A computer's page beside the side menu has no room for eight columns: the version stands under the number and the
 // buildings under the units, as second lines (P13.S5.1). Cards keep their own facts.
 return <div className="pm-room__fit"><DataList<ListRow> rows={rows.map(row=>({...row,id:String(row.id)}))} filtered={filtered} empty={{text:t('لا توجد طلبات تعاقد في هذا العرض.','There are no contract requests in this view.')}} limit={limit||50} onLimitChange={onLimitChange} sort={sort} onSortChange={onSortChange} resetKey={resetKey} onOpen={row=>onOpen(row.id)} columns={[
  {key:'number',label:t('الطلب','Request'),kind:'text',primary:true,phone:'title',render:row=>cards?text(row.number)||'—':<PmTwoLines second={row.version?t('النسخة','Version')+' '+String(row.version):''}>{text(row.number)||'—'}</PmTwoLines>},
  {key:'owner',label:t('المالك','Owner'),kind:'text',phone:'fact',value:row=>text(row.owner)||'—'},
  {key:'units',label:t('الوحدات','Units'),kind:'number',phone:'fact',...(cards?{}:{render:(row:Row)=><PmTwoLines second={t('المباني','Buildings')+': '+String(row.buildings??'—')}><bdi>{String(row.units??'—')}</bdi></PmTwoLines>})},
  {key:'starts_on',label:t('تبدأ','Starts'),kind:'date',phone:'fact',render:row=>pmDay(row.starts_on,language)},
  {key:'responsible',label:t('الموظف المسؤول','Responsible employee'),kind:'text',phone:'fact',value:row=>personText(row.responsible as Person|null,isAr)||'—'},
  {key:'stage',label:t('المرحلة','Stage'),kind:'status',phone:'chip',value:row=>({label:requestStageWord(row,isAr),tone:requestStageTone(row.stage)})}]}/></div>;
}

// ---------------------------------------------------------------- the editor

interface OwnerDraft{kind:string;name_ar:string;name_en:string;phone:string;email:string;id_type:string;id_number:string;birth_date:string}
interface BuildingDraft{key:string;mode:'new'|'registered';building_id:string;registered:Row|null;name_ar:string;name_en:string;building_number:string;city:string;district:string;address:string;areas:string;kept:Row[]}
interface UnitDraft{key:string;building_key:string;label:string;unit_number:string;floor:string;area:string;bedrooms:string;unit_type:string;state:string}
interface EditorDraft{base:number;ownerMode:'new'|'file';ownerParty:string;ownerLabel:string;owner:OwnerDraft;buildings:BuildingDraft[];units:UnitDraft[];starts_on:string;ends_on:string;terms:AgreementTerms;responsible:string;note:string;changeNote:string;contract:PmUpload|null;paper:PmUpload|null;requestKey:string;receipt:Row|null}

function editorDraft(request:Row|undefined,isAr:boolean):EditorDraft{
 const d:Row=request?dataOf(request):{},o=(d.owner??{}) as Row,terms=(d.terms??{}) as Row,blank=blankAgreementTerms();
 return {base:Number(request?.version??0),ownerMode:request?.owner_party_id?'file':'new',ownerParty:text(request?.owner_party_id),ownerLabel:text(request?.owner),
  owner:{kind:text(o.kind)||'person',name_ar:text(o.name_ar),name_en:text(o.name_en),phone:text(o.phone),email:text(o.email),id_type:text(o.id_type),id_number:text(o.id_number),birth_date:day(o.birth_date)},
  buildings:list(d.buildings).map(b=>text(b.building_id)?{key:text(b.key),mode:'registered' as const,building_id:text(b.building_id),registered:{name_ar:text(b.name_ar),name_en:text(b.name_en),building_number:text(b.building_number),city:text(b.city),district:text(b.district)},name_ar:'',name_en:'',building_number:'',city:'',district:'',address:'',areas:'',kept:[]}:{key:text(b.key),mode:'new' as const,building_id:'',registered:null,name_ar:text(b.name_ar),name_en:text(b.name_en),building_number:text(b.building_number),city:text(b.city),district:text(b.district),address:text(b.address),areas:list(b.common_areas).map(c=>areaLabel(c,isAr)).filter(Boolean).join('\n'),kept:list(b.common_areas)}),
  units:list(d.units).map(u=>({key:text(u.key),building_key:text(u.building_key),label:text(u.label),unit_number:text(u.unit_number),floor:text(u.floor),area:text(u.area),bedrooms:text(u.bedrooms),unit_type:text(u.unit_type),state:text(u.state)})),
  starts_on:day(terms.starts_on)||(request?'':riyadhToday()),ends_on:day(terms.ends_on),
  terms:request?{fee_basis:text(terms.fee_basis)||blank.fee_basis,fee_percent:text(terms.fee_percent),fee_fixed:text(terms.fee_fixed),vat_percent:text(terms.vat_percent),repair_limit:text(terms.repair_limit)||'0',reserve_amount:text(terms.reserve_amount)||'0',can_collect_rent:terms.can_collect_rent!==false,can_sign_leases:terms.can_sign_leases!==false,can_market:terms.can_market!==false}:blank,
  responsible:text(request?.responsible_user_id),note:text(d.note),changeNote:'',contract:null,paper:null,requestKey:requestKey(),receipt:null};
}
const nextKey=(prefix:string,taken:string[])=>{let n=taken.length+1;while(taken.includes(prefix+n))n++;return prefix+n;};
/** Shared facilities, one per line or separated by commas; a line that names a saved facility keeps it as it was. */
function commonAreas(b:BuildingDraft):Row[]{
 const used=new Set<string>(),out:Row[]=[];
 for(const line of b.areas.split(/[\n,،]+/).map(value=>value.trim()).filter(Boolean)){
  const kept=b.kept.find(c=>!used.has(text(c.key))&&(text(c.label_ar)===line||text(c.label_en)===line));
  if(kept){used.add(text(kept.key));out.push(kept);}else out.push({label_ar:line,label_en:line});
 }
 const keys=new Set(out.map(c=>text(c.key)).filter(Boolean));let n=0;
 return out.map(c=>{if(text(c.key))return c;let key='';do key='area_'+(++n);while(keys.has(key));keys.add(key);return {key,...c};});
}
function requestBody(f:EditorDraft):Row{
 const o=f.owner,clean=(value:string)=>value.trim()||undefined;
 const data:Row={
  ...(f.ownerMode==='new'?{owner:{kind:o.kind,name_ar:clean(o.name_ar),name_en:clean(o.name_en),phone:clean(o.phone),email:clean(o.email),id_type:o.id_type||undefined,id_number:clean(o.id_number),birth_date:o.birth_date||undefined}}:{}),
  // A registered building travels as its id; the database stores its registered name and address back (20261205140000).
  buildings:f.buildings.map(b=>b.mode==='registered'?{key:b.key,building_id:b.building_id}:({key:b.key,name_ar:clean(b.name_ar),name_en:clean(b.name_en),building_number:clean(b.building_number),city:clean(b.city),district:clean(b.district),address:clean(b.address),common_areas:commonAreas(b)})),
  units:f.units.map(u=>({key:u.key,building_key:u.building_key||undefined,label:u.label.trim(),unit_number:clean(u.unit_number),floor:clean(u.floor),area:clean(pmNumberText(u.area)),bedrooms:clean(pmNumberText(u.bedrooms)),unit_type:clean(u.unit_type),state:u.state})),
  terms:{...structuredClone(f.terms),starts_on:f.starts_on,ends_on:f.ends_on||null},note:f.note.trim()};
 return {data,owner_party_id:f.ownerMode==='file'?f.ownerParty:null,responsible_user_id:f.responsible||null,...(f.contract?{contract_file_id:f.contract.id}:{}),papers:f.paper?[{file_id:f.paper.id,kind:isPhoto(f.paper.name)?'photo':'document'}]:[]};
}
function draftProblem(f:EditorDraft,t:Say){
 if(f.ownerMode==='file'&&!f.ownerParty)return t('اختر المالك المسجل، أو اختر «مالك جديد» واكتب اسمه.','Choose the owner on file, or choose “New owner” and write their name.');
 if(!f.starts_on)return t('اختر تاريخ بدء الاتفاقية.','Choose the agreement’s start date.');
 if(f.ends_on&&f.ends_on<f.starts_on)return t('تاريخ الانتهاء قبل تاريخ البدء.','The end date is before the start date.');
 return '';
}

/** Choices the form asks for but a text box cannot hold: a new owner's identity type, each unit's state, each registered building. */
function choicesMissing(f:EditorDraft){return (f.ownerMode==='new'&&!ID_TYPE[f.owner.id_type])||f.units.some(u=>!UNIT_STATE[u.state])||f.buildings.some(b=>b.mode==='registered'&&!b.building_id);}
function draftBuildingName(b:BuildingDraft,isAr:boolean){const r=b.mode==='registered'?b.registered??{}:{name_ar:b.name_ar,name_en:b.name_en};return (isAr?text(r.name_ar)||text(r.name_en):text(r.name_en)||text(r.name_ar)).trim();}
/** A visible label over the choice buttons (P7.7), marked when required, with its error under it after a save (P7.4). */
function Choice({label,value,options,onChange,required=false,error}:{label:string;value:string;options:{value:string;label:string;disabled?:boolean}[];onChange:(value:string)=>void;required?:boolean;error?:string}){
 return <div className="standard-select-field" data-select-kind="choices"><span className="standard-select-field__label" aria-hidden="true">{label}{required&&<span aria-hidden="true"> *</span>}</span><ChoiceButtons label={label} value={value} options={options} onChange={onChange}/>{error&&<p className="standard-field__error" role="alert">{error}</p>}</div>;
}
function Part({title,remove,children}:{title:string;remove:ReactNode;children:ReactNode}){const id=useId();return <div className="pm-standard__card" role="group" aria-labelledby={id}><div className="pm-standard__head"><h3 id={id}>{title}</h3>{remove}</div><div className="pm-standard__form">{children}</div></div>;}

/**
 * Creates a request (its first version) or saves a new version of one (P3.7: a long task is a page). Both send the
 * version to Legal by themselves. Typing is kept as a private draft when the person goes back (L4.4).
 */
export function ContractRequestEditor({request,allowed,onClose,onSaved}:{request?:Row;allowed:()=>boolean;onClose:()=>void;onSaved:(id:string)=>void}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),id=text(request?.id),key=request?'edit:'+id:'create';
 const [f,set,clear]=usePmMemoryDraft<EditorDraft>('contract-request-editor:'+key,()=>editorDraft(request,isAr));
 const [query,setQuery]=useState(''),[message,setMessage]=useState(''),[observed,setObserved]=useState<Row|null>(null),[uploads,setUploads]=useState<Record<string,boolean>>({}),act=useAct(),once=useRef(false),completed=useRef(false);
 const owners=usePmLoad(client=>f.ownerMode==='file'&&query.length>=2?client.parties({q:query}):Promise.resolve({total:0,parties:[] as Row[],can:{}}),[query,f.ownerMode]);
 const staff=usePmLoad(client=>client.staff(),[]),[tried,setTried]=useState(false);
 // The company's registered buildings, read once the form first needs them (a «Registered building» choice).
 const [wantBuildings,setWantBuildings]=useState(()=>f.buildings.some(b=>b.mode==='registered')),registered=usePmLoad(client=>wantBuildings?client.portfolio({}):Promise.resolve(null),[wantBuildings]);
 const busy=act.busy,uploading=Object.values(uploads).some(Boolean),frozen=busy||!!f.receipt;
 const change=(patch:Partial<EditorDraft>)=>{if(!frozen)set(old=>({...old,...patch}));};
 const owner=(patch:Partial<OwnerDraft>)=>{if(!frozen)set(old=>({...old,owner:{...old.owner,...patch}}));};
 // Rule A: an owner missing from People is written into this request («مالك جديد») with what was typed; nothing is
 // added to People before the contract is approved.
 const ownerNameId=useId(),ownerNameEnId=useId();
 const ownerQuickAdd=usePmRequestOwnerQuickAdd(typed=>{
  if(frozen)return;
  set(old=>({...old,ownerMode:'new',owner:{...old.owner,...Object.fromEntries(Object.entries(typed).filter(([,value])=>value))}}));
  // Focus the box the typed text went to (the English name when a Latin name was typed).
  requestAnimationFrame(()=>document.getElementById(typed.name_en&&!typed.name_ar?ownerNameEnId:ownerNameId)?.focus());
 });
 const building=(index:number,patch:Partial<BuildingDraft>)=>{if(!frozen)set(old=>({...old,buildings:old.buildings.map((b,i)=>i===index?{...b,...patch}:b)}));};
 const unit=(index:number,patch:Partial<UnitDraft>)=>{if(!frozen)set(old=>({...old,units:old.units.map((u,i)=>i===index?{...u,...patch}:u)}));};
 const pending=(name:string)=>(value:boolean)=>setUploads(old=>old[name]===value?old:{...old,[name]:value});
 // A new version whose save has no reply is checked against the request: it is ours when it is the next version, by us, with our note.
 const mine=(current:Row)=>{const latest=list(current.versions)[0],actor=useAppStore.getState().currentUserId;return Number(current.version)===f.base+1&&!!latest&&Number(latest.version)===Number(current.version)&&text(latest.change_note).trim()===f.changeNote.trim()&&(latest.created_by as Person|null)?.id===actor;};
 const submit=async()=>{
  if(once.current||f.receipt||!allowed())return false;
  const fieldsReady=form.check();
  if(!fieldsReady||choicesMissing(f)){setTried(true);if(fieldsReady)setMessage(t('بقيت اختيارات مطلوبة؛ تجدها معلَّمة تحت مربعاتها.','Some required choices are missing; they are marked under their boxes.'));return false;}
  const problem=draftProblem(f,t);if(problem){setMessage(problem);return false;}
  once.current=true;setMessage('');
  try{
   const body=requestBody(f);let saved:Row|null=null;
   const ok=await act.act(async()=>{
    if(!request)return api.contractRequestAction('create',{request_key:f.requestKey,...body});
    try{return await api.contractRequestAction('edit',{id,expected_version:f.base,change_note:f.changeNote.trim(),...body});}
    catch(reason){
     if(refusalCode(reason)!=='stale')throw reason;
     const current=await api.contractRequest(id);
     if(mine(current))return {ok:true,id,version:current.version};
     setObserved(current);
     throw new UserFacingError(t('حفظ شخص آخر نسخة أحدث من هذا الطلب. راجعها أدناه؛ إدخالك ما زال هنا.','Someone saved a newer version of this request. Review it below; your entries are still here.'));
    }
   },value=>{saved=value as Row;});
   if(!ok||!saved)return false;
   const receipt:Row=saved;set(old=>({...old,receipt}));return true;
  }finally{once.current=false;}
 };
 const finish=()=>{if(!f.receipt||completed.current)return;completed.current=true;const saved=request?id:text(f.receipt.id);clear();onSaved(saved);};
 const staffOptions=[{value:'',label:t('يُحدد لاحقاً','Choose later')},...(staff.data??[]).map(p=>({value:p.id,label:personText(p,isAr)||'—'}))];
 const current=request?.responsible as Person|null|undefined;
 if(current?.id&&!staffOptions.some(o=>o.value===current.id))staffOptions.push({value:current.id,label:personText(current,isAr)||'—'});
 const buildingOptions=[{value:'',label:t('بلا مبنى','No building')},...f.buildings.map((b,i)=>({value:b.key,label:draftBuildingName(b,isAr)||t('مبنى','Building')+' '+(i+1)}))];
 const registeredRows=((registered.data?.buildings??[]) as Row[]);
 const registeredOptions=(own:BuildingDraft)=>registeredRows.filter(row=>String(row.id)===own.building_id||!f.buildings.some(b=>b.key!==own.key&&b.mode==='registered'&&b.building_id===String(row.id))).map(row=>({value:String(row.id),label:pieceBuildingName(row,isAr)||'—',description:[text(row.number),text(row.city),text(row.district)].filter(Boolean).join(' · ')||undefined}));
 const draftKey='contract-request:'+key;
 return <TaskPage title={request?t('نسخة جديدة من','New version of')+' '+text(request.number):t('طلب تعاقد جديد','New contract request')} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy}
  primary={{label:request?t('حفظ النسخة الجديدة','Save the new version'):t('إصدار العقد وإرساله للشؤون القانونية','Issue contract and send to Legal'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,
   disabledReason:f.receipt?undefined:!allowed()?t('تحتاج صلاحية إدارة طلبات التعاقد.','Contract request management permission is required.'):uploading?t('انتظر اكتمال رفع الملفات.','Wait for the files to finish uploading.'):undefined,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}>
 {act.error&&<RevealedFailureBanner message={act.error} attempt={act.attempt} onClose={act.clear} onRetry={async()=>{if(!await submit())throw new UserFacingError('');}}/>}
 {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 {observed&&<PmCard title={t('القراءة الحالية','Current read')}><p>{text(observed.number)} · {t('النسخة','Version')} <bdi>{text(observed.version)}</bdi></p>{!!text(list(observed.versions)[0]?.change_note)&&<p className="pm-standard__text">{t('ما الذي تغيّر','What changed')}: {text(list(observed.versions)[0]?.change_note)}</p>}
  <Button tone="secondary" disabled={frozen} onClick={()=>{change({base:Number(observed.version)});setObserved(null);setMessage('');act.clear();}}>{t('متابعة إدخالي على النسخة','Continue my entries on version')} <bdi>{text(observed.version)}</bdi></Button></PmCard>}
 {f.receipt?<p role="status">{request?t('حُفظت النسخة الجديدة وأُرسلت إلى الشؤون القانونية.','The new version is saved and sent to Legal.'):t('صدر الطلب','The request is issued')+' '}{!request&&<bdi>{text(f.receipt.number)}</bdi>}{!request&&t(' وأُرسل إلى الشؤون القانونية.',' and sent to Legal.')}</p>:<fieldset disabled={frozen} className="pm-standard__form">
 <p className="pm-standard__note">{request?t('يُحفظ ما تغيّر نسخةً جديدة برقمها، وتُرسل إلى الشؤون القانونية تلقائياً. لا يُضاف شيء إلى الأشخاص أو الأملاك قبل اعتماد العقد.','Your changes are saved as a new numbered version and sent to Legal by themselves. Nothing is added to People or Properties before the contract is approved.'):t('يُحفظ الطلب نسخةً أولى ويُرسل إلى الشؤون القانونية تلقائياً. لا يُضاف شيء إلى الأشخاص أو الأملاك قبل اعتماد العقد؛ ما لا تعرفه الآن يمكن إكماله لاحقاً.','The request is saved as version 1 and sent to Legal by itself. Nothing is added to People or Properties before the contract is approved; what you do not know yet can be completed later.')}</p>
 {request&&<TextField label={t('ما الذي تغيّر','What changed')} value={f.changeNote} onChange={changeNote=>change({changeNote})} required textarea rows={3} maxLength={1000}/>}
 <PmCard title={t('المالك','Owner')}>
  <Choice label={t('من المالك؟','Who is the owner?')} value={f.ownerMode} onChange={mode=>change({ownerMode:mode==='file'?'file':'new'})} options={[{value:'new',label:t('مالك جديد','New owner')},{value:'file',label:t('مالك مسجل','Owner on file')}]}/>
  {f.ownerMode==='file'?<><SearchPicker noRecent label={t('المالك المسجل في الأشخاص','The owner in People')} value={f.ownerParty} valueLabel={f.ownerLabel} onSearch={setQuery} onChange={(ownerParty,option)=>change({ownerParty,ownerLabel:option.label})} quickAdd={ownerQuickAdd} options={(owners.data?.parties??[]).map(row=>({value:String(row.id),label:text(row.name)||'—'}))} placeholder={t('ابحث بحرفين على الأقل','Search with at least two characters')}/>
   {owners.error&&<RevealedFailureBanner placement="in-place" message={owners.error} attempt={1} onRetry={owners.retry}/>}</>:<>
   <Choice label={t('النوع','Kind')} value={f.owner.kind} onChange={kind=>owner({kind})} options={[{value:'person',label:t('شخص','Person')},{value:'organisation',label:t('جهة','Organisation')}]}/>
   <FormRow><TextField id={ownerNameId} label={t('الاسم بالعربية','Name in Arabic')} value={f.owner.name_ar} onChange={name_ar=>owner({name_ar})} dir="rtl" maxLength={160} validate={value=>value.trim()||f.owner.name_en.trim()?undefined:t('اكتب اسم المالك بالعربية أو الإنجليزية.','Write the owner’s name in Arabic or English.')}/>
   <TextField id={ownerNameEnId} label={t('الاسم بالإنجليزية','Name in English')} value={f.owner.name_en} onChange={name_en=>owner({name_en})} dir="ltr" maxLength={160}/></FormRow>
   <FormRow><TextField label={t('الجوال','Mobile')} value={f.owner.phone} onChange={phone=>owner({phone})} type="tel" inputMode="tel" dir="ltr" maxLength={30}/>
   <TextField label={t('البريد','Email')} value={f.owner.email} onChange={email=>owner({email})} inputMode="email" dir="ltr" maxLength={200}/></FormRow>
   <Choice label={t('نوع الهوية','Identity type')} required value={f.owner.id_type} onChange={id_type=>owner({id_type})} options={Object.keys(ID_TYPE).map(value=>({value,label:say(ID_TYPE,value,isAr)}))} error={tried&&!ID_TYPE[f.owner.id_type]?t('اختر نوع هوية المالك.','Choose the owner’s identity type.'):undefined}/>
   <FormRow><TextField label={t('رقم الهوية','Identity number')} value={f.owner.id_number} onChange={id_number=>owner({id_number})} dir="ltr" maxLength={40} required validate={value=>value.trim().length>=4?undefined:t('اكتب رقم الهوية، أربعة أحرف على الأقل.','Write the identity number, at least four characters.')}/>
   <DatePicker label={t('تاريخ الميلاد (اختياري)','Date of birth (optional)')} value={f.owner.birth_date} onChange={birth_date=>owner({birth_date})} allowPast max={riyadhToday()} optional clearable/></FormRow></>}
 </PmCard>
 <PmCard title={t('المباني','Buildings')}>
  {!f.buildings.length&&<p className="pm-standard__note">{t('لا مباني بعد. أضف المبنى الذي يضم الوحدات، أو اترك الوحدات بلا مبنى.','No buildings yet. Add the building the units are in, or leave the units without one.')}</p>}
  {f.buildings.map((b,index)=><Part key={b.key} title={t('المبنى','Building')+' '+(index+1)} remove={<Button tone="quiet" icon={<icons.close/>} onClick={()=>{if(!frozen)set(old=>({...old,buildings:old.buildings.filter((_,i)=>i!==index),units:old.units.map(u=>u.building_key===b.key?{...u,building_key:''}:u)}));}}>{t('إزالة المبنى','Remove building')}</Button>}>
   <Choice label={t('نوع المبنى','Building kind')} value={b.mode} onChange={mode=>{building(index,{mode:mode==='registered'?'registered':'new'});if(mode==='registered')setWantBuildings(true);}} options={[{value:'new',label:t('مبنى جديد','New building')},{value:'registered',label:t('مبنى مسجّل','Registered building')}]}/>
   {b.mode==='registered'?<>
    {registered.error&&<RevealedFailureBanner placement="in-place" message={registered.error+' '+t('ما زال «مبنى جديد» متاحاً.','“New building” is still available.')} attempt={1} onRetry={registered.retry}/>}
    <SearchPicker noRecent label={t('المبنى المسجّل','Registered building')} value={b.building_id} valueLabel={draftBuildingName(b,isAr)||undefined} disabled={!registered.data} options={registeredOptions(b)} placeholder={registered.data?t('ابحث باسم المبنى أو رقمه','Search by building name or number'):registered.error?t('تعذرت قراءة المباني المسجّلة','The registered buildings could not be read'):t('جارٍ قراءة المباني المسجّلة…','Reading the registered buildings…')}
     onChange={building_id=>{const row=registeredRows.find(x=>String(x.id)===building_id);building(index,{building_id,registered:row?{name_ar:text(row.name),name_en:text(row.name_en),building_number:text(row.number),city:text(row.city),district:text(row.district)}:null});}}/>
    {tried&&!b.building_id&&<p className="standard-field__error" role="alert">{t('اختر المبنى المسجّل، أو اختر «مبنى جديد».','Choose the registered building, or choose “New building”.')}</p>}
    {b.building_id&&b.registered&&<p className="pm-standard__text">{draftBuildingName(b,isAr)||'—'}{text(b.registered.building_number)?<> · {t('رقم المبنى','Building number')} <bdi>{text(b.registered.building_number)}</bdi></>:null}{[text(b.registered.city),text(b.registered.district)].filter(Boolean).length?' · '+[text(b.registered.city),text(b.registered.district)].filter(Boolean).join(isAr?'، ':', '):''}</p>}
    <p className="pm-standard__note">{t('تُضاف وحدات هذا الطلب إلى المبنى المسجّل عند الاعتماد؛ لا يُنشأ مبنى جديد.','On approval this request’s units are added to the registered building; no new building is created.')}</p>
   </>:<>
   <FormRow><TextField label={t('اسم المبنى بالعربية','Building name in Arabic')} value={b.name_ar} onChange={name_ar=>building(index,{name_ar})} dir="rtl" maxLength={160} validate={value=>value.trim()||b.name_en.trim()?undefined:t('اكتب اسم المبنى بالعربية أو الإنجليزية.','Write the building’s name in Arabic or English.')}/>
   <TextField label={t('اسم المبنى بالإنجليزية','Building name in English')} value={b.name_en} onChange={name_en=>building(index,{name_en})} dir="ltr" maxLength={160}/></FormRow>
   <FormRow><TextField label={t('رقم المبنى','Building number')} value={b.building_number} onChange={building_number=>building(index,{building_number})} dir="ltr" maxLength={40}/><TextField label={t('المدينة','City')} value={b.city} onChange={city=>building(index,{city})} maxLength={80}/></FormRow>
   <FormRow><TextField label={t('الحي','District')} value={b.district} onChange={district=>building(index,{district})} maxLength={80}/><TextField label={t('العنوان','Address')} value={b.address} onChange={address=>building(index,{address})} maxLength={300}/></FormRow>
   <TextField textarea rows={3} label={t('المرافق المشتركة','Shared facilities')} hint={t('مرفق في كل سطر، أو افصل بينها بفواصل.','One per line, or separated by commas.')} value={b.areas} onChange={areas=>building(index,{areas})} maxLength={2000}/></>}
  </Part>)}
  <div className="pm-standard__actions"><Button tone="secondary" icon={<icons.plus/>} disabledReason={f.buildings.length>=20?t('يتسع الطلب لعشرين مبنى على الأكثر.','A request holds up to 20 buildings.'):undefined} onClick={()=>{if(!frozen)set(old=>({...old,buildings:[...old.buildings,{key:nextKey('b',old.buildings.map(b=>b.key)),mode:'new',building_id:'',registered:null,name_ar:'',name_en:'',building_number:'',city:'',district:'',address:'',areas:'',kept:[]}]}));}}>{t('إضافة مبنى','Add a building')}</Button></div>
 </PmCard>
 <PmCard title={t('الوحدات','Units')}>
  {!f.units.length&&<p className="pm-standard__note">{t('لا وحدات بعد. يمكن حفظ الطلب دونها، لكن اعتماد العقد يحتاج وحدة واحدة على الأقل.','No units yet. The request can be saved without them, but approving the contract needs at least one unit.')}</p>}
  {f.units.map((u,index)=><Part key={u.key} title={t('الوحدة','Unit')+' '+(index+1)+(u.label.trim()?' · '+u.label.trim():'')} remove={<Button tone="quiet" icon={<icons.close/>} onClick={()=>{if(!frozen)set(old=>({...old,units:old.units.filter((_,i)=>i!==index)}));}}>{t('إزالة الوحدة','Remove unit')}</Button>}>
   <FormRow><TextField label={t('اسم الوحدة','Unit name')} value={u.label} onChange={label=>unit(index,{label})} maxLength={80} required validate={value=>value.trim()?undefined:t('اكتب اسم الوحدة، مثل «شقة 1».','Write the unit’s name, such as “Flat 1”.')}/>
   <TextField label={t('رقم الوحدة','Unit number')} value={u.unit_number} onChange={unit_number=>unit(index,{unit_number})} dir="ltr" maxLength={40}/></FormRow>
   <SelectField label={t('المبنى','Building')} value={u.building_key} options={buildingOptions} onChange={building_key=>unit(index,{building_key})}/>
   <FormRow><TextField label={t('الدور','Floor')} value={u.floor} onChange={floor=>unit(index,{floor})} maxLength={20}/><TextField label={t('النوع','Type')} value={u.unit_type} onChange={unit_type=>unit(index,{unit_type})} maxLength={60}/></FormRow>
   <FormRow><TextField label={t('المساحة م²','Area m²')} value={u.area} onChange={area=>unit(index,{area})} inputMode="decimal" dir="ltr" validate={value=>!pmNumberText(value)||(pmValidNumber(value,2,9999999900n)&&(pmScaled(value,2)??0n)>0n)?undefined:t('اكتب مساحة أكبر من صفر بالأمتار المربعة.','Write an area above zero in square metres.')}/>
   <TextField label={t('غرف النوم','Bedrooms')} value={u.bedrooms} onChange={bedrooms=>unit(index,{bedrooms})} inputMode="numeric" dir="ltr" validate={value=>pmValidNumber(value,0,50n,true)?undefined:t('اكتب عدداً صحيحاً من 0 إلى 50.','Write a whole number from 0 to 50.')}/></FormRow>
   <Choice label={t('حالة الوحدة','Unit state')} required value={u.state} onChange={state=>unit(index,{state})} options={Object.keys(UNIT_STATE).map(value=>({value,label:say(UNIT_STATE,value,isAr)}))} error={tried&&!UNIT_STATE[u.state]?t('اختر حالة الوحدة: مؤجرة، أو شاغرة جاهزة، أو تحتاج تجهيز.','Choose the unit’s state: leased, vacant and ready, or needs preparation.'):undefined}/>
  </Part>)}
  <div className="pm-standard__actions"><Button tone="secondary" icon={<icons.plus/>} disabledReason={f.units.length>=200?t('يتسع الطلب لمئتي وحدة على الأكثر.','A request holds up to 200 units.'):undefined} onClick={()=>{if(!frozen)set(old=>({...old,units:[...old.units,{key:nextKey('u',old.units.map(u=>u.key)),building_key:old.buildings.length===1?old.buildings[0]?.key??'':'',label:'',unit_number:'',floor:'',area:'',bedrooms:'',unit_type:'',state:''}]}));}}>{t('إضافة وحدة','Add a unit')}</Button></div>
 </PmCard>
 <PmCard title={t('شروط الاتفاقية','Agreement terms')}>
  <FormRow keepTogether><DatePicker label={t('تبدأ','Starts')} value={f.starts_on} onChange={starts_on=>change({starts_on})} allowPast/><DatePicker label={t('تنتهي (اختياري)','Ends (optional)')} value={f.ends_on} onChange={ends_on=>change({ends_on})} min={f.starts_on||undefined} allowPast optional clearable/></FormRow>
  <AgreementTermsFields value={f.terms} onChange={patch=>change({terms:{...f.terms,...patch}})}/>
 </PmCard>
 <PmCard title={t('المسؤولية والتقييم','Responsibility and assessment')}>
  {staff.error&&<RevealedFailureBanner placement="in-place" message={staff.error} attempt={1} onRetry={staff.retry}/>}
  <SelectField label={t('الموظف المسؤول','Responsible employee')} value={f.responsible} options={staffOptions} onChange={responsible=>change({responsible})}/>
  <p className="pm-standard__note">{t('يدير الوحدات بعد الاعتماد، ويرى «جاهزية بدء الإدارة» في اليوم.','They manage the units after approval and see “Ready to start management” on Today.')}</p>
  <TextField label={t('ملاحظة التقييم','Assessment note')} value={f.note} onChange={note=>change({note})} textarea rows={4} maxLength={2000}/>
 </PmCard>
 <PmCard title={t('الأوراق','Papers')}>
  <PmFileBox draftKey={draftKey+':contract'} label={t('ملف العقد لهذه النسخة','Contract file for this version')} hint={t('ملف واحد اختياري؛ النسخة بلا ملف تظهر دون عقد مرفق.','One optional file; a version without one shows no attached contract.')} value={f.contract} onChange={contract=>change({contract})} onPending={pending('contract')} disabledReason={frozen?t('انتظر اكتمال الحفظ.','Wait for the save to finish.'):undefined}/>
  <PmFileBox draftKey={draftKey+':paper'} label={t('صورة أو مستند المعاينة','Inspection photo or document')} hint={t('ملف واحد اختياري من المعاينة.','One optional file from the inspection.')} value={f.paper} onChange={paper=>change({paper})} onPending={pending('paper')} disabledReason={frozen?t('انتظر اكتمال الحفظ.','Wait for the save to finish.'):undefined}/>
 </PmCard>
 </fieldset>}
 </StandardForm></TaskPage>;
}

// ---------------------------------------------------------------- short tasks

export type RequestTaskKind='withdraw'|'sign'|'decline'|'approve'|'start';
const TASK_TITLE:Record<RequestTaskKind,W>={withdraw:['سحب الإحالة','Withdraw'],sign:['رفع العقد الموقّع','Upload the signed copy'],decline:['رفض المالك','Owner declined'],approve:['اعتماد العقد','Approve contract'],start:['تسجيل بدء الإدارة','Mark management started']};

/**
 * One short decision on a request (P3.5, L5): withdraw from Legal, the signed copy, the owner's refusal, approval and
 * the start of management. A failed reply is read again before it is reported, so an action that went through is not
 * repeated and one that did not is safe to try again (the version the person read travels with it).
 */
export function RequestDecision({row,kind,handoff,onClose,onDone,onStale}:{row:Row;kind:RequestTaskKind;handoff?:string;onClose:()=>void;onDone:()=>void;onStale?:()=>void}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),id=String(row.id),title=t(...TASK_TITLE[kind]);
 const [f,set,clear]=usePmMemoryDraft('contract-request-action:'+id+':'+kind+':'+(handoff??''),()=>({reason:'',file:null as PmUpload|null,date:day(termsOf(row).starts_on)||day(row.starts_on),done:false}));
 const act=useAct(),once=useRef(false),finished=useRef(false),[uploading,setUploading]=useState(false),[message,setMessage]=useState(''),busy=act.busy,frozen=busy||f.done;
 const effect=(fresh:Row)=>{const me=useAppStore.getState().currentUserId,by=(key:string)=>(fresh[key] as Person|null)?.id===me;
  if(kind==='start')return !!fresh.started_at;
  if(kind==='approve')return fresh.status==='approved'&&by('approved_by');
  if(kind==='decline')return fresh.status==='owner_declined'&&by('declined_by')&&text(fresh.decline_reason).trim()===f.reason.trim();
  if(kind==='sign')return Number(fresh.signed_version)===Number(row.version)&&by('signed_by')&&day(fresh.responsibility_starts_on)===f.date;
  return list(fresh.handoffs).some(h=>h.id===handoff&&h.status==='withdrawn');};
 const submit=async()=>{
  if(once.current||f.done)return;
  if(!form.check())return;
  if(kind==='sign'&&!f.file){setMessage(t('أرفق النسخة الموقّعة من المالك.','Attach the copy the owner signed.'));return;}
  if(kind==='sign'&&!f.date){setMessage(t('اختر تاريخ بدء مسؤولية المكتب.','Choose the date the office takes responsibility.'));return;}
  once.current=true;setMessage('');
  try{
   const body:Row={id,...(kind==='start'||kind==='withdraw'?{}:{expected_version:row.version}),...(kind==='withdraw'?{handoff_id:handoff,reason:f.reason.trim()}:{}),...(kind==='decline'?{reason:f.reason.trim()}:{}),...(kind==='sign'?{file_id:f.file?.id,responsibility_starts_on:f.date}:{})};
   const ok=await act.act(async()=>{
    try{return await api.contractRequestAction(kind,body);}
    catch(reason){
     let fresh:Row;try{fresh=await api.contractRequest(id);}catch{throw reason;}
     if(effect(fresh))return {ok:true};
     if(refusalCode(reason)==='stale')onStale?.();
     throw reason;
    }
   });
   if(ok)set(old=>({...old,done:true}));
  }finally{once.current=false;}
 };
 const finish=()=>{if(!f.done||finished.current)return;finished.current=true;clear();onDone();};
 const units=Number(row.units??list(dataOf(row).units).length),listed=list(dataOf(row).buildings),registeredCount=listed.filter(b=>text(b.building_id)).length,buildings=listed.length?listed.length-registeredCount:Number(row.buildings??0),onFile=!!row.owner_party_id;
 const disabledReason=f.done?undefined:uploading?t('انتظر اكتمال رفع الملف.','Wait for the file to finish uploading.'):kind==='approve'&&!units?t('أضف وحدة واحدة على الأقل في نسخة جديدة أولاً.','Add at least one unit in a new version first.'):kind==='withdraw'&&!handoff?t('لا توجد إحالة لدى الشؤون القانونية الآن.','Nothing is with Legal now.'):undefined;
 return <Overlay open title={title} closeBlocked={busy} onClose={()=>{if(!busy){if(f.done)finish();else onClose();}}} primary={{label:title,tone:kind==='decline'?'danger':'main',busy,result:f.done?'saved':undefined,onResultEnd:finish,disabledReason,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}>
 {act.error&&<RevealedFailureBanner message={act.error} attempt={act.attempt} onClose={act.clear} onRetry={async()=>{await submit();}}/>}
 {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 <p>{text(row.number)} · {ownerName(row,isAr)}{kind!=='start'&&<> · {t('النسخة','Version')} <bdi>{text(row.version)}</bdi></>}</p>
 {kind==='withdraw'&&<p className="pm-standard__note">{t('تُسحب النسخة من الشؤون القانونية قبل أن تجيب، ويُحفظ السبب في السجل. يمكن إرسالها من جديد بعد ذلك.','Takes the version back from Legal before it answers; the reason is recorded. It can be sent again afterwards.')}</p>}
 {kind==='sign'&&<><p className="pm-standard__note">{t('ارفع نسخة العقد التي وقّعها المالك لهذه النسخة، واختر من أي يوم يتحمل المكتب مسؤولية العقار.','Upload the copy of this version the owner signed, and choose the day from which the office is responsible for the property.')}</p>
  <PmFileBox draftKey={'contract-request-sign:'+id+':'+text(row.version)} label={t('النسخة الموقّعة','Signed copy')} hint={t('ملف واحد مطلوب.','One file, required.')} value={f.file} onChange={file=>set(old=>({...old,file}))} onPending={setUploading} disabledReason={frozen?t('انتظر اكتمال الحفظ.','Wait for the save to finish.'):undefined}/>
  <DatePicker label={t('تاريخ بدء المسؤولية','Responsibility start date')} value={f.date} onChange={date=>{if(!frozen)set(old=>({...old,date}));}} allowPast/></>}
 {kind==='decline'&&<p className="pm-standard__note">{t('يُغلق الطلب ولا يُنشأ منه شيء، وتُسحب أي مراجعة ما زالت لدى الشؤون القانونية. لا يمكن التراجع عن ذلك.','Closes the request: nothing is created from it, and any review still with Legal is withdrawn. This cannot be undone.')}</p>}
 {kind==='approve'&&<><p>{t('يُنشأ عند الاعتماد:','Approving creates:')}</p><ul className="pm-standard__form">
  <li>{onFile?t('يُستخدم المالك المسجل','The owner on file is used')+': '+(text(row.owner)||'—'):t('المالك','The owner')+' '+ownerName(row,isAr)+' '+t('في الأشخاص','in People')}</li>
  <li><bdi>{buildings}</bdi> {t('مبنى جديد','new building(s)')}{registeredCount?<> · {t('وتُضاف الوحدات إلى','and units are added to')} <bdi>{registeredCount}</bdi> {t('مبنى مسجّل','registered building(s)')}</>:null}</li>
  <li><bdi>{units}</bdi> {t('وحدة بحالتها: مؤجرة أو شاغرة أو تحتاج تجهيز','unit(s), each with its state: leased, vacant or needing preparation')}</li>
  <li>{t('اتفاقية إدارة سارية','An active management agreement')} <bdi>{text(row.number)}</bdi> {t('تبدأ','starting')} {pmDay(termsOf(row).starts_on??row.starts_on,language)}{row.responsibility_starts_on?' · '+t('المسؤولية من','responsibility from')+' '+pmDay(row.responsibility_starts_on,language):''}</li></ul>
  <p className="pm-standard__note">{t('تنتقل العقود والنسخة الموقّعة إلى الاتفاقية، ويرى الموظف المسؤول «جاهزية بدء الإدارة». لا يمكن التراجع عن الاعتماد.','The contracts and the signed copy move to the agreement, and the responsible employee sees “Ready to start management”. Approval cannot be undone.')}</p></>}
 {kind==='start'&&<p className="pm-standard__note">{t('يُسجَّل أن المكتب بدأ إدارة هذا العقار فعلاً، فيختفي من «جاهزية بدء الإدارة».','Records that the office has actually started managing this property, so it leaves “Ready to start management”.')}</p>}
 {(kind==='withdraw'||kind==='decline')&&<TextField label={t('السبب','Reason')} value={f.reason} onChange={reason=>{if(!frozen)set(old=>({...old,reason}));}} required textarea maxLength={1000} disabled={frozen} validate={value=>value.trim().length>=3?undefined:t('اكتب السبب في ثلاثة أحرف على الأقل.','Write the reason in at least three characters.')}/>}
 {f.done&&<p role="status">{t('تم.','Done.')}</p>}
 </StandardForm></Overlay>;
}

// ---------------------------------------------------------------- the record

type PlanAction='edit'|'send'|'evidence'|'download'|RequestTaskKind;
interface Plan{title:string;why:string;notes?:string;main?:PlanAction;others:PlanAction[]}
const ACTION_LABEL:Record<PlanAction,W>={edit:['تعديل (نسخة جديدة)','Edit (new version)'],send:['إرسال إلى الشؤون القانونية','Send to Legal'],evidence:['سجّل ما تم خارج التطبيق','Record what happened outside the app'],download:['تنزيل العقد لإرساله للمالك','Download the contract for the owner'],...TASK_TITLE};

/** What the office checks before it starts managing an approved request; each tick saves at once (start_step). */
type StartStepKey='keys'|'inspection'|'leases'|'rent';
const START_STEPS:Array<{key:StartStepKey;label:W;section:string;link:W}>=[
 {key:'keys',label:['استلام المفاتيح','Keys received'],section:'properties',link:['افتح الأملاك','Open Properties']},
 {key:'inspection',label:['فحص الوحدات','Units inspected'],section:'properties',link:['افتح الأملاك','Open Properties']},
 {key:'leases',label:['إدخال عقود الإيجار الحالية','Current leases entered'],section:'leasing',link:['افتح التأجير','Open Leasing']},
 {key:'rent',label:['تجهيز التحصيل','Rent collection set up'],section:'rent',link:['افتح التحصيل','Open Collections']}];
export function startStepsDone(steps:unknown){const done=(steps&&typeof steps==='object'?steps:{}) as Record<string,unknown>;return START_STEPS.filter(step=>done[step.key]===true).length;}
function StartStepsText({done}:{done:number}){const {t}=usePmText();return <>{t('تمت','Done:')} <Num>{done}</Num> {t('من','of')} <Num>{START_STEPS.length}</Num></>;}

/** L2.2: the one thing to do next on the request, why, and every other action the person may take on it. */
export function requestPlan(row:Row,t:Say,isAr:boolean,language:'ar'|'en',evidence=false):Plan{
 const c=can(row),v=text(row.version),legal=text(row.legal),stage=text(row.stage),allow=(...keys:PlanAction[])=>keys.filter(key=>key==='evidence'?evidence:!!c[key]);
 if(stage==='owner_declined')return {title:t('رفض المالك التعاقد','The owner declined'),why:t('السبب','Reason')+': '+(text(row.decline_reason)||'—')+(row.declined_at?' · '+pmMoment(row.declined_at,language):'')+(row.declined_by?' · '+personText(row.declined_by as Person,isAr):''),others:[]};
 if(stage==='approved'){
  if(row.started_at)return {title:t('بدأت الإدارة','Management started'),why:t('سُجّل بدء الإدارة','Management was marked started')+' '+pmMoment(row.started_at,language)+'.',others:[]};
  const done=startStepsDone(row.start_steps);
  return {title:t('جاهز لبدء الإدارة','Ready to start management'),why:t('اعتُمد العقد وأُنشئ المالك والمباني والوحدات واتفاقية إدارة سارية. يسجّل الموظف المسؤول بدء الإدارة حين يبدأ المكتب العمل فعلاً.','The contract is approved: the owner, the buildings, the units and an active management agreement were created. The responsible employee marks the management started when the office actually starts.')+' '+t('خطوات البدء: تمت','Start steps: done')+' '+done+' '+t('من','of')+' '+START_STEPS.length+'.',main:c.start?'start':undefined,others:[]};
 }
 if(stage==='awaiting_owner'){
  const others=allow('edit','decline');
  // The officer's step before the signature: the contract of the cleared version goes to the owner (read only, for anyone who sees the request).
  if(!row.signed)return {title:c.sign?t('ارفع العقد الموقّع من المالك','Upload the owner’s signed copy'):t('بانتظار النسخة الموقّعة','Waiting for the signed copy'),why:t('أجازت الشؤون القانونية النسخة','Legal cleared version')+' '+v+t('. نزّل العقد وأرسله للمالك، ثم يُرفع العقد الذي وقّعه مع تاريخ بدء مسؤولية المكتب.','. Download the contract and send it to the owner; then the copy they signed is uploaded with the date the office takes responsibility.'),main:c.sign?'sign':undefined,others:['download',...others]};
  if(legal==='recorder')return {title:t('يعتمده شخص آخر','Someone else approves it'),why:t('سجّلتَ رد الشؤون القانونية خارج التطبيق، فيعتمد العقد شخص آخر.','You recorded Legal’s answer outside the app, so someone else approves the contract.'),others};
  if(!c.approve)return {title:t('بانتظار اعتماد المدير','Waiting for the manager to approve'),why:t('رُفعت النسخة الموقّعة. يعتمد العقد من يملك صلاحية اعتماد الاتفاقيات، وعادةً المدير.','The signed copy is uploaded. Someone allowed to approve agreements approves the contract, usually the manager.'),others};
  return {title:t('اعتمد العقد','Approve the contract'),why:t('أجازت الشؤون القانونية النسخة','Legal cleared version')+' '+v+t(' ورُفعت نسختها الموقّعة. الاعتماد ينشئ المالك والمباني والوحدات واتفاقية إدارة سارية.',' and its signed copy is uploaded. Approving creates the owner, the buildings, the units and an active management agreement.'),main:'approve',others};
 }
 const latest=reviewsOf(row,Number(row.version))[0];
 if(legal==='open')return {title:t('بانتظار رد الشؤون القانونية على النسخة','Waiting for Legal’s answer on version')+' '+v,why:row.receiver_on===false?RECEIVER_OFF_WORDS[isAr?0:1]:t('تجيب الشؤون القانونية من مساحتها. يمكنك حتى ذلك حفظ نسخة جديدة، أو سحب الإحالة، أو تسجيل رفض المالك.','Legal answers in its own workspace. Meanwhile you can save a new version, withdraw it, or record that the owner declined.'),others:allow('evidence','edit','withdraw','decline')};
 if(legal==='changes_required')return {title:t('عدّل الطلب كما طلبت الشؤون القانونية','Make the changes Legal asked for'),why:t('احفظ نسخة جديدة؛ تُرسل إلى الشؤون القانونية تلقائياً.','Save a new version; it goes to Legal by itself.'),notes:text(latest?.answer?.notes),main:c.edit?'edit':undefined,others:allow('decline')};
 const why=legal==='refused'?t('رفضت الشؤون القانونية استلام المراجعة؛ أرسلها من جديد.','Legal refused to take the review on; send it again.'):legal==='stale'?t('آخر رد للشؤون القانونية كان على نسخة أقدم؛ أرسل النسخة الحالية.','Legal’s last answer was on an older version; send the current version.'):t('هذه النسخة ليست لدى الشؤون القانونية: سُحبت أو لم تصلها.','This version is not with Legal: it was withdrawn or never reached it.');
 return {title:t('أرسل النسخة','Send version')+' '+v+' '+t('إلى الشؤون القانونية','to Legal'),why,notes:legal==='refused'&&latest?.reason?storedText(latest.reason,isAr):undefined,main:c.send?'send':undefined,others:allow('edit','decline')};
}
function stepOf(row:Row,t:Say):{current:number;caption?:string}{
 const stage=text(row.stage),legal=text(row.legal);
 if(stage==='approved')return {current:2,caption:row.started_at?t('بدأت الإدارة','Management started'):t('لم تبدأ الإدارة بعد','Management not started yet')};
 if(stage==='awaiting_owner')return {current:1,caption:row.signed?t('رُفعت النسخة الموقّعة','Signed copy uploaded'):t('بانتظار النسخة الموقّعة','Waiting for the signed copy')};
 return {current:0,caption:legal==='open'?t('بانتظار الرد','Waiting for the answer'):legal==='changes_required'?t('طُلبت تعديلات','Changes asked for'):t('تحتاج إرسالاً','Needs sending')};
}
function useRecordLists(){const [state,setState]=useState<Record<string,{limit:number;sort?:DataSort}>>({});return (key:string)=>({limit:state[key]?.limit??50,sort:state[key]?.sort,onLimitChange:(limit:number)=>setState(old=>({...old,[key]:{...old[key],limit}})),onSortChange:(sort:DataSort)=>setState(old=>({...old,[key]:{limit:old[key]?.limit??50,sort}}))});}

function SectionLink({section,label}:{section:string;label:string}){const {isAr}=usePmText(),Arrow=isAr?ArrowLeft:ArrowRight;return <Link className="standard-button standard-button--quiet" to={'/property-management/'+section}><span className="standard-button__content"><span>{label}</span><Arrow size={20} aria-hidden="true"/></span></Link>;}
/** One start step: the tick saves at once (P3.1: it can be unticked), shows «Saved» for a moment, and a failure stays under it. */
function StartStep({id,step,done,allowed,description,onSaved}:{id:string;step:(typeof START_STEPS)[number];done:boolean;allowed:boolean;description?:string;onSaved:(steps:Row)=>void}){
 const {t}=usePmText(),api=useContext(PmApiContext),act=useAct(),[pending,setPending]=useState<boolean|null>(null),intent=useRef(done);
 const save=async(next:boolean)=>{intent.current=next;setPending(next);try{await act.act(()=>api.contractRequestAction('start_step',{id,step:step.key,done:next}),value=>onSaved(((value as Row|null)?.start_steps??{}) as Row));}finally{setPending(null);}};
 return <div className="pm-standard__form" data-standard-row={'start-'+step.key}>
  <Tick label={t(...step.label)} description={description} checked={pending??done} disabled={!allowed||act.busy} onChange={next=>{void save(next);}}/>
  <div className="pm-standard__actions"><SectionLink section={step.section} label={t(...step.link)}/>{act.busy?<span role="status">{t('جارٍ الحفظ…','Saving…')}</span>:act.saved?<span role="status">{t('حُفظ','Saved')}</span>:null}</div>
  {act.error&&<RevealedFailureBanner message={act.error+' '+t('بقيت الخطوة كما كانت.','The step stays as it was.')} attempt={act.attempt} onClose={act.clear} onRetry={async()=>{await save(intent.current);}}/>}
 </div>;
}
/** The four start steps of an approved request, on its record; «Mark management started» never waits for them. */
function StartChecklist({row,onSaved}:{row:Row;onSaved:(steps:Row)=>void}){
 const {t,isAr}=usePmText(),allowed=!!can(row).start,steps=(row.start_steps&&typeof row.start_steps==='object'?row.start_steps:{}) as Record<string,unknown>;
 const leased=list((row.result as Row|null)?.missing).filter(item=>item.item==='unit_lease').map(item=>text(item.label)).filter(Boolean);
 return <div className="pm-standard__form" role="group" aria-label={t('خطوات بدء الإدارة','Start steps')}>
  <p>{t('خطوات بدء الإدارة','Start steps')} · <StartStepsText done={startStepsDone(steps)}/></p>
  {!allowed&&<p className="pm-standard__note">{t('يضع هذه العلامات الموظف المسؤول أو مسؤول التعاقد.','The responsible employee or a contracts officer ticks these steps.')}</p>}
  {START_STEPS.map(step=><StartStep key={step.key} id={String(row.id)} step={step} done={steps[step.key]===true} allowed={allowed} onSaved={onSaved}
   description={step.key==='leases'?leased.length?t('الوحدات المؤجرة','Leased units')+': '+leased.join(isAr?'، ':', '):t('لا وحدات مؤجرة في هذا الطلب.','No leased units in this request.'):undefined}/>)}
 </div>;
}
/** Today's «2 من 4»: from the row when the list carries the steps, otherwise from the request itself. */
function StartProgress({row}:{row:Row}){
 const listed=row.start_steps&&typeof row.start_steps==='object',read=usePmLoad(client=>listed?Promise.resolve(null):client.contractRequest(String(row.id)),[row.id,listed]);
 if(listed)return <StartStepsText done={startStepsDone(row.start_steps)}/>;
 return read.data?<StartStepsText done={startStepsDone(read.data.start_steps)}/>:<>—</>;
}

/** The request's record (L2): who and what it is, the next step, then the owner, property, terms, versions and papers. */
export function ContractRequestRecord({id,onClose,onChanged,onOpenAgreement}:{id:string;onClose:()=>void;onChanged:()=>void;onOpenAgreement?:(id:string)=>void}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),files=useContext(PmPapersContext),lists=useRecordLists();
 const read=usePmLoad(client=>client.contractRequest(id),[id]),canHistory=useHas('property','pm.history.view'),history=usePmLoad(client=>canHistory?client.history('contract_request',id):Promise.resolve([] as Row[]),[id,canHistory]);
 const [task,setTask]=useState<{kind:RequestTaskKind;handoff?:string}|null>(null),[editing,setEditing]=useState(false),[evidence,setEvidence]=useState<Handoff|null>(null),[preview,setPreview]=useState<StandardFile|null>(null),send=useAct();
 // The contract prints the office's standard clauses; without a settings read it prints the marked placeholder.
 const settings=usePmLoad(client=>client.settings(),[]),profile=useCompanyProfile(),company=useCompanyStore(s=>s.status),[printFailure,setPrintFailure]=useState<{where:'next'|'versions';message:string;attempt:number}|null>(null);
 const row=read.data,live=row?(list(row.handoffs) as unknown as PmHandoff[]).find(h=>['open','accepted'].includes(h.status)):undefined;
 const outside=usePmLoad(client=>live&&live.visible&&row?.receiver_on===false?client.handoff(live.id):Promise.resolve(null),[live?.id,live?.status,live?.visible,row?.receiver_on]);
 const refresh=()=>{void read.reload();void history.reload();};
 const changed=()=>{setTask(null);setEditing(false);setEvidence(null);refresh();onChanged();};
 if(editing&&row)return <ContractRequestEditor request={row} allowed={()=>!!can(read.data??row).edit} onClose={()=>setEditing(false)} onSaved={changed}/>;
 if(evidence)return <HandoffEvidenceTask handoff={evidence} onClose={()=>setEvidence(null)} onSaved={changed}/>;
 const plan=row?requestPlan(row,t,isAr,language,!!outside.data?.can.record_evidence):null;
 const sendNow=async()=>{if(!row)return;const version=row.version;await send.act(async()=>{try{return await api.contractRequestAction('send',{id,expected_version:version});}catch(reason){let fresh:Row;try{fresh=await api.contractRequest(id);}catch{throw reason;}if(fresh.legal==='open'&&Number(fresh.version)===Number(version))return {ok:true};throw reason;}},()=>{refresh();onChanged();});};
 const preparing=!settings.data&&!settings.error||company==='idle'||company==='loading';
 // The print window opens inside the click itself (a pop-up blocker allows nothing later), so the clauses and the company are read beforehand.
 const printVersion=(version:Row,where:'next'|'versions')=>{
  if(!row)return;
  const fail=(message:string)=>setPrintFailure(old=>({where,message,attempt:(old?.attempt??0)+1}));
  // A row's action is the list's compact button (a busy one would not fit the column), so a click while the clauses and
  // company details are still read says so instead of printing a half-made contract.
  if(preparing){fail(t('ما زال العقد يُجهَّز؛ أعد المحاولة بعد لحظة.','The contract is still being prepared; try again in a moment.'));return;}
  if(company==='error'){void useCompanyStore.getState().load();fail(t('تعذرت قراءة بيانات الشركة، فلم يُجهَّز العقد. أعد المحاولة.','The company details could not be read, so the contract was not prepared. Try again.'));return;}
  if(!printContractVersion({request:row,version,clauses:text(settings.data?.contract_clauses),profile,logoUrl:companyLogoUrl(profile)}))fail(t('منع المتصفح فتح نافذة العقد. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.','The browser blocked the contract window. Allow pop-ups for this site, then try again.'));
  else setPrintFailure(null);
 };
 const currentVersion=()=>row?list(row.versions).find(version=>Number(version.version)===Number(row.version))??{version:row.version,data:row.data,owner_party_id:row.owner_party_id}:{};
 const run=(action:PlanAction)=>{if(action==='edit')setEditing(true);else if(action==='send')void sendNow();else if(action==='download')printVersion(currentVersion(),'next');else if(action==='evidence'){if(outside.data)setEvidence(outside.data);}else setTask({kind:action,handoff:action==='withdraw'?live?.id:undefined});};
 const printBanner=(where:'next'|'versions')=>printFailure?.where===where?<RevealedFailureBanner message={printFailure.message} attempt={printFailure.attempt} onClose={()=>setPrintFailure(null)}/>:null;
 const label=(action:PlanAction)=>t(...ACTION_LABEL[action]);
 const primary=plan?.main?{label:label(plan.main),busy:plan.main==='send'&&send.busy,onClick:()=>{if(plan.main)run(plan.main);}}:undefined;
 const open=(file:{id:string;name:string})=>setPreview({id:file.id,name:file.name,status:'done'});
 const d:Row=row?dataOf(row):{},o=(d.owner??{}) as Row,terms=(d.terms??{}) as Row,buildings=list(d.buildings),missing=list((row?.result as Row|null)?.missing),agreement=row?.agreement as {id:string;number:string}|null|undefined;
 const facts=(pairs:Array<[string,ReactNode]>)=><dl className="pm-standard__grid">{pairs.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
 const yes=(value:unknown)=>value===false?t('لا','No'):t('نعم','Yes');
 return <TaskPage title={row?text(row.number):t('طلب التعاقد','Contract request')} onClose={onClose} primary={primary}>
 <div className="pm-standard"><RequestRead read={read} noAccess={t('لا تتوفر صلاحية قراءة هذا الطلب.','Permission to read this request is unavailable.')}>{row&&plan&&<>
 {send.error&&<RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={sendNow}/>}
 <PmCard title={t('تفاصيل طلب التعاقد','Contract request details')} actions={<Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading} onClick={refresh}>{t('تحديث','Refresh')}</Button>}>
  <p className="pm-standard__identity"><StatusChip tone={requestStageTone(row.stage)}>{requestStageWord(row,isAr)}</StatusChip><span>{ownerName(row,isAr)}</span><span>{t('النسخة','Version')} <bdi>{text(row.version)}</bdi></span></p>
  {row.stage!=='owner_declined'&&<StepBar label={t('مراحل طلب التعاقد','Contract request stages')} steps={STEPS.map(step=>t(...step))} {...stepOf(row,t)}/>}
  {facts([[t('المالك','Owner'),ownerName(row,isAr)],[t('المباني','Buildings'),<Num>{text(row.buildings)||String(buildings.length)}</Num>],[t('الوحدات','Units'),<Num>{text(row.units)||String(list(d.units).length)}</Num>],[t('تبدأ','Starts'),pmDay(terms.starts_on??row.starts_on,language)],[t('الموظف المسؤول','Responsible employee'),personText(row.responsible as Person|null,isAr)||t('لم يُحدد','Not chosen')],...(row.responsibility_starts_on?[[t('بدء المسؤولية','Responsibility starts'),pmDay(row.responsibility_starts_on,language)] as [string,ReactNode]]:[])])}
 </PmCard>
 <section className="pm-standard__card pm-standard__card--next" aria-labelledby={'pm-request-next-'+id}><div className="pm-standard__head"><h2 id={'pm-request-next-'+id}>{t('الخطوة التالية','Next step')}</h2></div>
  <p className="pm-standard__next-title">{plan.title}</p><p className="pm-standard__next-why">{plan.why}</p>
  {!!plan.notes&&<p className="pm-standard__text">{text(row.legal)==='refused'?t('السبب','Reason'):t('ما طلبته الشؤون القانونية','What Legal asked for')}: {plan.notes}</p>}
  {row.stage==='approved'&&agreement?.id&&<p>{t('الاتفاقية','Agreement')}: {onOpenAgreement?<Button tone="quiet" onClick={()=>onOpenAgreement(agreement.id)}>{t('فتح الاتفاقية','Open agreement')} <bdi>{agreement.number}</bdi></Button>:<bdi>{agreement.number}</bdi>}</p>}
  {row.stage==='approved'&&missing.length>0&&<><p>{t('أدخلها لاحقاً (يدوياً أو بالاستيراد):','Enter later (manually or by import):')}</p><ul className="pm-standard__form">{missing.map((item,index)=><li key={index}>{item.label?<><bdi>{text(item.label)}</bdi>: </>:null}{say(MISSING,item.item,isAr)}</li>)}</ul></>}
  {row.stage==='approved'&&!row.started_at&&<StartChecklist row={row} onSaved={steps=>{read.setData({...row,start_steps:steps});void history.reload();}}/>}
  {printBanner('next')}
  {plan.others.length>0&&<div className="pm-standard__actions">{plan.others.map(action=><Button key={action} tone="secondary" busy={action==='send'&&send.busy||action==='download'&&preparing} onClick={()=>run(action)}>{label(action)}</Button>)}</div>}
 </section>
 <PmCard title={t('المالك','Owner')}>{row.owner_party_id&&!text(o.name_ar)&&!text(o.name_en)?<p>{t('مالك مسجل في الأشخاص','Owner on file in People')}: {text(row.owner)||'—'}</p>:facts([
  [t('الاسم بالعربية','Name in Arabic'),text(o.name_ar)||'—'],[t('الاسم بالإنجليزية','Name in English'),text(o.name_en)||'—'],[t('النوع','Kind'),o.kind==='organisation'?t('جهة','Organisation'):t('شخص','Person')],
  [t('الجوال','Mobile'),o.phone?<bdi>{phoneText(text(o.phone))}</bdi>:'—'],[t('البريد','Email'),o.email?<bdi>{text(o.email)}</bdi>:'—'],
  [t('الهوية','Identity'),o.id_type?<>{say(ID_TYPE,o.id_type,isAr)} <bdi>{text(o.id_number)}</bdi></>:'—'],[t('تاريخ الميلاد','Date of birth'),o.birth_date?pmDay(o.birth_date,language):'—']])}
  {!!text(d.note)&&<p className="pm-standard__text">{t('ملاحظة التقييم','Assessment note')}: {text(d.note)}</p>}</PmCard>
 <PmCard title={t('المباني والوحدات','Buildings and units')}>
  <DataList<ListRow> {...lists('buildings')} rows={buildings.map((b,index)=>({...b,id:text(b.key)||String(index)}))} empty={{text:t('لا مباني في هذه النسخة.','No buildings in this version.')}} columns={[
   {key:'name',label:t('المبنى','Building'),kind:'text',primary:true,phone:'title',value:b=>buildingName(b,isAr)},
   {key:'building_number',label:t('رقم المبنى','Building number'),kind:'text',phone:'fact',value:b=>text(b.building_number)||'—'},
   {key:'kind',label:t('النوع','Kind'),kind:'text',phone:'fact',value:b=>text(b.building_id)?t('مبنى مسجّل','Registered building'):t('مبنى جديد','New building')},
   {key:'place',label:t('المكان','Place'),kind:'text',phone:'fact',value:b=>[text(b.city),text(b.district),text(b.address)].filter(Boolean).join(isAr?'، ':', ')||'—'},
   {key:'areas',label:t('المرافق المشتركة','Shared facilities'),kind:'text',phone:'fact',value:b=>list(b.common_areas).map(c=>areaLabel(c,isAr)).filter(Boolean).join(isAr?'، ':', ')||'—'}]}/>
  <DataList<ListRow> {...lists('units')} rows={list(d.units).map((u,index)=>({...u,id:text(u.key)||String(index)}))} empty={{text:t('لا وحدات في هذه النسخة؛ يحتاج الاعتماد وحدة واحدة على الأقل.','No units in this version; approval needs at least one.')}} columns={[
   {key:'label',label:t('الوحدة','Unit'),kind:'text',primary:true,phone:'title',value:u=>text(u.label)||'—'},
   {key:'building',label:t('المبنى','Building'),kind:'text',phone:'fact',value:u=>{const b=buildings.find(x=>x.key===u.building_key);return b?buildingName(b,isAr):t('بلا مبنى','No building');}},
   {key:'unit_number',label:t('رقم الوحدة','Unit number'),kind:'text',phone:false,value:u=>text(u.unit_number)||'—'},
   {key:'floor',label:t('الدور','Floor'),kind:'text',phone:'fact',value:u=>text(u.floor)||'—'},
   {key:'area',label:t('المساحة م²','Area m²'),kind:'number',phone:'fact'},
   {key:'bedrooms',label:t('غرف النوم','Bedrooms'),kind:'number',phone:false},
   {key:'unit_type',label:t('النوع','Type'),kind:'text',phone:false,value:u=>text(u.unit_type)||'—'},
   {key:'state',label:t('الحالة','State'),kind:'status',phone:'chip',value:u=>({label:say(UNIT_STATE,u.state,isAr),tone:u.state==='vacant_ready'?'success':'sand'})}]}/>
 </PmCard>
 <PmCard title={t('شروط الاتفاقية','Agreement terms')}>{facts([
  [t('تبدأ','Starts'),pmDay(terms.starts_on,language)],[t('تنتهي','Ends'),terms.ends_on?pmDay(terms.ends_on,language):t('مفتوحة','Open-ended')],
  [t('طريقة الأتعاب','Fee basis'),word(FEE_BASIS,text(terms.fee_basis),isAr)],
  [t('الأتعاب','Fee'),terms.fee_basis==='percent_of_collected'?percent(terms.fee_percent,isAr):terms.fee_basis==='fixed_monthly'?sar(terms.fee_fixed,isAr):word(FEE_BASIS,'none',isAr)],
  [t('الضريبة','VAT'),terms.vat_percent===null||terms.vat_percent===undefined||terms.vat_percent===''?t('غير محددة','Not set'):percent(terms.vat_percent,isAr)],
  [t('حد الصيانة','Repair limit'),sar(terms.repair_limit??0,isAr)],[t('المحتجز','Reserve'),sar(terms.reserve_amount??0,isAr)],
  [t('تحصيل الإيجار','Collect rent'),yes(terms.can_collect_rent)],[t('توقيع العقود','Sign leases'),yes(terms.can_sign_leases)],[t('التسويق','Market units'),yes(terms.can_market)]])}</PmCard>
 <PmCard title={t('النسخ','Versions')}>
  {printBanner('versions')}
  <DataList<ListRow> {...lists('versions')} rows={list(row.versions).map(version=>({...version,id:text(version.version)}))} empty={{text:t('لا نسخ في هذه القراءة.','No versions in this read.')}} columns={[
   {key:'version',label:t('النسخة','Version'),kind:'text',primary:true,phone:'title',value:version=>t('النسخة','Version')+' '+text(version.version)},
   {key:'change_note',label:t('ما الذي تغيّر','What changed'),kind:'text',phone:'fact',value:version=>text(version.change_note)||(Number(version.version)===1?t('النسخة الأولى','First version'):'—')},
   {key:'created_at',label:t('حُفظت','Saved'),kind:'date',phone:'fact',render:version=>pmMoment(version.created_at,language)+(version.created_by?' · '+personText(version.created_by as Person,isAr):'')},
   // The file name opens the uploaded contract; the row's one action downloads the contract the app writes.
   {key:'contract',label:t('ملف العقد','Contract file'),kind:'text',phone:'fact',value:version=>text((version.contract_file as Row|null)?.name)||t('بلا ملف','No file'),
    render:version=>{const file=version.contract_file as {id:string;name:string}|null;return file?.id?<Button tone="quiet" aria-haspopup="dialog" aria-label={t('فتح ملف العقد','Open the contract file')+' '+t('النسخة','version')+' '+text(version.version)} onClick={()=>open(file)}><bdi>{file.name}</bdi></Button>:t('بلا ملف','No file');}},
   {key:'legal',label:t('رد الشؤون القانونية','Legal’s answer'),kind:'text',phone:'fact',value:version=>legalWords(reviewsOf(row,Number(version.version))[0],t,isAr)}]}
   rowActions={version=>{const download=t('تنزيل العقد · النسخة','Download contract · version')+' '+text(version.version);return [{key:'download',label:download,text:t('تنزيل العقد','Download contract'),onClick:()=>printVersion(version,'versions')}];}}/>
 </PmCard>
 <PmCard title={t('الأوراق','Papers')}>
  <DataList<ListRow> {...lists('papers')} rows={list(row.papers).map(paper=>({...paper,id:text(paper.id)}))} empty={{text:t('ستظهر هنا العقود والنسخة الموقّعة وأوراق المعاينة.','The contracts, the signed copy and the inspection papers will appear here.')}} columns={[
   {key:'name',label:t('الملف','File'),kind:'text',primary:true,phone:'title',value:paper=>text(paper.name)||'—'},
   {key:'kind',label:t('النوع','Kind'),kind:'text',phone:'fact',value:paper=>say(PAPER_KIND,paper.kind,isAr)},
   {key:'role',label:t('ما هو','What it is'),kind:'text',phone:'fact',value:paper=>{const role=text(paper.role),signed=/^signed_v(\d+)$/.exec(role),version=/^v(\d+)$/.exec(role);return signed?t('النسخة الموقّعة · النسخة','Signed copy · version')+' '+signed[1]:version?t('العقد · النسخة','Contract · version')+' '+version[1]:role==='inspection'?t('المعاينة','Inspection'):'—';}},
   {key:'added_at',label:t('أُضيف','Added'),kind:'date',phone:'fact',render:paper=>pmMoment(paper.added_at,language)+(paper.added_by?' · '+personText(paper.added_by as Person,isAr):'')}]}
   rowActions={paper=>text(paper.file_id)?[{key:'open',label:t('فتح','Open')+' '+text(paper.name),text:t('فتح','Open'),opensDialog:true,onClick:()=>open({id:text(paper.file_id),name:text(paper.name)})}]:[]}/>
 </PmCard>
 <PmCard title={t('سجل التغييرات','Change history')}>{!canHistory?<p className="pm-standard__note">{t('سجل التغييرات يحتاج صلاحية قراءة السجل.','Change history needs the permission to read history.')}</p>:<RequestRead read={history} noAccess={t('لا تتوفر صلاحية قراءة سجل التغييرات.','Permission to read change history is unavailable.')}>
  <DataList<ListRow> {...lists('history')} rows={(history.data??[]).map((event,index)=>({...event,id:text(event.id)||String(index)}))} empty={{text:t('لا تغييرات مسجلة بعد.','No recorded changes yet.')}} columns={[{key:'at',label:t('الوقت','Time'),kind:'date',primary:true,phone:'title',render:event=>pmMoment(event.at,language)},{key:'action',label:t('التغيير','Change'),kind:'text',phone:'fact',value:event=>word(HISTORY_ACTIONS,text(event.action),isAr)},{key:'actor',label:t('بواسطة','By'),kind:'text',phone:'fact',value:event=>personText(event.actor as Person|null,isAr)||'—'},{key:'reason',label:t('السبب','Reason'),kind:'text',phone:'fact',value:event=>text(event.reason)||'—'}]}/></RequestRead>}</PmCard>
 {task&&<RequestDecision row={row} kind={task.kind} handoff={task.handoff} onClose={()=>setTask(null)} onDone={changed} onStale={refresh}/>}
 <FilePreview file={preview} onClose={()=>setPreview(null)} resolveUrl={async file=>(await files.view(file.id)).url} download={async file=>{downloadFile((await files.download(file.id)).url,file.name);}}/>
 </>}</RequestRead></div></TaskPage>;
}

// ---------------------------------------------------------------- Today

/**
 * Today's «Ready to start management» card: approved requests whose management the person starts (no view key
 * needed). It draws nothing while there is nothing to start; a failed read stays inside the card. A row opens the
 * request over Today for holders of either key that opens it (`pm.requests.view` or `pm.agreements.view`).
 */
export function ContractRequestsReady({reloadKey=0}:{reloadKey?:number}){
 const {t,language}=usePmText(),read=usePmLoad(client=>client.contractRequests({ready:'me'}),[]),[starting,setStarting]=useState<Row|null>(null),state=useRecordLists()('ready'),open=usePlaceOpen(),canAgreements=useHas('property','pm.agreements.view'),canRequests=useHas('property','pm.requests.view'),canOpen=canAgreements||canRequests;
 // Today's Refresh reads this card again too, keeping the rows on screen while it reads.
 useEffect(()=>{if(reloadKey)void read.reload();},[reloadKey]);
 const rows=(read.data?.requests??[]).map(row=>({...row,id:String(row.id)}));
 if(!rows.length&&!read.error)return null;
 return <PmCard title={t('جاهزية بدء الإدارة','Ready to start management')} actions={rows.length?<StatusChip tone="sand"><Num>{rows.length}</Num></StatusChip>:undefined}>
  {read.error&&<RevealedFailureBanner placement="in-place" message={read.error+(read.data?t(' آخر قراءة ظاهرة.',' The last read is shown.'):'')} attempt={1} onRetry={read.retry}/>}
  {rows.length>0&&<><p className="pm-standard__note">{t('اعتُمدت هذه العقود وأنت الموظف المسؤول عنها. خطوات البدء (المفاتيح، والفحص، وعقود الإيجار، والتحصيل) في صفحة كل طلب؛ سجّل بدء الإدارة حين يبدأ المكتب العمل فعلاً.','These contracts are approved and you are their responsible employee. The start steps (keys, inspection, leases, rent) are on each request’s page; mark the management started when the office actually starts.')}</p>
  {/* L6.1: compact rows; the row opens the request, whose record holds the start steps. */}
  <DataList<ListRow> {...state} rows={rows} onOpen={canOpen?row=>open('pm-agreements-x-request',row.id):undefined} columns={[
   {key:'number',label:t('الطلب','Request'),kind:'text',primary:true,phone:'title'},
   {key:'owner',label:t('المالك','Owner'),kind:'text',phone:'fact',value:row=>text(row.owner)||'—'},
   {key:'units',label:t('الوحدات','Units'),kind:'number',phone:'fact'},
   {key:'agreement',label:t('الاتفاقية','Agreement'),kind:'text',phone:'fact',value:row=>text((row.agreement as Row|null)?.number)||'—'},
   {key:'progress',label:t('خطوات البدء','Start steps'),kind:'text',phone:'fact',value:row=>row.start_steps?startStepsDone(row.start_steps):'',render:row=><StartProgress row={row}/>},
   {key:'starts_on',label:t('تبدأ','Starts'),kind:'date',phone:false,render:row=>pmDay(row.starts_on,language)}]}
   rowActions={row=>[{key:'start',label:t('تسجيل البدء','Mark started')+' '+text(row.number),text:t('تسجيل البدء','Mark started'),opensDialog:true,next:true,onClick:()=>setStarting(row)}]} rowActionsLabel={t('الإجراء','Action')}/></>}
  {starting&&<RequestDecision row={starting} kind="start" onClose={()=>setStarting(null)} onDone={()=>{setStarting(null);void read.reload();}}/>}
 </PmCard>;
}
