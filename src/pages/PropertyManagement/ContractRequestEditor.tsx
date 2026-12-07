/**
 * The contract request form (طلب تعاقد جديد), redesigned on the owner's brief of 6 Dec 2026: short boxes a few to a row,
 * one name box, owners on file offered while typing, unit counts or unit details, lengths instead of an end date,
 * choices picked from lists, a pin on the map, and no asterisks: Send lists what is missing and jumps to each box.
 *
 * What is saved is unchanged in shape (migration 20261205140000, plus 20261206120000 for the pin, the place names and
 * the unit counts): every save is a numbered version that goes to Legal by itself, and nothing reaches People or
 * Properties until the Manager approves it. Every write names the version the person read; a create carries a request
 * key, so a repeat after a dropped reply changes nothing twice.
 */
import {useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Building2,Camera,DoorOpen,FileSignature,Paperclip,Plus,UserRound,UsersRound,Trash2} from 'lucide-react';
import {PmApiContext,requestKey,type Person,type Row} from '@/lib/propertyManagement/api';
import {refusalCode} from '@/lib/parties/errors';
import {useAppStore} from '@/stores/appStore';
import {Button,IconButton} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {StatusChip} from '@/components/ui/standard/Chips';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {phone as phoneText} from '@/components/ui/standard/format';
import {MissingFields,type MissingField} from '@/components/ui/standard/MissingFields';
import {MultiPicker} from '@/components/ui/standard/MultiPicker';
import {Overlay} from '@/components/ui/standard/Overlay';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {SuggestField} from '@/components/ui/standard/SuggestField';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmMemoryDraft} from './designScope';
import {personText,riyadhToday,text,useAct,usePmLoad} from './parts';
import {PmCard,pmDay,usePmText} from './standardPm';
import {PmFileBox,type PmUpload} from './PmFileBox';
import {AgreementTermsFields} from './AgreementTermsFields';
import {blankAgreementTerms,pmNumberText,pmScaled,pmValidNumber,type AgreementTerms} from './agreementDesign';
import {buildingName as pieceBuildingName} from './properties/pieces';
import {DURATIONS,FACILITIES,ID_TYPE,OWNER_KIND,UNIT_STATE,UNIT_TYPES,durationOf,endAfter,hasArabic,type Duration,type W} from './contractRequestWords';
import {PmBirthDate} from './PmBirthDate';
import {PmPlaceField,blankPlace,placeOf,placeBody,type PlaceDraft} from './PmPlaceField';
import './ContractRequestEditor.css';

type Say=(ar:string,en:string)=>string;
const list=(value:unknown)=>(Array.isArray(value)?value:[]) as Row[];
const dataOf=(row:Row)=>(row.data??{}) as Row;
const day=(value:unknown)=>text(value).slice(0,10);
const isPhoto=(name:string)=>/\.(png|jpe?g|gif|webp|heic|heif|avif)$/i.test(name);
const say=(words:Record<string,W>,key:unknown,isAr:boolean)=>words[String(key)]?.[isAr?0:1]??'';

interface OwnerDraft{kind:string;name:string;keptAr:string;keptEn:string;phone:string;email:string;id_type:string;id_number:string;birth_date:string}
interface Facility{key:string;label_ar:string;label_en:string}
interface BuildingDraft{key:string;mode:'new'|'registered';building_id:string;registered:Row|null;name:string;keptAr:string;keptEn:string;building_number:string;place:PlaceDraft;address:string;facilities:Facility[]}
interface UnitDraft{key:string;building_key:string;label:string;unit_number:string;floor:string;area:string;bedrooms:string;unit_type:string;state:string}
interface CountDraft{key:string;building_key:string;unit_type:string;count:string;area_from:string;area_to:string;notes:string}
interface OwnerPick{id:string;name:string;phone:string;email:string}
export interface EditorDraft{base:number;owner:OwnerDraft;picked:OwnerPick|null;buildings:BuildingDraft[];unitsMode:'counts'|'details'|'on_file';units:UnitDraft[];counts:CountDraft[];onFile:string[];starts_on:string;duration:Duration;ends_on:string;terms:AgreementTerms;responsible:string;note:string;changeNote:string;contract:PmUpload|null;paper:PmUpload|null;requestKey:string;receipt:Row|null}

/** The name to show in the one name box, and both saved spellings kept so an unchanged name keeps its other language. */
function oneName(ar:string,en:string,isAr:boolean){return {name:(isAr?ar||en:en||ar),keptAr:ar,keptEn:en};}
function twoNames(name:string,keptAr:string,keptEn:string,isAr:boolean){
 const typed=name.trim(),shown=(isAr?keptAr||keptEn:keptEn||keptAr).trim();
 // An untouched name goes back as it was saved; a changed one replaces both spellings with what was typed.
 if(typed&&typed===shown)return {name_ar:keptAr.trim()||undefined,name_en:keptEn.trim()||undefined};
 return hasArabic(typed)?{name_ar:typed||undefined,name_en:undefined}:{name_ar:undefined,name_en:typed||undefined};
}
function facilitiesOf(value:unknown):Facility[]{return list(value).map(c=>({key:text(c.key),label_ar:text(c.label_ar)||text(c.label_en),label_en:text(c.label_en)||text(c.label_ar)})).filter(c=>c.key||c.label_ar);}

export function editorDraft(request:Row|undefined,isAr:boolean):EditorDraft{
 const d:Row=request?dataOf(request):{},o=(d.owner??{}) as Row,terms=(d.terms??{}) as Row,blank=blankAgreementTerms();
 const starts=day(terms.starts_on)||(request?'':riyadhToday()),ends=day(terms.ends_on);
 const counts=list(d.unit_counts),onFile=list(d.existing_units).map(u=>text(u.pm_unit_id)).filter(Boolean);
 return {base:Number(request?.version??0),
  owner:{kind:text(o.kind)||'person',...oneName(text(o.name_ar),text(o.name_en),isAr),phone:text(o.phone),email:text(o.email),id_type:text(o.id_type),id_number:text(o.id_number),birth_date:day(o.birth_date)},
  picked:request?.owner_party_id?{id:text(request.owner_party_id),name:text(request.owner),phone:'',email:''}:null,
  buildings:list(d.buildings).map(b=>text(b.building_id)
   ?{key:text(b.key),mode:'registered' as const,building_id:text(b.building_id),registered:{name_ar:text(b.name_ar),name_en:text(b.name_en),building_number:text(b.building_number),city:text(b.city),district:text(b.district)},name:'',keptAr:'',keptEn:'',building_number:'',place:blankPlace(),address:'',facilities:[]}
   :{key:text(b.key),mode:'new' as const,building_id:'',registered:null,...oneName(text(b.name_ar),text(b.name_en),isAr),building_number:text(b.building_number),place:placeOf(b),address:text(b.address),facilities:facilitiesOf(b.common_areas)}),
  unitsMode:onFile.length?'on_file':counts.length&&!list(d.units).length?'counts':list(d.units).length?'details':'counts',onFile,
  units:list(d.units).map(u=>({key:text(u.key),building_key:text(u.building_key),label:text(u.label),unit_number:text(u.unit_number),floor:text(u.floor),area:text(u.area),bedrooms:text(u.bedrooms),unit_type:text(u.unit_type),state:text(u.state)})),
  counts:counts.map(c=>({key:text(c.key),building_key:text(c.building_key),unit_type:text(c.unit_type),count:text(c.count),area_from:text(c.area_from),area_to:text(c.area_to),notes:text(c.notes)})),
  starts_on:starts,duration:request?durationOf(starts,ends):'12m',ends_on:ends,
  terms:request?{fee_basis:text(terms.fee_basis)||blank.fee_basis,fee_percent:text(terms.fee_percent),fee_fixed:text(terms.fee_fixed),vat_percent:text(terms.vat_percent),repair_limit:text(terms.repair_limit)||'0',reserve_amount:text(terms.reserve_amount)||'0',can_collect_rent:terms.can_collect_rent!==false,can_sign_leases:terms.can_sign_leases!==false,can_market:terms.can_market!==false}:blank,
  responsible:text(request?.responsible_user_id),note:text(d.note),changeNote:'',contract:null,paper:null,requestKey:requestKey(),receipt:null};
}
const nextKey=(prefix:string,taken:string[])=>{let n=taken.length+1;while(taken.includes(prefix+n))n++;return prefix+n;};
const months=(f:EditorDraft)=>DURATIONS.find(option=>option.value===f.duration)?.months;
/** The end date the chosen length gives, or the one picked for «Other end date». */
export function endsOn(f:EditorDraft){const m=months(f);return m?(f.starts_on?endAfter(f.starts_on,m):''):f.duration==='custom'?f.ends_on:'';}

function requestBody(f:EditorDraft,isAr:boolean):Row{
 const o=f.owner,clean=(value:string)=>value.trim()||undefined;
 const data:Row={
  ...(!f.picked?{owner:{kind:o.kind,...twoNames(o.name,o.keptAr,o.keptEn,isAr),phone:clean(o.phone),email:clean(o.email),id_type:o.id_type||undefined,id_number:clean(o.id_number),birth_date:o.birth_date||undefined}}:{}),
  // A registered building travels as its id; the database stores its registered name and address back (20261205140000).
  buildings:f.buildings.map(b=>b.mode==='registered'?{key:b.key,building_id:b.building_id}:({key:b.key,...twoNames(b.name,b.keptAr,b.keptEn,isAr),building_number:clean(b.building_number),...placeBody(b.place),address:clean(b.address),common_areas:b.facilities})),
  units:f.unitsMode==='details'?f.units.map(u=>({key:u.key,building_key:u.building_key||undefined,label:u.label.trim(),unit_number:clean(u.unit_number),floor:clean(u.floor),area:clean(pmNumberText(u.area)),bedrooms:clean(pmNumberText(u.bedrooms)),unit_type:clean(u.unit_type),state:u.state})):[],
  existing_units:f.unitsMode==='on_file'?f.onFile.map(pm_unit_id=>({pm_unit_id})):[],
  unit_counts:f.unitsMode==='counts'?f.counts.map(c=>({key:c.key,building_key:c.building_key||undefined,unit_type:c.unit_type.trim(),count:Number(pmNumberText(c.count)),area_from:clean(pmNumberText(c.area_from)),area_to:clean(pmNumberText(c.area_to)),notes:clean(c.notes)})):[],
  terms:{...structuredClone(f.terms),starts_on:f.starts_on,ends_on:endsOn(f)||null},note:f.note.trim()};
 return {data,owner_party_id:f.picked?.id??null,responsible_user_id:f.responsible||null,...(f.contract?{contract_file_id:f.contract.id}:{}),papers:f.paper?[{file_id:f.paper.id,kind:isPhoto(f.paper.name)?'photo':'document'}]:[]};
}

/** What Send still needs, each with the box it jumps to (owner decision 6 Dec 2026: no asterisks). A new owner's identity is asked last, in its own pop-up. */
function missingOf(f:EditorDraft,t:Say,editing:boolean,isAr:boolean):MissingField[]{
 const out:MissingField[]=[],ownerWhere=t('المالك','Owner');
 if(editing&&!f.changeNote.trim())out.push({id:'cr-change-note',label:t('ما الذي تغيّر','What changed'),where:t('النسخة الجديدة','New version')});
 if(!f.picked&&!f.owner.name.trim())out.push({id:'cr-owner-name',label:t('اسم المالك','The owner’s name'),where:ownerWhere});
 f.buildings.forEach((b,i)=>{const where=t('المبنى','Building')+' '+(i+1);
  if(b.mode==='registered'&&!b.building_id)out.push({id:`cr-building-${b.key}-pick`,label:t('المبنى المسجّل','The registered building'),where});
  if(b.mode==='new'&&!b.name.trim())out.push({id:`cr-building-${b.key}-name`,label:t('اسم المبنى','The building’s name'),where});});
 if(f.unitsMode==='details')f.units.forEach((u,i)=>{const where=t('الوحدة','Unit')+' '+(i+1);
  if(!u.label.trim())out.push({id:`cr-unit-${u.key}-label`,label:t('اسم الوحدة','The unit’s name'),where});
  if(!UNIT_STATE[u.state])out.push({id:`cr-unit-${u.key}-state`,label:t('حالة الوحدة','The unit’s state'),where});});
 else if(f.unitsMode==='on_file'){if(!f.picked)out.push({id:'cr-owner-name',label:t('المالك المسجّل','The owner on file'),where:t('الوحدات المسجّلة تتبع مالكاً مسجّلاً','Units on file need an owner on file')});else if(!f.onFile.length)out.push({id:'cr-onfile',label:t('الوحدات المسجّلة','The units on file'),where:t('الوحدات','Units')});}
 else f.counts.forEach((c,i)=>{const where=t('صف الوحدات','Unit row')+' '+(i+1);
  if(!c.unit_type.trim())out.push({id:`cr-count-${c.key}-type`,label:t('نوع الوحدات','The unit type'),where});
  if(!pmNumberText(c.count))out.push({id:`cr-count-${c.key}-count`,label:t('عدد الوحدات','How many units'),where});});
 const termsWhere=t('شروط الاتفاقية','Agreement terms');
 if(!f.starts_on)out.push({id:'cr-starts',label:t('تاريخ البدء','The start date'),where:termsWhere});
 if(f.duration==='custom'&&!f.ends_on)out.push({id:'cr-ends',label:t('تاريخ الانتهاء','The end date'),where:termsWhere});
 if(f.terms.fee_basis==='percent_of_collected'&&!pmNumberText(f.terms.fee_percent))out.push({id:'cr-fee-percent',label:t('نسبة الأتعاب','The fee percent'),where:termsWhere});
 if(f.terms.fee_basis==='fixed_monthly'&&!pmNumberText(f.terms.fee_fixed))out.push({id:'cr-fee-fixed',label:t('المبلغ الشهري','The monthly amount'),where:termsWhere});
 void isAr;return out;
}
/** The latest birth date an owner can have: 18 years before today in Riyadh (an owner who signs is an adult). */
function adultBirthMax(){const today=riyadhToday();const y=String(Number(today.slice(0,4))-18);const md=today.slice(5)==="02-29"?"02-28":today.slice(5);return y+"-"+md;}
function ownerIdentityMissing(f:EditorDraft){return !f.picked&&(!ID_TYPE[f.owner.id_type]||f.owner.id_number.trim().length<4);}
function draftProblem(f:EditorDraft,t:Say){
 const ends=endsOn(f);
 if(ends&&f.starts_on&&ends<f.starts_on)return t('تاريخ الانتهاء قبل تاريخ البدء.','The end date is before the start date.');
 return '';
}
function draftBuildingName(b:BuildingDraft,isAr:boolean){if(b.mode==='registered'){const r=b.registered??{};return (isAr?text(r.name_ar)||text(r.name_en):text(r.name_en)||text(r.name_ar)).trim();}return b.name.trim();}

/** A box in the form's grid: `span` of 12 columns on a wide computer (fewer columns on narrow screens, one on a phone). */
function Cell({span=4,children,id,pair=false,required=false}:{span?:3|4|6|8|12|2;children:ReactNode;id?:string;pair?:boolean;/** A box Send needs: tinted; every other box is white (owner decision 7 Dec 2026). */required?:boolean}){return <div className="cr-cell" data-span={span} data-pair={pair||undefined} data-required={required||undefined} data-field-holder id={id}>{children}</div>;}
/** A titled part of the form with its icon and one line saying what goes in it. */
function Section({id,icon,title,hint,actions,children}:{id:string;icon:ReactNode;title:string;hint?:string;actions?:ReactNode;children:ReactNode}){
 return <section className="cr-section" aria-labelledby={id+'-title'} id={id}>
  <header className="cr-section__head"><span className="cr-section__icon" aria-hidden="true">{icon}</span><div className="cr-section__words"><h2 id={id+'-title'}>{title}</h2>{hint&&<p>{hint}</p>}</div>{actions&&<div className="cr-section__actions">{actions}</div>}</header>
  {children}</section>;
}

/**
 * Creates a request (its first version) or saves a new version of one (P3.7: a long task is a page). Both send the
 * version to Legal by themselves. Typing is kept as a private draft when the person goes back (L4.4).
 */
export function ContractRequestEditor({request,allowed,onClose,onSaved}:{request?:Row;allowed:()=>boolean;onClose:()=>void;onSaved:(id:string)=>void}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),id=text(request?.id),key=request?'edit:'+id:'create';
 const [f,set,clear]=usePmMemoryDraft<EditorDraft>('contract-request-form:'+key,()=>editorDraft(request,isAr));
 const [message,setMessage]=useState(''),[observed,setObserved]=useState<Row|null>(null),[uploads,setUploads]=useState<Record<string,boolean>>({}),act=useAct(),once=useRef(false),completed=useRef(false);
 const [missing,setMissing]=useState<MissingField[]>([]),[askOwner,setAskOwner]=useState(false),[tried,setTried]=useState(false);
 // Owners already in People, offered while the mobile, the name or the email is typed (a quarter-second after the last key).
 const [typed,setTyped]=useState(''),[query,setQuery]=useState('');
 useEffect(()=>{const timer=window.setTimeout(()=>setQuery(typed),250);return()=>window.clearTimeout(timer);},[typed]);
 const owners=usePmLoad(client=>!f.picked&&query.trim().length>=2?client.parties({q:query.trim()}):Promise.resolve({total:0,parties:[] as Row[],can:{}}),[query,!!f.picked]);
 const staff=usePmLoad(client=>client.staff(),[]);
 // The company's buildings: the «Registered building» list and the shared facilities its buildings already use.
 const portfolio=usePmLoad(client=>client.portfolio({}),[]);
 const busy=act.busy,uploading=Object.values(uploads).some(Boolean),frozen=busy||!!f.receipt;
 const change=(patch:Partial<EditorDraft>)=>{if(!frozen)set(old=>({...old,...patch}));};
 const owner=(patch:Partial<OwnerDraft>)=>{if(!frozen)set(old=>({...old,owner:{...old.owner,...patch}}));};
 const building=(index:number,patch:Partial<BuildingDraft>)=>{if(!frozen)set(old=>({...old,buildings:old.buildings.map((b,i)=>i===index?{...b,...patch}:b)}));};
 const unit=(index:number,patch:Partial<UnitDraft>)=>{if(!frozen)set(old=>({...old,units:old.units.map((u,i)=>i===index?{...u,...patch}:u)}));};
 const count=(index:number,patch:Partial<CountDraft>)=>{if(!frozen)set(old=>({...old,counts:old.counts.map((c,i)=>i===index?{...c,...patch}:c)}));};
 const pending=(name:string)=>(value:boolean)=>setUploads(old=>old[name]===value?old:{...old,[name]:value});
 // A new version whose save has no reply is checked against the request: it is ours when it is the next version, by us, with our note.
 const mine=(current:Row)=>{const latest=list(current.versions)[0],actor=useAppStore.getState().currentUserId;return Number(current.version)===f.base+1&&!!latest&&Number(latest.version)===Number(current.version)&&text(latest.change_note).trim()===f.changeNote.trim()&&(latest.created_by as Person|null)?.id===actor;};
 const send=async(draft:EditorDraft)=>{
  once.current=true;setMessage('');
  try{
   const body=requestBody(draft,isAr);let saved:Row|null=null;
   const ok=await act.act(async()=>{
    if(!request)return api.contractRequestAction('create',{request_key:draft.requestKey,...body});
    try{return await api.contractRequestAction('edit',{id,expected_version:draft.base,change_note:draft.changeNote.trim(),...body});}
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
 const submit=async()=>{
  if(once.current||f.receipt||!allowed())return false;
  setTried(true);
  const gaps=missingOf(f,t,!!request,isAr);
  if(gaps.length){setMissing(gaps);return false;}
  if(!form.check()){setMessage(t('بعض المربعات فيها قيمة غير صحيحة؛ تجدها معلَّمة تحت مربعاتها.','Some boxes hold a value that is not valid; each is marked under its box.'));return false;}
  const problem=draftProblem(f,t);if(problem){setMessage(problem);return false;}
  if(ownerIdentityMissing(f)){setAskOwner(true);return false;}
  return send(f);
 };
 const finish=()=>{if(!f.receipt||completed.current)return;completed.current=true;const saved=request?id:text(f.receipt.id);clear();onSaved(saved);};

 const staffOptions=[{value:'',label:t('يُحدد لاحقاً','Choose later')},...(staff.data??[]).map(p=>({value:p.id,label:personText(p,isAr)||'—'}))];
 const current=request?.responsible as Person|null|undefined;
 if(current?.id&&!staffOptions.some(o=>o.value===current.id))staffOptions.push({value:current.id,label:personText(current,isAr)||'—'});
 const buildingOptions=[{value:'',label:t('بلا مبنى','No building')},...f.buildings.map((b,i)=>({value:b.key,label:draftBuildingName(b,isAr)||t('مبنى','Building')+' '+(i+1)}))];
 const registeredRows=((portfolio.data?.buildings??[]) as Row[]);
 const registeredOptions=(own:BuildingDraft)=>registeredRows.filter(row=>String(row.id)===own.building_id||!f.buildings.some(b=>b.key!==own.key&&b.mode==='registered'&&b.building_id===String(row.id))).map(row=>({value:String(row.id),label:pieceBuildingName(row,isAr)||'—',description:[text(row.number),text(row.city),text(row.district)].filter(Boolean).join(' · ')||undefined}));
 // Facilities to pick from: the usual ones, those the company's buildings already have, and any added on this form.
 const facilityPool=useMemo(()=>{
  const pool=new Map<string,Facility>();const add=(c:Facility)=>{const label=(c.label_ar||c.label_en).trim();if(!label)return;const twin=[...pool.values()].find(x=>x.label_ar===c.label_ar||x.label_en===c.label_en);if(!twin)pool.set(c.key||label,{...c,key:c.key||label});};
  FACILITIES.forEach(add);registeredRows.forEach(row=>facilitiesOf(row.common_areas).forEach(add));f.buildings.forEach(b=>b.facilities.forEach(add));
  return [...pool.values()];
 },[registeredRows,f.buildings]);
 const unitTypeOptions=useMemo(()=>{const seen=new Set<string>(),out:{value:string;label:string}[]=[];for(const [ar,en] of UNIT_TYPES){const label=isAr?ar:en;seen.add(label);out.push({value:label,label});}
  for(const u of [...f.units.map(u=>u.unit_type),...f.counts.map(c=>c.unit_type)])if(u.trim()&&!seen.has(u.trim())){seen.add(u.trim());out.push({value:u.trim(),label:u.trim()});}return out;},[isAr,f.units,f.counts]);
 const ownerSuggestions=(owners.data?.parties??[]).slice(0,6).map(row=>({id:String(row.id),label:text(row.name)||'—',description:[text(row.phone)?phoneText(text(row.phone)):'',text(row.email),list(row.roles).length?'':''].filter(Boolean).join(' · ')||undefined}));
 const pickOwner=(partyId:string)=>{const row=(owners.data?.parties??[]).find(x=>String(x.id)===partyId);if(!row||frozen)return;set(old=>({...old,picked:{id:partyId,name:text(row.name),phone:text(row.phone),email:text(row.email)}}));setTyped('');};
 const draftKey='contract-request:'+key;
 const areaCheck=(value:string)=>!pmNumberText(value)||(pmValidNumber(value,2,9999999900n)&&(pmScaled(value,2)??0n)>0n)?undefined:t('اكتب مساحة أكبر من صفر بالأمتار المربعة.','Write an area above zero in square metres.');

 const ownerSection=<Section id="cr-owner" icon={<UserRound/>} title={t('المالك','Owner')} hint={f.picked?undefined:t('ابدأ بالاسم أو الجوال: إن كان المالك في الأشخاص ستراه هنا فاختره.','Start with the name or the mobile: if the owner is already in People you will see them here to pick.')}>
  {f.picked?<div className="cr-linked" role="group" aria-label={t('المالك المسجّل','Owner on file')}>
    <span className="cr-linked__icon" aria-hidden="true"><UserRound/></span>
    <div className="cr-linked__words"><strong>{f.picked.name||'—'}</strong><span>{[f.picked.phone?phoneText(f.picked.phone):'',f.picked.email].filter(Boolean).map((value,i)=><bdi key={i}>{value}</bdi>).reduce<ReactNode[]>((acc,node,i)=>i?[...acc,' · ',node]:[node],[])}</span></div>
    <StatusChip tone="sand">{t('مسجّل في الأشخاص','In People')}</StatusChip>
    <Button tone="quiet" disabled={frozen} onClick={()=>change({picked:null})}>{t('مالك آخر','A different owner')}</Button>
   </div>
  :<div className="cr-grid">
    <Cell span={4} id="cr-owner-name-cell" required><SuggestField id="cr-owner-name" label={t('الاسم','Name')} hint={t('بالعربية أو الإنجليزية','In Arabic or English')} value={f.owner.name} onChange={name=>{owner({name});setTyped(name);}} dir="auto" maxLength={160} suggestions={ownerSuggestions} searching={owners.loading} onPick={pickOwner} error={tried&&!f.owner.name.trim()?t('اكتب اسم المالك.','Write the owner’s name.'):undefined}/></Cell>
    <Cell span={4} id="cr-owner-phone-cell"><SuggestField id="cr-owner-phone" label={t('الجوال','Mobile')} value={f.owner.phone} onChange={phone=>{owner({phone});setTyped(phone);}} type="tel" inputMode="tel" dir="ltr" maxLength={30} suggestions={ownerSuggestions} searching={owners.loading} onPick={pickOwner} minLength={4}/></Cell>
    <Cell span={4}><SuggestField id="cr-owner-email" label={t('البريد','Email')} value={f.owner.email} onChange={email=>{owner({email});setTyped(email);}} inputMode="email" dir="ltr" maxLength={200} suggestions={ownerSuggestions} searching={owners.loading} onPick={pickOwner} minLength={3}/></Cell>
    <Cell span={3}><SearchPicker noRecent label={t('النوع','Kind')} value={f.owner.kind} options={Object.keys(OWNER_KIND).map(value=>({value,label:say(OWNER_KIND,value,isAr)}))} onChange={kind=>owner({kind})}/></Cell>
    <Cell span={3} id="cr-owner-idtype"><SearchPicker noRecent label={t('نوع الهوية','Identity type')} value={f.owner.id_type} options={Object.keys(ID_TYPE).map(value=>({value,label:say(ID_TYPE,value,isAr)}))} onChange={id_type=>owner({id_type})} placeholder={t('اختياري الآن','Optional for now')}/></Cell>
    <Cell span={3}><TextField id="cr-owner-idnumber" label={t('رقم الهوية','Identity number')} value={f.owner.id_number} onChange={id_number=>owner({id_number})} dir="ltr" maxLength={40} validate={value=>!value.trim()||value.trim().length>=4?undefined:t('اكتب رقم الهوية، أربعة أحرف على الأقل.','Write the identity number, at least four characters.')}/></Cell>
    <Cell span={3}><PmBirthDate label={t('تاريخ الميلاد','Date of birth')} value={f.owner.birth_date} onChange={birth_date=>owner({birth_date})} max={adultBirthMax()}/></Cell>
   </div>}
  {owners.error&&!f.picked&&<RevealedFailureBanner placement="in-place" message={owners.error+' '+t('ما زال بإمكانك كتابة مالك جديد.','You can still write a new owner.')} attempt={1} onRetry={owners.retry}/>}
 </Section>;

 const buildingsSection=<Section id="cr-buildings" icon={<Building2/>} title={t('المباني','Buildings')} hint={t('مبنى جديد بموقعه على الخريطة، أو مبنى مسجّل لدى المكتب. يمكن أن يضم الطلب أكثر من مبنى.','A new building with its place on the map, or one already registered with the office. A request can hold several buildings.')}
  actions={<Button tone="secondary" icon={<Plus/>} disabledReason={f.buildings.length>=20?t('يتسع الطلب لعشرين مبنى على الأكثر.','A request holds up to 20 buildings.'):undefined} onClick={()=>{if(!frozen)set(old=>({...old,buildings:[...old.buildings,{key:nextKey('b',old.buildings.map(b=>b.key)),mode:'new',building_id:'',registered:null,name:'',keptAr:'',keptEn:'',building_number:'',place:blankPlace(),address:'',facilities:[]}]}));}}>{t('إضافة مبنى','Add a building')}</Button>}>
  {!f.buildings.length&&<p className="cr-empty">{t('لا مباني بعد. أضف المبنى الذي يضم الوحدات، أو اترك الوحدات بلا مبنى.','No buildings yet. Add the building the units are in, or leave the units without one.')}</p>}
  {f.buildings.map((b,index)=><div key={b.key} className="cr-item" role="group" aria-label={t('المبنى','Building')+' '+(index+1)}>
   <div className="cr-item__head"><h3>{t('المبنى','Building')+' '+(index+1)}{draftBuildingName(b,isAr)?' · '+draftBuildingName(b,isAr):''}</h3>
    <span className="cr-item__kind"><ChoiceButtons label={t('نوع المبنى','Building kind')} value={b.mode} onChange={mode=>building(index,{mode:mode==='registered'?'registered':'new'})} options={[{value:'new',label:t('مبنى جديد','New building')},{value:'registered',label:t('مبنى مسجّل','Registered building')}]}/></span>
    <IconButton label={t('إزالة المبنى','Remove building')+' '+(index+1)} icon={<Trash2/>} onClick={()=>{if(!frozen)set(old=>({...old,buildings:old.buildings.filter((_,i)=>i!==index),units:old.units.map(u=>u.building_key===b.key?{...u,building_key:''}:u),counts:old.counts.map(c=>c.building_key===b.key?{...c,building_key:''}:c)}));}}/></div>
   {b.mode==='registered'?<div className="cr-grid">
    <Cell span={6} id={`cr-building-${b.key}-pick`} required><SearchPicker noRecent label={t('المبنى المسجّل','Registered building')} value={b.building_id} valueLabel={draftBuildingName(b,isAr)||undefined} disabled={!portfolio.data} options={registeredOptions(b)} placeholder={portfolio.data?t('ابحث باسم المبنى أو رقمه','Search by building name or number'):portfolio.error?t('تعذرت قراءة المباني المسجّلة','The registered buildings could not be read'):t('جارٍ قراءة المباني المسجّلة…','Reading the registered buildings…')}
     onChange={building_id=>{const row=registeredRows.find(x=>String(x.id)===building_id);building(index,{building_id,registered:row?{name_ar:text(row.name),name_en:text(row.name_en),building_number:text(row.number),city:text(row.city),district:text(row.district)}:null});}}/></Cell>
    <Cell span={6}><p className="cr-note">{b.building_id&&b.registered?[text(b.registered.building_number)?t('رقم المبنى','Building number')+' '+text(b.registered.building_number):'',text(b.registered.city),text(b.registered.district)].filter(Boolean).join(' · ')+'. ':''}{t('تُضاف وحدات هذا الطلب إلى المبنى المسجّل عند الاعتماد؛ لا يُنشأ مبنى جديد.','On approval this request’s units are added to the registered building; no new building is created.')}</p></Cell>
    {portfolio.error&&<Cell span={12}><RevealedFailureBanner placement="in-place" message={portfolio.error+' '+t('ما زال «مبنى جديد» متاحاً.','“New building” is still available.')} attempt={1} onRetry={portfolio.retry}/></Cell>}
   </div>:<div className="cr-grid">
    <Cell span={6} required><TextField id={`cr-building-${b.key}-name`} label={t('اسم المبنى','Building name')} hint={t('بالعربية أو الإنجليزية','In Arabic or English')} value={b.name} onChange={name=>building(index,{name})} dir="auto" maxLength={160} error={tried&&!b.name.trim()?t('اكتب اسم المبنى.','Write the building’s name.'):undefined}/></Cell>
    <Cell span={2}><TextField label={t('رقم المبنى','Building no.')} value={b.building_number} onChange={building_number=>building(index,{building_number})} dir="ltr" maxLength={40}/></Cell>
    <Cell span={4}><MultiPicker label={t('المرافق المشتركة','Shared facilities')} value={b.facilities.map(c=>c.key)} options={facilityPool.map(c=>({value:c.key,label:isAr?c.label_ar:c.label_en}))}
     onChange={keys=>building(index,{facilities:keys.map(k=>b.facilities.find(c=>c.key===k)??facilityPool.find(c=>c.key===k)).filter((c):c is Facility=>!!c)})}
     onCreate={label=>{const taken=new Set(facilityPool.map(c=>c.key));let n=1;while(taken.has('custom_'+n))n++;const made={key:'custom_'+n,label_ar:label,label_en:label};building(index,{facilities:[...b.facilities,made]});return {value:made.key,label};}}/></Cell>
    <PmPlaceField idPrefix={`cr-building-${b.key}`} value={b.place} address={b.address} onChange={(place,address)=>building(index,{place,...(address!==undefined?{address}:{})})} onAddress={address=>building(index,{address})} disabled={frozen}/>
   </div>}
  </div>)}
 </Section>;

 const unitsTotal=f.unitsMode==='on_file'?f.onFile.length:f.unitsMode==='details'?f.units.length:f.counts.reduce((sum,c)=>sum+(Number(pmNumberText(c.count))||0),0);
 const unitsSection=<Section id="cr-units" icon={<DoorOpen/>} title={t('الوحدات','Units')} hint={f.unitsMode==='counts'?t('اختر نوع الوحدة واكتب عددها. تُنشأ الوحدات عند اعتماد العقد، وتُكمل تفاصيلها لاحقاً في الأملاك.','Pick the unit type and write how many. The units are created when the contract is approved, and their details are filled in later in Properties.'):t('وحدة في كل صف، مع مبناها وحالتها.','One unit per row, with its building and state.')}
  actions={unitsTotal?<StatusChip tone="sand">{t('الإجمالي','Total')} <bdi>{unitsTotal}</bdi></StatusChip>:undefined}>
  <ChoiceButtons label={t('كيف تُدخل الوحدات؟','How are the units entered?')} value={f.unitsMode} onChange={mode=>change({unitsMode:mode==='details'?'details':mode==='on_file'?'on_file':'counts'})} options={[{value:'counts',label:t('أعداد الوحدات','Unit counts')},...(f.unitsMode==='details'?[{value:'details',label:t('تفاصيل الوحدات','Unit details')}]:[]),{value:'on_file',label:t('وحدات مسجّلة (تجديد)','Units on file (renewal)')}]}/>
  {f.unitsMode==='on_file'?<>
   {/* A renewal (owner decision 6 Dec 2026): the owner on file's units with no active agreement, linked on approval, not made again. */}
   {!f.picked?<p className="cr-empty">{t('اختر المالك من الأشخاص أولاً (اكتب اسمه أو جواله في المالك): تظهر هنا وحداته التي لا اتفاقية سارية عليها.','First pick the owner from People (type their name or mobile under Owner): their units with no active agreement show here.')}</p>
   :<div className="cr-grid"><Cell span={8} id="cr-onfile" required><MultiPicker label={t('الوحدات المسجّلة للمالك','The owner’s units on file')} value={f.onFile} placeholder={portfolio.data?t('اختر الوحدات','Choose the units'):t('جارٍ قراءة الوحدات…','Reading the units…')} disabled={!portfolio.data}
     options={(portfolio.data?.units??[]).filter(u=>!u.agreement&&(u.owners??[]).some(o=>o.party_id===f.picked?.id&&!o.until)).map(u=>({value:u.id,label:[u.label,u.unit_number?'#'+u.unit_number:''].filter(Boolean).join(' '),description:u.building?(isAr?u.building.name||u.building.name_en:u.building.name_en||u.building.name)??undefined:undefined}))}
     onChange={onFile=>change({onFile})}/></Cell>
    <Cell span={4}><p className="cr-note">{t('تُربط بالاتفاقية الجديدة عند الاعتماد ولا تُنشأ من جديد. تظهر فقط الوحدات التي لا اتفاقية سارية عليها.','They are linked to the new agreement on approval, not made again. Only units with no active agreement show.')}</p></Cell></div>}
  </>:f.unitsMode==='counts'?<>
   {!f.counts.length&&<p className="cr-empty">{t('أضف نوعاً من الوحدات وعدده، مثل «شقة × 12».','Add a unit type and how many, such as “Apartment × 12”.')}</p>}
   {f.counts.map((c,index)=>{const many=f.buildings.length>1;return <div key={c.key} className="cr-row" role="group" aria-label={t('صف الوحدات','Unit row')+' '+(index+1)}>
    <div className="cr-grid">
     <Cell span={many?4:6} id={`cr-count-${c.key}-type`} required><SearchPicker noRecent label={t('النوع','Type')} value={c.unit_type} options={unitTypeOptions} onChange={unit_type=>count(index,{unit_type})} onCreate={label=>{count(index,{unit_type:label.trim()});return {value:label.trim(),label:label.trim()};}}/></Cell>
     <Cell span={2} required><TextField id={`cr-count-${c.key}-count`} label={t('العدد','How many')} value={c.count} onChange={value=>count(index,{count:pmNumberText(value)})} inputMode="numeric" dir="ltr" validate={value=>!pmNumberText(value)||pmValidNumber(value,0,200n)&&Number(pmNumberText(value))>0?undefined:t('من 1 إلى 200.','From 1 to 200.')}/></Cell>
     <Cell span={many?3:4}><TextField label={t('المساحة تقريباً م²','Area about m²')} hint={t('اختياري','Optional')} value={c.area_from} onChange={area_from=>count(index,{area_from,area_to:area_from})} inputMode="decimal" dir="ltr" validate={areaCheck}/></Cell>
     {many&&<Cell span={3}><SearchPicker noRecent label={t('المبنى','Building')} value={c.building_key} options={buildingOptions} onChange={building_key=>count(index,{building_key})}/></Cell>}
    </div>
    <IconButton className="cr-row__remove" label={t('إزالة صف الوحدات','Remove unit row')+' '+(index+1)} icon={<Trash2/>} onClick={()=>{if(!frozen)set(old=>({...old,counts:old.counts.filter((_,i)=>i!==index)}));}}/>
   </div>;})}
   <div className="cr-actions"><Button tone="secondary" icon={<Plus/>} disabledReason={f.counts.length>=30?t('يتسع الطلب لثلاثين صفاً على الأكثر.','A request holds up to 30 rows.'):undefined} onClick={()=>{if(!frozen)set(old=>({...old,counts:[...old.counts,{key:nextKey('c',old.counts.map(c=>c.key)),building_key:old.buildings.length===1?old.buildings[0]?.key??'':'',unit_type:'',count:'1',area_from:'',area_to:'',notes:''}]}));}}>{t('إضافة نوع','Add a type')}</Button></div>
  </>:<>
   {!f.units.length&&<p className="cr-empty">{t('لا وحدات بعد. يمكن حفظ الطلب دونها، لكن اعتماد العقد يحتاج وحدة واحدة على الأقل.','No units yet. The request can be saved without them, but approving the contract needs at least one unit.')}</p>}
   {f.units.map((u,index)=><div key={u.key} className="cr-row" role="group" aria-label={t('الوحدة','Unit')+' '+(index+1)}>
    <div className="cr-grid">
     <Cell span={4}><TextField id={`cr-unit-${u.key}-label`} label={t('اسم الوحدة','Unit name')} value={u.label} onChange={label=>unit(index,{label})} maxLength={80} error={tried&&!u.label.trim()?t('اكتب اسم الوحدة، مثل «شقة 1».','Write the unit’s name, such as “Flat 1”.'):undefined}/></Cell>
     <Cell span={2}><TextField label={t('رقم الوحدة','Unit no.')} value={u.unit_number} onChange={unit_number=>unit(index,{unit_number})} dir="ltr" maxLength={40}/></Cell>
     <Cell span={3}><SearchPicker noRecent label={t('المبنى','Building')} value={u.building_key} options={buildingOptions} onChange={building_key=>unit(index,{building_key})}/></Cell>
     <Cell span={3}><SearchPicker noRecent label={t('النوع','Type')} value={u.unit_type} options={unitTypeOptions} onChange={unit_type=>unit(index,{unit_type})} onCreate={label=>{unit(index,{unit_type:label.trim()});return {value:label.trim(),label:label.trim()};}}/></Cell>
     <Cell span={3} id={`cr-unit-${u.key}-state`}><SearchPicker noRecent label={t('الحالة','State')} value={u.state} options={Object.keys(UNIT_STATE).map(value=>({value,label:say(UNIT_STATE,value,isAr)}))} onChange={state=>unit(index,{state})}/></Cell>
     <Cell span={3} pair><TextField label={t('الدور','Floor')} value={u.floor} onChange={floor=>unit(index,{floor})} maxLength={20}/></Cell>
     <Cell span={3} pair><TextField label={t('المساحة م²','Area m²')} value={u.area} onChange={area=>unit(index,{area})} inputMode="decimal" dir="ltr" validate={areaCheck}/></Cell>
     <Cell span={3} pair><TextField label={t('غرف النوم','Bedrooms')} value={u.bedrooms} onChange={bedrooms=>unit(index,{bedrooms})} inputMode="numeric" dir="ltr" validate={value=>pmValidNumber(value,0,50n,true)?undefined:t('عدد صحيح من 0 إلى 50.','A whole number from 0 to 50.')}/></Cell>
    </div>
    <IconButton className="cr-row__remove" label={t('إزالة الوحدة','Remove unit')+' '+(index+1)} icon={<Trash2/>} onClick={()=>{if(!frozen)set(old=>({...old,units:old.units.filter((_,i)=>i!==index)}));}}/>
   </div>)}
   <div className="cr-actions"><Button tone="secondary" icon={<Plus/>} disabledReason={f.units.length>=200?t('يتسع الطلب لمئتي وحدة على الأكثر.','A request holds up to 200 units.'):undefined} onClick={()=>{if(!frozen)set(old=>({...old,units:[...old.units,{key:nextKey('u',old.units.map(u=>u.key)),building_key:old.buildings.length===1?old.buildings[0]?.key??'':'',label:'',unit_number:'',floor:'',area:'',bedrooms:'',unit_type:'',state:''}]}));}}>{t('إضافة وحدة','Add a unit')}</Button></div>
  </>}
 </Section>;

 const ends=endsOn(f);
 const termsSection=<Section id="cr-terms" icon={<FileSignature/>} title={t('شروط الاتفاقية','Agreement terms')} hint={t('المدة والأتعاب وما يتولاه المكتب نيابة عن المالك.','The length, the fee and what the office does for the owner.')}>
  <div className="cr-grid">
   <Cell span={4} id="cr-starts" required><DatePicker label={t('تبدأ','Starts')} value={f.starts_on} onChange={starts_on=>change({starts_on})} allowPast/></Cell>
   <Cell span={4} required><SearchPicker noRecent label={t('المدة','Length')} value={f.duration} options={DURATIONS.map(option=>({value:option.value,label:t(...option.label)}))} onChange={duration=>change({duration:duration as Duration,...(duration==='custom'&&!f.ends_on&&f.starts_on?{ends_on:endAfter(f.starts_on,12)}:{})})}/></Cell>
   <Cell span={4} id="cr-ends" required={f.duration==='custom'}>{f.duration==='custom'?<DatePicker label={t('تنتهي','Ends')} value={f.ends_on} onChange={ends_on=>change({ends_on})} min={f.starts_on||undefined} allowPast/>
    :<div className="cr-readout"><span>{t('تنتهي','Ends')}</span><strong>{f.duration==='open'?t('مفتوحة، بلا تاريخ انتهاء','Open-ended, no end date'):ends?pmDay(ends,language):'—'}</strong></div>}</Cell>
  </div>
  <AgreementTermsFields value={f.terms} onChange={patch=>change({terms:{...f.terms,...patch}})} ids={{fee_percent:'cr-fee-percent',fee_fixed:'cr-fee-fixed'}} askAtSave/>
 </Section>;

 const responsibilitySection=<Section id="cr-responsibility" icon={<UsersRound/>} title={t('المسؤولية والتقييم','Responsibility and assessment')} hint={t('يدير الموظف المسؤول الوحدات بعد الاعتماد، ويرى «جاهزية بدء الإدارة» في اليوم.','The responsible employee manages the units after approval and sees “Ready to start management” on Today.')}>
  {staff.error&&<RevealedFailureBanner placement="in-place" message={staff.error} attempt={1} onRetry={staff.retry}/>}
  <div className="cr-grid">
   <Cell span={4}><SearchPicker noRecent label={t('الموظف المسؤول','Responsible employee')} value={f.responsible} valueLabel={staffOptions.find(o=>o.value===f.responsible)?.label} options={staffOptions} onChange={responsible=>change({responsible})}/></Cell>
   <Cell span={8}><TextField label={t('ملاحظة التقييم','Assessment note')} value={f.note} onChange={note=>change({note})} textarea rows={2} maxLength={2000}/></Cell>
  </div>
 </Section>;

 const papersSection=<Section id="cr-papers" icon={<Paperclip/>} title={t('الأوراق','Papers')} hint={t('ملفان اختياريان: العقد لهذه النسخة، وما صُوّر في المعاينة.','Two optional files: the contract for this version, and what was taken at the inspection.')}>
  <div className="cr-papers">
   <div className="cr-paper"><div className="cr-paper__head"><span className="cr-paper__icon" aria-hidden="true"><FileSignature/></span><div><h3>{t('ملف العقد لهذه النسخة','Contract file for this version')}</h3><p>{t('PDF أو صورة. نسخة بلا ملف تظهر دون عقد مرفق.','PDF or image. A version without one shows no attached contract.')}</p></div></div>
    <PmFileBox draftKey={draftKey+':contract'} label={t('ملف العقد لهذه النسخة','Contract file for this version')} hint={t('ملف واحد اختياري.','One optional file.')} value={f.contract} onChange={contract=>change({contract})} onPending={pending('contract')} disabledReason={frozen?t('انتظر اكتمال الحفظ.','Wait for the save to finish.'):undefined}/></div>
   <div className="cr-paper"><div className="cr-paper__head"><span className="cr-paper__icon" aria-hidden="true"><Camera/></span><div><h3>{t('صورة أو مستند المعاينة','Inspection photo or document')}</h3><p>{t('صورة من زيارة العقار أو تقرير المعاينة.','A photo from the property visit or the inspection report.')}</p></div></div>
    <PmFileBox draftKey={draftKey+':paper'} label={t('صورة أو مستند المعاينة','Inspection photo or document')} hint={t('ملف واحد اختياري.','One optional file.')} value={f.paper} onChange={paper=>change({paper})} onPending={pending('paper')} disabledReason={frozen?t('انتظر اكتمال الحفظ.','Wait for the save to finish.'):undefined}/></div>
  </div>
 </Section>;

 return <TaskPage title={request?t('نسخة جديدة من','New version of')+' '+text(request.number):t('طلب تعاقد جديد','New contract request')} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy}
  primary={{label:request?t('حفظ النسخة الجديدة','Save the new version'):t('إصدار العقد وإرساله للشؤون القانونية','Issue contract and send to Legal'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,
   disabledReason:f.receipt?undefined:!allowed()?t('تحتاج صلاحية إدارة طلبات التعاقد.','Contract request management permission is required.'):uploading?t('انتظر اكتمال رفع الملفات.','Wait for the files to finish uploading.'):undefined,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="cr-form" onSubmit={()=>{void submit();}}>
 {act.error&&<RevealedFailureBanner message={act.error} attempt={act.attempt} onClose={act.clear} onRetry={async()=>{if(!await submit())throw new UserFacingError('');}}/>}
 {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 {observed&&<PmCard title={t('القراءة الحالية','Current read')}><p>{text(observed.number)} · {t('النسخة','Version')} <bdi>{text(observed.version)}</bdi></p>{!!text(list(observed.versions)[0]?.change_note)&&<p className="pm-standard__text">{t('ما الذي تغيّر','What changed')}: {text(list(observed.versions)[0]?.change_note)}</p>}
  <Button tone="secondary" disabled={frozen} onClick={()=>{change({base:Number(observed.version)});setObserved(null);setMessage('');act.clear();}}>{t('متابعة إدخالي على النسخة','Continue my entries on version')} <bdi>{text(observed.version)}</bdi></Button></PmCard>}
 {f.receipt?<p role="status">{request?t('حُفظت النسخة الجديدة وأُرسلت إلى الشؤون القانونية.','The new version is saved and sent to Legal.'):t('صدر الطلب','The request is issued')+' '}{!request&&<bdi>{text(f.receipt.number)}</bdi>}{!request&&t(' وأُرسل إلى الشؤون القانونية.',' and sent to Legal.')}</p>:<fieldset disabled={frozen} className="cr-form__body">
 <p className="cr-lead">{request?t('يُحفظ ما تغيّر نسخةً جديدة وتُرسل إلى الشؤون القانونية تلقائياً. لا يُضاف شيء إلى الأشخاص أو الأملاك قبل اعتماد العقد.','Your changes are saved as a new version and sent to Legal by themselves. Nothing is added to People or Properties before the contract is approved.'):t('يُحفظ الطلب نسخةً أولى ويُرسل إلى الشؤون القانونية تلقائياً. لا يُضاف شيء إلى الأشخاص أو الأملاك قبل اعتماد العقد؛ ما لا تعرفه الآن يُكمل لاحقاً.','The request is saved as version 1 and sent to Legal by itself. Nothing is added to People or Properties before the contract is approved; what you do not know yet can be completed later.')}</p>
 <p className="cr-key"><span className="cr-key__swatch" aria-hidden="true"/>{t('المربعات الملوّنة مطلوبة للإرسال، والبيضاء اختيارية.','Tinted boxes are needed to send; white boxes are optional.')}</p>
 {request&&<div className="cr-cell" data-field-holder data-required id="cr-change-note-cell"><TextField id="cr-change-note" label={t('ما الذي تغيّر','What changed')} value={f.changeNote} onChange={changeNote=>change({changeNote})} textarea rows={2} maxLength={1000} error={tried&&!f.changeNote.trim()?t('اكتب ما تغيّر في هذه النسخة.','Write what changed in this version.'):undefined}/></div>}
 {ownerSection}{buildingsSection}{unitsSection}{termsSection}{responsibilitySection}{papersSection}
 </fieldset>}
 </StandardForm>
 <MissingFields items={missing} onClose={()=>setMissing([])}/>
 {askOwner&&<OwnerDetails draft={f} onClose={()=>setAskOwner(false)} onDone={async patch=>{const next={...f,owner:{...f.owner,...patch}};set(()=>next);setAskOwner(false);await send(next);}}/>}
 </TaskPage>;
}


/** Asked at Send, not up front (owner decision 6 Dec 2026): a new owner's identity, which an agreement needs. */
function OwnerDetails({draft,onClose,onDone}:{draft:EditorDraft;onClose:()=>void;onDone:(patch:Partial<OwnerDraft>)=>Promise<void>}){
 const {t,isAr}=usePmText(),form=useStandardForm();
 const [v,setV]=useState({id_type:draft.owner.id_type,id_number:draft.owner.id_number,birth_date:draft.owner.birth_date,phone:draft.owner.phone}),[tried,setTried]=useState(false),[busy,setBusy]=useState(false);
 const ready=!!ID_TYPE[v.id_type]&&v.id_number.trim().length>=4;
 return <Overlay open title={t('أكمل بيانات المالك','Complete the owner’s details')} onClose={()=>{if(!busy)onClose();}} closeBlocked={busy}
  primary={{label:t('حفظ البيانات والإرسال','Save the details and send'),busy,onClick:async()=>{setTried(true);if(!ready||!form.check())return;setBusy(true);try{await onDone({...v,id_number:v.id_number.trim()});}finally{setBusy(false);}}}}>
  <StandardForm form={form} className="cr-form cr-form__body">
   <p>{t('يُوقَّع العقد مع مالك معروف الهوية. أكمل هوية','The contract is signed with an identified owner. Complete the identity of')} <strong>{draft.owner.name||t('المالك','the owner')}</strong>{t('، ثم يُرسل الطلب.',', then the request is sent.')}</p>
   <div className="cr-grid">
    <Cell span={12} required><SearchPicker noRecent label={t('نوع الهوية','Identity type')} value={v.id_type} options={Object.keys(ID_TYPE).map(value=>({value,label:ID_TYPE[value]![isAr?0:1]}))} onChange={id_type=>setV(old=>({...old,id_type}))}/>{tried&&!ID_TYPE[v.id_type]&&<p className="standard-field__error" role="alert">{t('اختر نوع الهوية.','Choose the identity type.')}</p>}</Cell>
    <Cell span={12} required><TextField label={t('رقم الهوية','Identity number')} value={v.id_number} onChange={id_number=>setV(old=>({...old,id_number}))} dir="ltr" maxLength={40} error={tried&&v.id_number.trim().length<4?t('اكتب رقم الهوية، أربعة أحرف على الأقل.','Write the identity number, at least four characters.'):undefined}/></Cell>
    {!draft.owner.phone.trim()&&<Cell span={12}><TextField label={t('الجوال','Mobile')} value={v.phone} onChange={phone=>setV(old=>({...old,phone}))} type="tel" inputMode="tel" dir="ltr" maxLength={30}/></Cell>}
    <Cell span={12}><PmBirthDate label={t('تاريخ الميلاد','Date of birth')} value={v.birth_date} onChange={birth_date=>setV(old=>({...old,birth_date}))} max={adultBirthMax()}/></Cell>
   </div>
  </StandardForm>
 </Overlay>;
}
