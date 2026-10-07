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
import {useInventoryState,type InventoryDocument} from '@/lib/inventory/client';
import {buildPhotoReservationPdf} from '@/lib/reservations/pdf';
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
const client=row(201,'clients',{client_name:'عميل تجربة',client_phone:'0500000000',national_id:'1000000000',email:'sample@example.invalid',client_stage:'مهتم'});
const project=row(202,'all_projects',{project_name:'مشروع تجربة',project_parcels:[{parcel_reference:'A',plan_number:'003882',parcel_number:'026'}]});
const unit=row(203,'units',{unit_number:'11',unit_model:'B',unit_type:'فيلا',unit_area:250,total_price:1000000,unit_status:'available',project_id:project.id,parcel_reference:'A'});
const profile={id:id(10),is_admin:true,is_system:false,model_permissions:[],label_ar:'معاينة',label_en:'Preview'} as unknown as Profile;
const user={id:id(1),auth_uid:id(1),name_ar:'ممثل المطور التجريبي',name_en:'Sample representative',email:'sample@example.invalid',is_active:true,profile_id:profile.id,role_assignments:[]} as unknown as User;
const records=Object.fromEntries(models.map(m=>[m.id,[] as AppRecord[]]));
for(const r of [client,project,unit])records[r.model_id]!.push(r);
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
    const doc:InventoryDocument={id:id(401),unit_id:unit.id,transaction_id:id(402),kind:'reservation',language:'ar',created_at:at,file_id:null,template_json:r.template as Record<string,unknown>,snapshot:{...r.payload,...r.payload.document_fields as Record<string,unknown>,client_name:client.data.client_name,client_phone:client.data.client_phone,client_id_number:client.data.national_id,client_email:client.data.email,unit_number:'11',unit_model:'B',unit_area:250,unit_type:'فيلا',project_name:project.data.project_name,sales_rep:user.name_ar,reservation_number:'QA-0001',expires_at:new Date(Date.now()+2*86400000).toISOString()}};
    requests.set(r.requestId,doc);useInventoryState.setState({documents:[doc]});
    useAppStore.setState(s=>({records:{...s.records,[client.model_id]:[{...client,data:{...client.data,client_stage:'طلب حجز',client_status:'تم إنشاء طلب حجز'}}],[unit.model_id]:[{...unit,data:{...unit.data,unit_status:'requested_reservation',unit_stage:'طلب حجز'}}]}}));return doc;
   },preserve:async(doc:InventoryDocument)=>{
    preserveCount++;setCounts(c=>({...c,preserve:preserveCount}));
    if(preserveCount===1 && document.querySelector<HTMLInputElement>('[data-fail-storage]')?.checked)throw Error('Synthetic storage failure: retry the saved request.');
    const pdf=await buildPhotoReservationPdf(doc.template_json!,doc.snapshot);setOutput(URL.createObjectURL(pdf));return {...doc,file_id:id(403)};
   }};
 })[0];
 const currentClient=store.records[client.model_id]?.[0] ?? client;
 const currentUnit=store.records[unit.model_id]?.[0] ?? unit;
 return <HashRouter><ReservationActionsContext.Provider value={actions}><main style={{padding:24,maxWidth:1000,margin:'auto'}}><p>Disposable local QA · synthetic records · no live database</p><button onClick={()=>store.setLanguage(store.language==='ar'?'en':'ar')}>{store.language==='ar'?'EN':'AR'}</button><header style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><h1>Sales workspace</h1><SalesToolsMenu/></header><label><input type="checkbox" data-fail-storage checked={storageFail} onChange={e=>setStorageFail(e.target.checked)}/>Simulate first PDF storage failure</label><p>Generation calls: {counts.generate}; PDF attempts: {counts.preserve}; Client stage: {String(currentClient.data.client_stage)}; Client status: {String(currentClient.data.client_status ?? '—')}; Unit stage: {String(currentUnit.data.unit_stage ?? '—')}; Unit status: {String(currentUnit.data.unit_status)}</p>{output && <a href={output} download="reservation-qa-generated.pdf">Download QA generated PDF</a>}<CommercialPanel unit={currentUnit} isAr={store.language==='ar'}/></main></ReservationActionsContext.Provider></HashRouter>;
}
const rootEl=document.getElementById('root')!;
const old=(rootEl as HTMLElement & {__qaRoot?:{unmount:()=>void}}).__qaRoot;old?.unmount();
const root=createRoot(rootEl);(rootEl as HTMLElement & {__qaRoot?:typeof root}).__qaRoot=root;root.render(<Preview/>);
