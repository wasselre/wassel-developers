import { boundedSelection } from '@/lib/records/largeCollections';
import { useCollectionPagination } from '@/lib/records/useCollectionPagination';
import CollectionPager from '@/components/ui/CollectionPager';
import { createContext,useContext,useEffect,useMemo,useRef,useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import { useNavigate } from 'react-router-dom';
import { FileText,Download,CheckCircle2 } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { useAppStore } from '@/stores/appStore';
import { useApplyViewScope,usePermission } from '@/hooks/usePermission';
import { modelByName } from '@/lib/projects/projectView';
import { isOpenForSale,linkedId } from '@/lib/inventory/commercial';
import { openInventoryPdf } from '@/lib/inventory/documents';
import { refreshInventory,useInventoryState,type InventoryDocument } from '@/lib/inventory/client';
import { listTemplatesForModel,type DocumentTemplateBinding } from '@/lib/documents/templateRegistry';
import { supabase } from '@/lib/supabase';
import { buildPhotoReservationTemplate,PHOTO_TERMS,RESERVATION_BANK } from '@/lib/reservations/template';
import { reservationDocumentHtml,buildPhotoReservationPdf } from '@/lib/reservations/pdf';
import { clientDocumentFields,unitDocumentFields,projectForUnit,riyadhToday,reservationExpiry } from '@/lib/reservations/form';
import { generateReservation,saveReservationPdf,ReservationRequestRejected,type ReservationRequest } from '@/lib/reservations/client';
import './reservationTool.css';

export interface ReservationToolProps {
  unitId?: string; clientId?: string; onClose:()=>void;
  /** Explicit dependency injection for disposable local QA; production uses real RPCs. */
  actions?: {generate:(r:ReservationRequest)=>Promise<InventoryDocument>;preserve:(d:InventoryDocument)=>Promise<InventoryDocument>};
}
export const ReservationActionsContext=createContext<ReservationToolProps['actions']>(undefined);
function fitPreview(frame:HTMLIFrameElement){
  const body=frame.contentDocument?.body;
  if(!body)return;
  body.style.setProperty('zoom',String(frame.clientWidth/794));
  frame.style.height=`${Math.ceil(body.firstElementChild?.getBoundingClientRect().height??1123)}px`;
}
export default function ReservationTool({unitId: initialUnitId,clientId:initialClientId,onClose,actions:propActions}:ReservationToolProps) {
  const contextActions=useContext(ReservationActionsContext);
  const actions=propActions??contextActions;
  const store = useAppStore(); const isAr=store.language==='ar';
  const t=(ar:string,en:string)=>isAr?ar:en;
  const navigate=useNavigate();
  const inventory=useInventoryState();
  const cm=modelByName(store.models,'clients'),um=modelByName(store.models,'units'),pm=modelByName(store.models,'all_projects'),rm=modelByName(store.models,'reservations');
  const clients=useApplyViewScope(cm,cm ? store.records[cm.id]??[] : []);
  const units=useApplyViewScope(um,um ? store.records[um.id]??[] : []);
  const projects=useApplyViewScope(pm,pm ? store.records[pm.id]??[] : []);
  const canCreate=usePermission(rm?.id??'','create');
  const [clientId,setClientId]=useState(initialClientId??'');
  const [unitId,setUnitId]=useState(initialUnitId??'');
  const [clientQuery,setClientQuery]=useState(''); const [unitQuery,setUnitQuery]=useState('');
  const client=clients.find(c=>c.id===clientId),unit=units.find(u=>u.id===unitId);
  const project=projectForUnit(unit,projects);
  const [date,setDate]=useState(riyadhToday); const [days,setDays]=useState('2');
  const [price,setPrice]=useState(''); const [amount,setAmount]=useState('20000');
  const [fields,setFields]=useState<Record<string,string>>({...RESERVATION_BANK});
  const [clause4,setClause4]=useState(PHOTO_TERMS[3]); const [clause5,setClause5]=useState(PHOTO_TERMS[4]);
  const [templates,setTemplates]=useState<DocumentTemplateBinding[]>([]); const [templateId,setTemplateId]=useState('');
  const [savedTemplate,setSavedTemplate]=useState<JSONContent|null>(null); const [templateLoading,setTemplateLoading]=useState(false);
  const [busy,setBusy]=useState(false); const [error,setError]=useState<string|null>(null); const [created,setCreated]=useState<InventoryDocument|null>(null);
  const pendingRequest=useRef<ReservationRequest|null>(null);
  const requestInFlight=useRef(false);
  const previewFrame=useRef<HTMLIFrameElement>(null);
  useEffect(()=>{const frame=previewFrame.current;if(!frame)return;const observer=new ResizeObserver(()=>fitPreview(frame));observer.observe(frame);return()=>observer.disconnect();},[]);
  useEffect(()=>{if(!actions) void refreshInventory();},[actions]);
  useEffect(()=>{setFields(f=>({...f,...clientDocumentFields(client)}));},[clientId]);
  useEffect(()=>{setPrice(String(unit?.data.total_price??''));setFields(f=>({...f,...unitDocumentFields(unit,project)}));},[unitId,project?.id]);
  useEffect(()=>{
    let alive=true;
    if(rm && !actions) void listTemplatesForModel(rm.id).then(rows=>{if(alive) {setTemplates(rows);setTemplateId(rows.find(r=>r.is_default && r.template_key==='alkhoyool_reservation_photo')?.id??'');}}).catch(e=>{if(alive)setError(String(e));});
    return()=>{alive=false;};
  },[rm?.id,actions]);
  useEffect(()=>{
    let alive=true; setSavedTemplate(null);setError(null);
    const binding=templates.find(t=>t.id===templateId);
    setTemplateLoading(!!binding);
    if(binding && supabase) void supabase.from('wassel_documents').select('content_json').eq('file_id',binding.file_id).single().then(({data,error})=>{
      if(!alive)return;
      setTemplateLoading(false);
      if(error)setError(error.message); else setSavedTemplate(data?.content_json as JSONContent);
    });
    return()=>{alive=false;};
  },[templateId,templates]);
  const template=useMemo(()=>savedTemplate??buildPhotoReservationTemplate({4:clause4,5:clause5}),[savedTemplate,clause4,clause5]);
  let expiry='';try{expiry=reservationExpiry(date,Number(days));}catch{/* validation below */}
  const clientFields=clientDocumentFields(client),unitFields=unitDocumentFields(unit,project);
  const unitTypeLabels=um?.schema.sections.flatMap(s=>s.fields).find(f=>f.name==='unit_type')?.options?.find(o=>o.value===unit?.data.unit_type);
  const previewValues={...fields,...unit?.data,...clientFields,...unitFields,unit_type_labels:unitTypeLabels,
    // Missing client/legal facts may be supplied for this document only.
    ...Object.fromEntries(Object.entries(fields).filter(([k])=> !['client_name','unit_number','unit_area','unit_model','project_name'].includes(k))),
    agreed_price:price,reservation_amount:amount,reservation_date:date,reservation_days:days,expires_at:expiry,
    sales_rep:store.users.find(u=>u.id===store.currentUserId)?.name_ar??'',reservation_number:t('يُخصص عند الإنشاء','Assigned when created')};
  const sourceHtml=reservationDocumentHtml((created?.template_json as JSONContent|null)??template,created?.snapshot??previewValues,!created);
  const previewHtml=`<!doctype html><html><head><meta charset="utf-8"><style>@font-face{font-family:'Alkhoyool Arabic';src:url('/fonts/alkhoyool-arabic.otf');font-weight:400}@font-face{font-family:'Alkhoyool Arabic';src:url('/fonts/alkhoyool-arabic-bold.otf');font-weight:700}body{margin:0;background:#ece9e3}.reservation-paper{margin:auto}</style></head><body>${sourceHtml}</body></html>`;
  const setField=(key:string,value:string)=>setFields(f=>({...f,[key]:value}));
  const input=(key:string,ar:string,en:string,required=false)=> <label>{t(ar,en)}<input value={fields[key]??''} readOnly={!!clientFields[key]} onChange={e=>setField(key,e.target.value)} required={required} maxLength={250} /></label>;
  const canSubmit=canCreate && !!client && !!unit && isOpenForSale(unit) && !!expiry && Number(price)>0 && Number(amount)>=0 && !templateLoading && (!templateId || !!savedTemplate) && !busy && (!!actions || inventory.ready);
  const create=async()=>{
    if(requestInFlight.current)return;
    requestInFlight.current=true;setBusy(true);setError(null);
    try{
      let doc=created;
      if(!doc){
        const document_fields=Object.fromEntries(['client_id_number','client_email','client_phone','plan_number','parcel_number','bank_name','bank_account_name','bank_iban'].map(k=>[k,fields[k]??'']));
        // Keep the same immutable request after an ambiguous RPC/network failure.
        pendingRequest.current??={requestId:crypto.randomUUID(),unitId,payload:{client_id:clientId,sales_rep:store.currentUserId,agreed_price:Number(price),reservation_amount:Number(amount),payment_status:'pending',reservation_date:date,reservation_days:Number(days),document_fields,template_id:templateId||undefined},template};
        doc=await (actions?.generate??generateReservation)(pendingRequest.current);setCreated(doc);
      }
      const saved=await (actions?.preserve??saveReservationPdf)(doc);setCreated(saved);
      store.addToast(t('تم إنشاء طلب الحجز والمستند','Reservation request and document created'),'success');
    }catch(e){if(e instanceof ReservationRequestRejected)pendingRequest.current=null;setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);requestInFlight.current=false;}
  };
  const previewPdf=async()=>{
    setBusy(true);setError(null);
    try{const pdf=await buildPhotoReservationPdf(template,previewValues,true);const url=URL.createObjectURL(pdf);const a=document.createElement('a');a.href=url;a.download='alkhoyool-reservation-preview.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(e){setError(String(e));}finally{setBusy(false);}
  };
  const locked=!!created || !!pendingRequest.current;
  const clientSearch = useMemo(() => new Map(clients.map(c => [c.id, Object.values(clientDocumentFields(c)).join(' ').toLowerCase()])), [clients]);
  const clientMatches = useMemo(() => clients.filter(c => clientSearch.get(c.id)?.includes(clientQuery.trim().toLowerCase())), [clients, clientSearch, clientQuery]);
  const clientPage = useCollectionPagination(clientMatches, clientQuery, 50);
  const filteredClients = boundedSelection(clientPage.items, clients, clientId);
  const unitSearch = useMemo(() => new Map(units.map(u => [u.id, [u.data.unit_number, u.data.unit_code, projectForUnit(u,projects)?.data.project_name].join(' ').toLowerCase()])), [units, projects]);
  const unitMatches = useMemo(() => units.filter(u => isOpenForSale(u) && unitSearch.get(u.id)?.includes(unitQuery.trim().toLowerCase())), [units, unitSearch, unitQuery]);
  const unitPage = useCollectionPagination(unitMatches, unitQuery, 50);
  const filteredUnits = boundedSelection(unitPage.items, units, unitId);
  return <Modal open onClose={()=>{if(!busy)onClose();}} title={t('إنشاء حجز وحدة سكنية','Create unit reservation')} maxWidth="max-w-6xl">
    <div className="reservation-tool" dir={isAr?'rtl':'ltr'}>
      <div className="reservation-tool-fields">
        {error && <p role="alert" className="reservation-error">{error}</p>}
        {created && <div role="status" className="reservation-success"><CheckCircle2 size={18}/>{t('تم تسجيل طلب حجز للعميل والوحدة. التأكيد خطوة مستقلة.','Client and unit updated to Requested reservation. Confirmation is a separate action.')}</div>}
        {!canCreate && <p role="alert">{t('لا تملك صلاحية إنشاء الحجز','You do not have permission to create a reservation.')}</p>}
        <form onSubmit={e=>{e.preventDefault();void create();}}>
          <fieldset disabled={busy||locked||!canCreate}>
            <label>{t('العميل','Client')}<input type="search" aria-label={t('البحث عن العميل','Search clients')} placeholder={t('الاسم أو رقم الجوال','Name or phone')} value={clientQuery} onChange={e=>setClientQuery(e.target.value)}/><select required value={clientId} onChange={e=>setClientId(e.target.value)}><option value="">{t('اختر العميل','Choose client')}</option>{filteredClients.map(c=><option value={c.id} key={c.id}>{clientDocumentFields(c).client_name} · {clientDocumentFields(c).client_phone}</option>)}</select>{clientMatches.length > 50 && <CollectionPager pagination={clientPage} isAr={isAr} compact />}</label>
            <label>{t('الوحدة','Unit')}<input type="search" aria-label={t('البحث عن الوحدة','Search units')} placeholder={t('المشروع أو رقم الوحدة','Project or unit number')} value={unitQuery} onChange={e=>setUnitQuery(e.target.value)}/><select required value={unitId} onChange={e=>setUnitId(e.target.value)}><option value="">{t('اختر الوحدة','Choose unit')}</option>{filteredUnits.map(u=><option value={u.id} key={u.id}>{String(projectForUnit(u,projects)?.data.project_name??'')} · {String(u.data.unit_number??u.data.unit_code??u.id)}</option>)}</select>{unitMatches.length > 50 && <CollectionPager pagination={unitPage} isAr={isAr} compact />}</label>
            <div className="reservation-pair">{input('client_id_number','رقم الهوية','ID number')}{input('client_email','الإيميل','Email')}</div>
            {!clientFields.client_phone && input('client_phone','رقم الجوال','Phone',true)}
            <div className="reservation-pair"><label>{t('تاريخ الحجز','Reservation date')}<input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>{t('مدة الحجز (أيام)','Reservation duration (days)')}<input required type="number" min={1} max={90} step={1} value={days} onChange={e=>setDays(e.target.value)}/></label></div>
            <div className="reservation-pair"><label>{t('قيمة الوحدة غير شاملة الضريبة','Unit price excluding tax')}<input required type="number" min={0.01} step="0.01" value={price} onChange={e=>setPrice(e.target.value)}/></label><label>{t('رسوم الحجز شاملة الضريبة','Reservation fee including tax')}<input required type="number" min={0} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label></div>
            <div className="reservation-pair">{input('plan_number','رقم المخطط','Plan number')}{input('parcel_number','رقم البلك / القطعة','Block / parcel number')}</div>
            <label>{t('قالب المستند','Document template')}<select value={templateId} onChange={e=>setTemplateId(e.target.value)}><option value="">{t('النموذج المصور المرفق','Provided photographed form')}</option>{templates.map(v=><option key={v.id} value={v.id}>{isAr?v.label_ar:v.label_en}</option>)}</select></label>
            {!templateId && <details><summary>{t('نص النموذج','Form text')}</summary><p>{t('الأجزاء غير الواضحة محفوظة باللون الأحمر كما في النص المعتمد.','The unclear parts are retained in red as requested.')}</p><label>{t('البند 4','Clause 4')}<textarea required value={clause4} onChange={e=>setClause4(e.target.value)}/></label><label>{t('البند 5','Clause 5')}<textarea required value={clause5} onChange={e=>setClause5(e.target.value)}/></label></details>}
            <details open><summary>{t('بيانات البنك في النموذج','Bank details in the form')}</summary>{input('bank_name','اسم البنك','Bank name',!templateId)}{input('bank_account_name','اسم الحساب','Account name',!templateId)}{input('bank_iban','الآيبان','IBAN',!templateId)}</details>
          </fieldset>
          <p className="reservation-note">{t('إنشاء المستند يحدّث مرحلة وحالة العميل والوحدة إلى طلب حجز. تأكيد الحجز يتم يدوياً من إجراءات الوحدة.','Creating the document updates the client and unit stages and statuses to Requested reservation. Confirm it manually from the unit actions.')}</p>
          <div className="reservation-actions">
            {!created && <Button type="button" variant="secondary" disabled={busy||templateLoading} onClick={()=>void previewPdf()}><Download size={15}/>{t('تحميل المعاينة','Download preview')}</Button>}
            {!created && <Button type="submit" disabled={busy || (!canSubmit && !pendingRequest.current)}>{busy?t('جارٍ الإنشاء…','Creating…'):pendingRequest.current?t('إعادة محاولة الطلب نفسه','Retry the same request'):t('إنشاء طلب الحجز وPDF','Create reservation & PDF')}</Button>}
            {created && !created.file_id && <Button type="button" disabled={busy} onClick={()=>void create()}>{t('إعادة حفظ PDF','Retry saving PDF')}</Button>}
            {created?.file_id && <Button type="button" onClick={()=>void openInventoryPdf(created.file_id!)}><FileText size={15}/>{t('فتح PDF','Open PDF')}</Button>}
            {created && <Button type="button" variant="secondary" onClick={()=>{onClose();navigate(`/projects-inventory/units?project=${linkedId(unit?.data.project_id)??''}`);}}>{t('العودة للوحدة','Back to unit')}</Button>}
          </div>
        </form>
      </div>
      <div className="reservation-tool-preview"><iframe ref={previewFrame} onLoad={e=>fitPreview(e.currentTarget)} title={t('معاينة نموذج الحجز','Reservation form preview')} sandbox="allow-same-origin" srcDoc={previewHtml}/></div>
    </div>
  </Modal>;
}
