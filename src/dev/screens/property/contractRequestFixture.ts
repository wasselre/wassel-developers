/** Synthetic contract requests (app_pm_contract_request*, 20261205140000) for the properties preview; no network. */
import type {ContractRequestAction,PmApi,Portfolio,Row} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {ME} from './fixture';

type Stage='under_legal_review'|'awaiting_owner'|'approved'|'owner_declined';
interface Req extends Row{id:string;number:string;status:'open'|'approved'|'owner_declined';version:number;legal:string;data:Row;versions:Row[];papers:Row[];handoffs:Row[];start_steps:Record<string,boolean>}

const TERMS={starts_on:'2027-01-01',ends_on:'2028-12-31',fee_basis:'percent_of_collected',fee_percent:5,fee_fixed:null,vat_percent:15,repair_limit:1000,reserve_amount:0,can_collect_rent:true,can_sign_leases:true,can_market:true};
const DATA={owner:{kind:'person',name_ar:'مالك تجريبي',name_en:'SYNTHETIC owner',phone:'0551234567',id_type:'national_id',id_number:'1000000001'},
 buildings:[{key:'b1',name_ar:'عمارة تجريبية',name_en:'SYNTHETIC building',building_number:'T-1',city:'الرياض',district:'النرجس',common_areas:[{key:'pool',label_ar:'مسبح',label_en:'Pool'},{key:'parking',label_ar:'مواقف',label_en:'Parking'}]}],
 units:[{key:'u1',building_key:'b1',label:'شقة 1',floor:'1',area:120,bedrooms:3,unit_type:'شقة',state:'leased'},{key:'u2',building_key:'b1',label:'شقة 2',floor:'2',area:110,bedrooms:2,unit_type:'شقة',state:'vacant_ready'},{key:'u3',building_key:'b1',label:'شقة 3',floor:'3',area:95,bedrooms:2,unit_type:'شقة',state:'needs_preparation'}],
 terms:TERMS,note:'SYNTHETIC assessment: the building is in good condition; the roof needs a check.'};
/** Property settings as the agreements preview reads them (the standard clauses the contract prints). */
const SETTINGS:Row={rent_enabled:false,rent_rules_note:'',portals:{owner:false,tenant:false,contractor:false},reminder_days:[3,0],lease_notice_days:60,agreement_notice_days:60,
 contract_clauses:'SYNTHETIC البند الأول: يلتزم المكتب بإدارة العقار بعناية الشخص المعتاد.\nSYNTHETIC البند الثاني: يُخطر أي طرف الآخر كتابةً قبل 60 يوماً من إنهاء العقد.\nSYNTHETIC البند الثالث: تخضع هذه الاتفاقية لأنظمة المملكة العربية السعودية.',can_change:false};
const STEPS=['keys','inspection','leases','rent'];
/** Two registered sample buildings the request form can pick («مبنى مسجّل»), as app_pm_portfolio lists buildings. */
const REGISTERED:Row[]=[
 {id:'synthetic-registered-1',name:'برج تجريبي مسجّل',name_en:'SYNTHETIC registered tower',number:'R-10',city:'الرياض',district:'العليا',address:'SYNTHETIC شارع تجريبي 10',common_areas:[{key:'gym',label_ar:'نادٍ رياضي',label_en:'Gym'}],manager:null,units:4},
 {id:'synthetic-registered-2',name:'مجمع تجريبي مسجّل',name_en:'SYNTHETIC registered compound',number:'R-20',city:'جدة',district:'الروضة',address:'SYNTHETIC شارع تجريبي 20',common_areas:[],manager:null,units:2}];

/**
 * `negotiate: false` is the Property manager of migration 20261205140000 (opens requests and sends them to Legal only);
 * `fail: 'settings'` makes the settings read fail, so the contract prints its placeholder.
 */
export function contractRequestFixture(o:{status:string;view:boolean;fail:string;approve?:boolean;negotiate?:boolean;base?:PmApi}){
 const calls:Array<{name:string;args:unknown[]}>=[],log=(name:string,args:unknown[])=>calls.push({name,args:structuredClone(args)});
 let serial=3;const now=()=>new Date().toISOString(),person={id:ME.id,name:ME.name,name_en:ME.name_en};
 const handoff=(version:number,status='open',outcome:string|null=null):Row=>({id:'synthetic-cr-handoff-'+(++serial),status,outcome,answer:outcome==='changes_required'?{notes:'SYNTHETIC: write the notice period as 60 days.'}:{},answered_mode:status==='answered'?'workspace':null,source_version:version,agreement_version:version,opened_at:now(),opened_by:person,evidence_date:null,evidence_by:null,reason:null,visible:true});
 // Each version keeps its own data; the older ones of the sample differ in the fee, so their contracts differ.
 const version=(v:number,note:string|null,data:Row,latest:boolean):Row=>({version:v,change_note:note,created_at:now(),created_by:person,owner_party_id:null,
  data:latest?structuredClone(data):{...structuredClone(data),terms:{...(data.terms as Row),fee_percent:4}},contract_file:{id:'synthetic-contract-v'+v,name:'contract-v'+v+'.pdf'}});
 const make=(id:string,number:string,stage:Stage,v:number):Req=>({id,number,status:stage==='approved'?'approved':stage==='owner_declined'?'owner_declined':'open',version:v,legal:stage==='under_legal_review'?'open':'cleared',
  data:structuredClone(DATA),versions:Array.from({length:v},(_,i)=>version(v-i,v-i===1?null:'SYNTHETIC change '+(v-i),DATA,i===0)),papers:[{id:'p1',file_id:'synthetic-photo',name:'inspection-roof.jpg',kind:'photo',role:'inspection',added_at:now(),added_by:person}],
  handoffs:Array.from({length:v},(_,i)=>handoff(v-i,i===0&&stage==='under_legal_review'?'open':'answered',i===0?(stage==='under_legal_review'?null:'cleared'):'changes_required')),
  signed_version:stage==='approved'?v:null,responsibility_starts_on:stage==='approved'?'2027-01-01':null,decline_reason:stage==='owner_declined'?'SYNTHETIC: the owner chose another office':null,
  responsible:person,responsible_user_id:ME.id,created_by:person,created_at:now(),updated_at:now(),started_at:null,start_steps:stage==='approved'?{keys:true}:{},
  agreement:stage==='approved'?{id:'agreement-1',number:number}:null,result:stage==='approved'?{missing:[{item:'unit_lease',label:'شقة 1'},{item:'unit_ready',label:'شقة 2'}]}:null});
 const rows:Req[]=o.status==='empty'?[]:[make('cr-1','CR-0001','under_legal_review',2),make('cr-2','CR-0002','awaiting_owner',1),make('cr-3','CR-0003','approved',3),make('cr-4','CR-0004','owner_declined',1)];
 const manage=!o.view,negotiate=o.negotiate!==false&&!o.view,approve=o.approve!==false&&!o.view;
 const stage=(r:Req):Stage=>r.status==='approved'?'approved':r.status==='owner_declined'?'owner_declined':r.legal==='cleared'?'awaiting_owner':'under_legal_review';
 // As app_pm_contract_request's `can`: new versions, withdraw, the signed copy and the decline need negotiate; the sample's responsible employee is the reader.
 const can=(r:Req)=>({edit:negotiate&&manage&&r.status==='open',send:manage&&r.status==='open'&&['none','refused','stale'].includes(r.legal),withdraw:negotiate&&manage&&r.status==='open'&&r.legal==='open',
  sign:negotiate&&r.status==='open'&&r.legal==='cleared',decline:negotiate&&r.status==='open',approve:approve&&r.status==='open'&&r.legal==='cleared'&&r.signed_version===r.version,
  start:r.status==='approved'&&!r.started_at&&(r.responsible_user_id===ME.id||negotiate)});
 const row=(r:Req)=>({...structuredClone(r),stage:stage(r),owner:String((r.data.owner as Row)?.name_ar??'SYNTHETIC owner'),units:(((r.data.units??[]) as Row[]).length+((r.data.unit_counts??[]) as Row[]).reduce((n,c)=>n+(Number(c.count)||0),0)+((r.data.existing_units??[]) as Row[]).length),buildings:(r.data.buildings as Row[]).length,
  starts_on:(r.data.terms as Row).starts_on,signed:r.signed_version===r.version,can:can(r)});
 // The list carries no start steps (app_pm_contract_requests' row), so Today reads them from each request.
 // The real list row carries start_steps too (pm_contract_request_row), so Today shows progress without reading each request.
 const listRow=(r:Req)=>row(r);
 const read=async<T,>(value:T)=>{if(o.status==='loading')return new Promise<T>(()=>undefined);if(o.status==='no-access')throw new Error('permission_required: pm.requests.view');if(o.status==='failed')throw new Error('SIMULATED private request read');return structuredClone(value);};
 // As pm_contract_request_data: a new owner needs an identity; a registered building is stored back with its registered facts.
 const portfolio=async(filters:Row={},offset=0):Promise<Portfolio>=>{const value=o.base?await o.base.portfolio(filters,offset).catch(()=>null):null;return {...(value??{total:0,units:[],counts:{occupancy:{},readiness:{},marketing:{},lease_state:{},total:0},can:{}} as unknown as Portfolio),buildings:[...structuredClone(REGISTERED),...(value?.buildings??[])]};};
 const cleanData=async(body:Row):Promise<Row>=>{
  const data=structuredClone((body.data??{}) as Row),owner=(data.owner??{}) as Row;
  if(!body.owner_party_id&&(!['national_id','iqama','passport','commercial_registration','other'].includes(String(owner.id_type??''))||String(owner.id_number??'').trim().length<4))throw new Error('party_identity: Choose the identity type and write its number');
  const known=(await portfolio()).buildings,seen=new Set<string>();
  data.buildings=((data.buildings??[]) as Row[]).map(b=>{if(!b.building_id)return b;const id=String(b.building_id),row=known.find(x=>String(x.id)===id);if(!row)throw new Error('building_not_found: This building is not available');if(seen.has(id))throw new Error('request_shape: Each building is listed once');seen.add(id);
   return {key:b.key,building_id:id,name_ar:row.name,name_en:row.name_en,building_number:row.number,city:row.city,district:row.district,address:row.address,common_areas:row.common_areas??[]};});
  return data;};
 const get=(id:string)=>{const r=rows.find(x=>x.id===id);if(!r)throw new Error('contract_request_not_found: This contract request is not available');return r;};
 const api:Pick<PmApi,'contractRequests'|'contractRequest'|'contractRequestAction'|'settings'|'portfolio'>={
  portfolio:async(filters,offset)=>{log('portfolio',[filters]);return portfolio(filters,offset);},
  contractRequests:async filters=>{log('contractRequests',[filters]);const mine=filters.ready==='me';return read({requests:rows.filter(r=>!mine||(r.status==='approved'&&!r.started_at)).map(listRow),can:{manage,negotiate,approve}});},
  contractRequest:async id=>{log('contractRequest',[id]);return read(row(get(id)));},
  settings:async()=>{log('settings',[]);if(o.fail==='settings')throw new Error('SIMULATED private settings read');return structuredClone(SETTINGS);},
  contractRequestAction:async(action:ContractRequestAction,body:Row)=>{log('contractRequestAction',[action,body]);if(o.view)throw new Error('permission_required: pm.requests.manage');if(o.fail==='refused')throw new Error('contract_request_state: This request is already closed');
   await new Promise(resolve=>setTimeout(resolve,150));
   if(action==='create'){const data=await cleanData(body),id='cr-'+(++serial),r:Req={...make(id,'CR-'+String(serial).padStart(4,'0'),'under_legal_review',1),data};r.versions=[version(1,null,r.data,true)];rows.unshift(r);return {ok:true,id,number:r.number,version:1};}
   const r=get(String(body.id));
   if(body.expected_version!==undefined&&Number(body.expected_version)!==r.version)throw new Error('stale: Someone changed this request; read it again');
   if(action==='start'||action==='start_step'){
    if(r.status!=='approved')throw new Error('contract_request_state: This request is not approved');
    if(r.responsible_user_id!==ME.id&&!negotiate)throw new Error('permission_required: pm.requests.negotiate');
    if(action==='start'){r.started_at=now();return {ok:true};}
    if(!STEPS.includes(String(body.step))||typeof body.done!=='boolean')throw new Error('request_start_step: Choose a step and whether it is done');
    if(o.fail==='start-step')throw new Error('SIMULATED start step transport');
    if(r.started_at)throw new Error('contract_request_state: The management has already started');
    r.start_steps={...r.start_steps,[String(body.step)]:body.done};return {ok:true,start_steps:structuredClone(r.start_steps)};
   }
   if(r.status!=='open')throw new Error('contract_request_state: This request is already closed');
   if(['edit','withdraw','sign','decline'].includes(action)&&!negotiate)throw new Error('permission_required: pm.requests.negotiate');
   if(action==='edit'){if(!String(body.change_note??'').trim())throw new Error('request_change_note: Write what changed in this version');const data=await cleanData(body);r.version+=1;r.data=data;r.legal='open';r.versions.unshift(version(r.version,String(body.change_note),r.data,true));r.handoffs.unshift(handoff(r.version));return {ok:true,version:r.version};}
   if(action==='send'){r.legal='open';r.handoffs.unshift(handoff(r.version));return {ok:true};}
   if(action==='withdraw'){r.legal='none';(r.handoffs[0] as Row).status='withdrawn';return {ok:true};}
   if(action==='sign'){if(r.legal!=='cleared')throw new Error('request_not_cleared: Legal has not cleared this version yet');if(!body.responsibility_starts_on)throw new Error('request_responsibility_date: Choose the date the office takes responsibility');r.signed_version=r.version;r.responsibility_starts_on=body.responsibility_starts_on;r.signed_by=person;r.signed_at=now();r.papers.unshift({id:'signed-'+r.version,file_id:String(body.file_id),name:'signed-v'+r.version+'.pdf',kind:'contract',role:'signed_v'+r.version,added_at:now(),added_by:person});return {ok:true};}
   if(action==='decline'){if(String(body.reason??'').trim().length<3)throw new Error('reason_required: Write the reason');r.status='owner_declined';r.decline_reason=body.reason;r.declined_by=person;r.declined_at=now();return {ok:true};}
   if(action==='approve'){if(r.signed_version!==r.version)throw new Error('request_not_signed: Upload the signed copy of this version first');r.status='approved';r.agreement={id:'agreement-1',number:r.number};r.result={missing:[{item:'unit_lease',label:'شقة 1'}]};r.approved_by=person;r.approved_at=now();r.start_steps={};return {ok:true,agreement_id:'agreement-1'};}
   throw new Error('unknown_action: Unknown action');
  }};
 return {api,calls,controls:{
  /** Legal clears the request's current version (what the Legal workspace does). */
  clear:(id:string)=>{const r=get(id);r.legal='cleared';Object.assign(r.handoffs[0] as Row,{status:'answered',outcome:'cleared'});},
  changes:(id:string)=>{const r=get(id);r.legal='changes_required';Object.assign(r.handoffs[0] as Row,{status:'answered',outcome:'changes_required',answer:{notes:'SYNTHETIC: write the notice period as 60 days.'}});},
  actor:()=>useAppStore.getState().currentUserId}};
}
