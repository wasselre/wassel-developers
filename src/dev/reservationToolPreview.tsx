import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {HashRouter} from 'react-router-dom';
import {useAppStore} from '@/stores/appStore';
import {SEED_MODELS} from '@/data/seedModels';
import {supabase} from '@/lib/supabase';
import type {AppRecord,User,Profile} from '@/types';
import SalesToolsMenu from '@/pages/Sales/components/SalesToolsMenu';
import CommercialPanel from '@/pages/ProjectsInventory/CommercialPanel';
import {ReservationActionsContext} from '@/components/ReservationTool';
import {ReservationGateActionsContext,type ReservationGateActions} from '@/pages/ProjectsInventory/ReservationGates';
import {useInventoryState,type InventoryDocument} from '@/lib/inventory/client';
import {buildPhotoReservationPdf} from '@/lib/reservations/pdf';
import {clientDocumentFields,unitDocumentFields,projectForUnit,reservationExpiry,riyadhToday} from '@/lib/reservations/form';
import type {ReservationRequest} from '@/lib/reservations/client';
import '@/index.css';
if(!import.meta.env.DEV || supabase)throw Error('Synthetic reservation QA requires DEV with no database configured');
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const models=structuredClone(SEED_MODELS);
for(const [n,name] of ['offer_prices','reservations'].entries()) {
 if(!models.some(m=>m.name===name))models.push({...structuredClone(models.find(m=>m.name==='units')!),id:id(500+n),name,schema:{sections:[]}});
}
const m=(name:string)=>models.find(m=>m.name===name)!;
const at=new Date().toISOString();
const row=(n:number,name:string,data:Record<string,unknown>)=>({id:id(n),model_id:m(name).id,data,version:1,created_at:at,updated_at:at}) as AppRecord;
const client=row(201,'clients',{client_name:'عميل تجربة',phone_number:'0500000000',national_id:'1000000000',email:'sample@example.invalid',client_stage:'مهتم'});
const project=row(202,'all_projects',{project_name:'مشروع تجربة',project_parcels:[{parcel_reference:'A',plan_number:'003882',parcel_number:'026'}]});
const unit=row(203,'units',{unit_number:'11',unit_model:'B',unit_type:'فيلا',unit_area:250,total_price:1000000,unit_status:'available',project_id:project.id,parcel_reference:'A'});
const profile={id:id(10),is_admin:true,is_system:false,model_permissions:[],label_ar:'معاينة',label_en:'Preview'} as unknown as Profile;
const user={id:id(1),auth_uid:id(1),name_ar:'ممثل المطور التجريبي',name_en:'Sample representative',email:'sample@example.invalid',is_active:true,profile_id:profile.id,role_assignments:[]} as unknown as User;
const records=Object.fromEntries(models.map(m=>[m.id,[] as AppRecord[]]));
const project2=row(204,'all_projects',{project_name:'مشروع آخر'});
const unit2=row(205,'units',{unit_number:'22',unit_model:'C',unit_type:'فيلا',unit_area:300,total_price:1200000,unit_status:'available',project_id:project2.id});
const extraClients=Array.from({length:60},(_,i)=>row(600+i,'clients',{client_name:`عميل تجربة ${i+1}`,phone_number:`050${String(i+1).padStart(7,'0')}`}));
// Level Zero phase 4: a requested reservation on the second unit shows the
// confirmation gates (sent → signed form + payment evidence → confirm).
const gatedClient=row(206,'clients',{client_name:'عميل الحجز التجريبي',phone_number:'0500000099',client_stage:'طلب حجز'});
const gated=row(207,'reservations',{reservation_status:'draft',unit_id:unit2.id,client_id:gatedClient.id,agreed_price:1200000,reservation_amount:20000,payment_status:'pending',expires_at:new Date(Date.now()+2*86400000).toISOString()});
const refunded=row(208,'reservations',{reservation_status:'cancelled',unit_id:unit2.id,client_id:gatedClient.id,agreed_price:1200000,reservation_amount:20000,payment_status:'paid',payment_evidence_file_id:id(901),expires_at:new Date(Date.now()+86400000).toISOString()});
for(const r of [client,project,unit,project2,unit2,gatedClient,gated,refunded,...extraClients])records[r.model_id]!.push(r);
const gateFiles=[{id:id(901),name:'نموذج الحجز الموقّع.pdf'},{id:id(902),name:'إيصال التحويل.pdf'}];
const gateActions:ReservationGateActions={
 listFiles:async()=>gateFiles,
 run:async(action,txId,payload={})=>{
  const st=useAppStore.getState();const rm=m('reservations').id;const now=new Date().toISOString();
  const current=(st.records[rm]??[]).find(r=>r.id===txId)!;const d={...current.data};
  if(action==='mark_reservation_sent')Object.assign(d,{sent_at:now,sent_channel:payload.channel});
  else if(action==='attach_reservation_file')Object.assign(d,{[`${payload.kind}_file_id`]:payload.file_id,[`${payload.kind}_at`]:now});
  else if(action==='set_payment_method')d.payment_method=payload.payment_method;
  else if(action==='confirm_reservation'){if(!d.sent_at||!d.signed_document_file_id||!d.payment_evidence_file_id)throw Error('The reservation cannot be confirmed yet');d.reservation_status='confirmed';}
  else if(action==='request_refund')Object.assign(d,{refund_status:'requested',refund_amount:payload.refund_amount});
  else if(action==='approve_refund')d.refund_status='approved';
  else if(action==='mark_refund_paid')d.refund_status='paid';
  useAppStore.setState(s=>({records:{...s.records,[rm]:(s.records[rm]??[]).map(r=>r.id===txId?{...r,data:d,version:(r.version??1)+1}:r)}}));
 },
};
useAppStore.setState({initialized:true,models,records,users:[user],profiles:[profile],currentUserId:user.id,language:'ar'});
useInventoryState.setState({ready:true,loading:false,error:null,documents:[],events:[],discountLimit:0,serverTime:at});
function Preview(){
 const store=useAppStore();const [counts,setCounts]=useState({generate:0,preserve:0});const [output,setOutput]=useState('');
 const [storageFail,setStorageFail]=useState(true);
 const actions=useState(()=>{
  const requests=new Map<string,InventoryDocument>();let generateCount=0,preserveCount=0;
  return {generate:async(r:ReservationRequest)=>{
    if(requests.has(r.requestId))return requests.get(r.requestId)!;
    generateCount++;setCounts(c=>({...c,generate:generateCount}));
    const state=useAppStore.getState();const chosenClient=(state.records[client.model_id]??[]).find(c=>c.id===r.payload.client_id)!;const chosenUnit=(state.records[unit.model_id]??[]).find(u=>u.id===r.unitId)!;
    const chosenProject=projectForUnit(chosenUnit,state.records[project.model_id]??[]);
    const doc:InventoryDocument={id:id(401),unit_id:chosenUnit.id,transaction_id:id(402),kind:'reservation',language:'ar',created_at:at,file_id:null,template_json:r.template as Record<string,unknown>,snapshot:{...r.payload,...chosenUnit.data,...clientDocumentFields(chosenClient),...r.payload.document_fields as Record<string,unknown>,...unitDocumentFields(chosenUnit,chosenProject),reservation_date:riyadhToday(),agreed_price:chosenUnit.data.total_price,sales_rep:user.name_ar,reservation_number:'QA-0001',expires_at:reservationExpiry(riyadhToday(),Number(r.payload.reservation_days))}};
    requests.set(r.requestId,doc);useInventoryState.setState({documents:[doc]});
    useAppStore.setState(s=>({records:{...s.records,[client.model_id]:(s.records[client.model_id]??[]).map(c=>c.id===chosenClient.id?{...c,data:{...c.data,client_stage:'طلب حجز',client_status:'تم إنشاء طلب حجز'}}:c),[unit.model_id]:(s.records[unit.model_id]??[]).map(u=>u.id===chosenUnit.id?{...u,data:{...u.data,unit_status:'requested_reservation',unit_stage:'طلب حجز'}}:u)}}));return doc;
   },preserve:async(doc:InventoryDocument)=>{
    preserveCount++;setCounts(c=>({...c,preserve:preserveCount}));
    if(preserveCount===1 && document.querySelector<HTMLInputElement>('[data-fail-storage]')?.checked)throw Error('Synthetic storage failure: retry the saved request.');
    const pdf=await buildPhotoReservationPdf(doc.template_json!,doc.snapshot);setOutput(URL.createObjectURL(pdf));return {...doc,file_id:id(403)};
   }};
 })[0];
 const currentClient=store.records[client.model_id]?.[0] ?? client;
 const currentUnit=store.records[unit.model_id]?.[0] ?? unit;
 const currentUnit2=(store.records[unit2.model_id]??[]).find(u=>u.id===unit2.id) ?? unit2;
 const admin=store.profiles[0]?.is_admin!==false;
 const gatesPanel=<section style={{marginTop:32}}><h2>Reservation gates (Level Zero phase 4) · unit 22</h2><label><input type="checkbox" checked={admin} onChange={e=>useAppStore.setState(s=>({profiles:s.profiles.map(p=>({...p,is_admin:e.target.checked}))}))}/> Preview as someone who may confirm reservations</label><ReservationGateActionsContext.Provider value={gateActions}><CommercialPanel unit={currentUnit2} isAr={store.language==='ar'}/></ReservationGateActionsContext.Provider></section>;
 return <HashRouter><ReservationActionsContext.Provider value={actions}><main style={{padding:24,maxWidth:1000,margin:'auto'}}><p>Disposable local QA · synthetic records · no live database</p><button onClick={()=>store.setLanguage(store.language==='ar'?'en':'ar')}>{store.language==='ar'?'EN':'AR'}</button><header style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><h1>Sales workspace</h1><SalesToolsMenu/></header><label><input type="checkbox" data-fail-storage checked={storageFail} onChange={e=>setStorageFail(e.target.checked)}/>Simulate first PDF storage failure</label><p>Generation calls: {counts.generate}; PDF attempts: {counts.preserve}; Client stage: {String(currentClient.data.client_stage)}; Client status: {String(currentClient.data.client_status ?? '—')}; Unit stage: {String(currentUnit.data.unit_stage ?? '—')}; Unit status: {String(currentUnit.data.unit_status)}</p>{output && <a href={output} download="reservation-qa-generated.pdf">Download QA generated PDF</a>}<CommercialPanel unit={currentUnit} isAr={store.language==='ar'}/>{gatesPanel}</main></ReservationActionsContext.Provider></HashRouter>;
}
const rootEl=document.getElementById('root')!;
const old=(rootEl as HTMLElement & {__qaRoot?:{unmount:()=>void}}).__qaRoot;old?.unmount();
const root=createRoot(rootEl);(rootEl as HTMLElement & {__qaRoot?:typeof root}).__qaRoot=root;root.render(<Preview/>);
