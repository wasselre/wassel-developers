import { createContext,useContext,useEffect,useMemo,useRef,useState } from 'react';
import type { JSONContent } from '@tiptap/core';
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
import { clientDocumentFields,unitDocumentFields,projectForUnit,riyadhToday,reservationExpiry,searchReservationClients } from '@/lib/reservations/form';
import { generateReservation,saveReservationPdf,ReservationRequestRejected,type ReservationRequest } from '@/lib/reservations/client';
import './reservationTool.css';

export interface ReservationToolProps {
  unitId?: string; clientId?: string; onClose:()=>void;
  /** Level Zero: opened from a follow-up ("Requested reservation"). The draft
   *  reservation completes that task (docs/level-zero.md, Phase 4). */
  followupId?: string;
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
export default function ReservationTool({unitId: initialUnitId,clientId:initialClientId,onClose,actions:propActions,followupId}:ReservationToolProps) {
  const contextActions=useContext(ReservationActionsContext);
  const actions=propActions??contextActions;
  const store = useAppStore(); const isAr=store.language==='ar';
  const t=(ar:string,en:string)=>isAr?ar:en;
  const inventory=useInventoryState();
  const cm=modelByName(store.models,'clients'),um=modelByName(store.models,'units'),pm=modelByName(store.models,'all_projects'),rm=modelByName(store.models,'reservations');
  const clients=useApplyViewScope(cm,cm ? store.records[cm.id]??[] : []);
  const units=useApplyViewScope(um,um ? store.records[um.id]??[] : []);
  const projects=useApplyViewScope(pm,pm ? store.records[pm.id]??[] : []);
  const canManage=usePermission(rm?.id??'','create');
  const [clientId,setClientId]=useState(initialClientId??'');
  const [unitId,setUnitId]=useState(initialUnitId??'');
  const [chosenProjectId,setChosenProjectId]=useState<string|null>(null);
  const [clientQuery,setClientQuery]=useState(''); const [unitQuery,setUnitQuery]=useState('');
  const client=clients.find(c=>c.id===clientId),unit=units.find(u=>u.id===unitId);
  // Level Zero: from a follow-up, an agent may request a reservation for a client they own
  // (the database checks ownership; confirming stays with permission holders).
  const ownClient=!!followupId && !!client && linkedId(client.data.client_owner)===store.currentUserId;
  const canCreate=canManage||ownClient;
  const project=projectForUnit(unit,projects);
  const projectId=chosenProjectId??project?.id??'';
  const [date,setDate]=useState(riyadhToday); const [days,setDays]=useState('2');
  const price=String(unit?.data.total_price??''); const [amount,setAmount]=useState('20000');
  // Cash buyers skip financing after confirmation; it can also be set later in the unit's reservation card.
  const [paymentMethod,setPaymentMethod]=useState<''|'cash'|'financing'>('');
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
  const hydratedClient=useRef<string|null>(null);
  useEffect(()=>{
    if(!client){hydratedClient.current=null;return;}
    if(hydratedClient.current===client.id)return;
    hydratedClient.current=client.id;
    const source=clientDocumentFields(client);
    setFields(f=>({...f,client_phone:source.client_phone,client_email:source.client_email,client_id_number:''}));
  },[client]);
  useEffect(()=>{const update=()=>setDate(riyadhToday());const timer=window.setInterval(update,30000);window.addEventListener('focus',update);return()=>{clearInterval(timer);window.removeEventListener('focus',update);};},[]);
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
  const previewValues={...unit?.data,...clientFields,...fields,...unitFields,unit_type_labels:unitTypeLabels,
    agreed_price:price,reservation_amount:amount,reservation_date:date,reservation_days:days,expires_at:expiry,
    sales_rep:store.users.find(u=>u.id===store.currentUserId)?.name_ar??'',reservation_number:t('يُخصص عند الإنشاء','Assigned when created')};
  const sourceHtml=reservationDocumentHtml((created?.template_json as JSONContent|null)??template,created?.snapshot??previewValues,!created);
  const previewHtml=`<!doctype html><html><head><meta charset="utf-8"><style>@font-face{font-family:'Alkhoyool Arabic';src:url('/fonts/alkhoyool-arabic.otf');font-weight:400}@font-face{font-family:'Alkhoyool Arabic';src:url('/fonts/alkhoyool-arabic-bold.otf');font-weight:700}body{margin:0;background:#ece9e3}.reservation-paper{margin:auto}</style></head><body>${sourceHtml}</body></html>`;
  const setField=(key:string,value:string)=>setFields(f=>({...f,[key]:value}));
  const input=(key:string,ar:string,en:string,required=false,type='text')=> <label>{t(ar,en)}<input type={type} value={fields[key]??''} onChange={e=>setField(key,e.target.value)} required={required} maxLength={250} /></label>;
  const canSubmit=canCreate && !!client && !!unit && projectId===project?.id && isOpenForSale(unit) && !!fields.client_id_number?.trim() && !!fields.client_phone?.trim() && !!expiry && Number(price)>0 && Number(amount)>=0 && !templateLoading && (!templateId || !!savedTemplate) && !busy && (!!actions || inventory.ready || (ownClient && !canManage));
  const create=async()=>{
    if(requestInFlight.current)return;
    if(!created && !pendingRequest.current && !canSubmit)return;
    requestInFlight.current=true;setBusy(true);setError(null);
    try{
      let doc=created;
      if(!doc){
        const document_fields=Object.fromEntries(['client_id_number','client_email','client_phone','bank_name','bank_account_name','bank_iban'].map(k=>[k,(fields[k]??'').trim()]));
        // Keep the same immutable request after an ambiguous RPC/network failure.
        pendingRequest.current??={requestId:crypto.randomUUID(),unitId,payload:{client_id:clientId,sales_rep:store.currentUserId,agreed_price:Number(price),reservation_amount:Number(amount),payment_status:'pending',reservation_date:riyadhToday(),reservation_days:Number(days),document_fields,template_id:templateId||undefined,...(paymentMethod?{payment_method:paymentMethod}:{}),...(followupId?{source_followup_id:followupId}:{})},template};
        doc=await (actions?.generate??generateReservation)(pendingRequest.current);setCreated(doc);
      }
      try{
        const saved=await (actions?.preserve??saveReservationPdf)(doc);setCreated(saved);
        store.addToast(t('تم إنشاء طلب الحجز والمستند','Reservation request and document created'),'success');
      }catch(e){
        // An agent's own request is recorded even when this account may not store files.
        if(canManage)throw e;
        store.addToast(t('تم تسجيل طلب الحجز. حفظ نسخة PDF يتم من حساب يملك صلاحية إدارة الحجوزات.','Reservation requested. The PDF copy is saved from an account that manages reservations.'),'success');
      }
    }catch(e){if(e instanceof ReservationRequestRejected)pendingRequest.current=null;setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);requestInFlight.current=false;}
  };
  const previewPdf=async()=>{
    setBusy(true);setError(null);
    try{const pdf=await buildPhotoReservationPdf(template,previewValues,true);const url=URL.createObjectURL(pdf);const a=document.createElement('a');a.href=url;a.download='alkhoyool-reservation-preview.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(e){setError(String(e));}finally{setBusy(false);}
  };
  const locked=!!created || !!pendingRequest.current;
  const clientResults=useMemo(()=>searchReservationClients(clients,clientQuery),[clients,clientQuery]);
  const availableProjects=useMemo(()=>{const ids=new Set(units.filter(isOpenForSale).map(u=>linkedId(u.data.project_id)));return projects.filter(p=>ids.has(p.id));},[units,projects]);
  const unitMatches=useMemo(()=>units.filter(u=>isOpenForSale(u) && linkedId(u.data.project_id)===projectId && [u.data.unit_number,u.data.unit_code].join(' ').toLowerCase().includes(unitQuery.trim().toLowerCase())),[units,projectId,unitQuery]);
  const filteredUnits=unitMatches.slice(0,50);
  if(unit && !filteredUnits.some(u=>u.id===unit.id) && projectId===project?.id){if(filteredUnits.length===50)filteredUnits.pop();filteredUnits.push(unit);}
  const money=Number(price)>0?new Intl.NumberFormat(isAr?'ar-SA':'en-SA',{style:'currency',currency:'SAR'}).format(Number(price)):'—';
  const facts:Array<[string,string,string]>=[['المشروع','Project',unitFields.project_name],['رقم الوحدة','Unit number',unitFields.unit_number],['نوع الوحدة','Unit type',String(unit?.data.unit_type??'')],['نموذج الوحدة','Unit model',unitFields.unit_model],['مساحة الوحدة (م²)','Unit area (m²)',unitFields.unit_area],['رقم المخطط','Plan number',unitFields.plan_number],['رقم البلك / القطعة','Block / parcel number',unitFields.parcel_number],['قيمة الوحدة غير شاملة الضريبة','Unit price excluding tax',money]];
  return <Modal open onClose={()=>{if(!busy)onClose();}} title={t('إنشاء حجز وحدة سكنية','Create unit reservation')} maxWidth="max-w-6xl">
    <div className="reservation-tool" dir={isAr?'rtl':'ltr'}>
      <div className="reservation-tool-fields">
        {error && <p role="alert" className="reservation-error">{error}</p>}
        {created && <div role="status" className="reservation-success"><CheckCircle2 size={18}/>{t('تم تسجيل طلب حجز للعميل والوحدة. التأكيد خطوة مستقلة.','Client and unit updated to Requested reservation. Confirmation is a separate action.')}</div>}
        {!canCreate && <p role="alert">{t('لا تملك صلاحية إنشاء الحجز','You do not have permission to create a reservation.')}</p>}
        <form onSubmit={e=>{e.preventDefault();void create();}}>
          <fieldset disabled={busy||locked||!canCreate}>
            <label>{t('البحث عن العميل','Search clients')}<input type="search" placeholder={t('اكتب اسم العميل أو رقم جواله','Type the client name or phone')} value={clientQuery} onChange={e=>setClientQuery(e.target.value)}/></label>
            {client && <div className="reservation-selected"><strong>{clientFields.client_name}</strong><span dir="ltr">{clientFields.client_phone}</span></div>}
            {!client && !clientQuery.trim() && <p className="reservation-search-note">{t('ابحث بالاسم أو رقم الجوال ثم اختر عميلاً من النتائج.','Search by name or phone, then select an existing client.')}</p>}
            {!!clientQuery.trim() && <div className="reservation-client-results" role="group" aria-label={t('نتائج البحث عن العميل','Client search results')}>{clientResults.items.map(c=>{const f=clientDocumentFields(c);return <button type="button" key={c.id} aria-pressed={c.id===clientId} onClick={()=>{setClientId(c.id);setClientQuery('');}}><strong>{f.client_name}</strong><span dir="ltr">{f.client_phone||'—'}</span></button>;})}{!clientResults.total && <p className="reservation-search-note">{t('لا يوجد عميل مطابق','No matching client')}</p>}</div>}
            {clientResults.total>50 && <p className="reservation-search-note" role="status">{t('تظهر أول 50 نتيجة. اكتب اسماً أو رقم جوال أكثر تحديداً.','Showing the first 50 matches. Refine the name or phone number.')}</p>}
            <label>{t('المشروع','Project')}<select required value={projectId} onChange={e=>{setChosenProjectId(e.target.value);setUnitId('');setUnitQuery('');}}><option value="">{t('اختر المشروع','Choose project')}</option>{availableProjects.map(p=><option key={p.id} value={p.id}>{String(p.data.project_name??'')}</option>)}</select></label>
            <label>{t('الوحدة','Unit')}<input type="search" aria-label={t('البحث عن الوحدة','Search units')} placeholder={t('رقم الوحدة','Unit number')} disabled={!projectId} value={unitQuery} onChange={e=>setUnitQuery(e.target.value)}/><select aria-label={t('الوحدة','Unit')} required disabled={!projectId} value={unitId} onChange={e=>setUnitId(e.target.value)}><option value="">{t('اختر الوحدة','Choose unit')}</option>{filteredUnits.map(u=><option value={u.id} key={u.id}>{String(u.data.unit_number??u.data.unit_code??u.id)}</option>)}</select>{unitMatches.length>50 && <p className="reservation-search-note">{t('تظهر أول 50 وحدة. حدد رقم الوحدة في البحث.','Showing the first 50 units. Refine the unit number.')}</p>}</label>
            {input('client_id_number','رقم الهوية (مطلوب)','ID number (required)',true)}
            <div className="reservation-pair">{input('client_phone','رقم الجوال','Phone',true,'tel')}{input('client_email','الإيميل','Email',false,'email')}</div>
            {unit && <section className="reservation-unit-facts" aria-label={t('بيانات الوحدة','Unit details')}><h4>{t('بيانات الوحدة','Unit details')}</h4><dl>{facts.map(([ar,en,value])=><div key={en}><dt>{t(ar,en)}</dt><dd>{value||'—'}</dd></div>)}</dl></section>}
            <div className="reservation-pair"><label>{t('مدة الحجز (أيام)','Reservation duration (days)')}<input required type="number" min={1} max={90} step={1} value={days} onChange={e=>setDays(e.target.value)}/></label><label>{t('رسوم الحجز شاملة الضريبة','Reservation fee including tax')}<input required type="number" min={0} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label></div>
            <label>{t('طريقة الدفع','Payment method')}<select value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value as ''|'cash'|'financing')}><option value="">{t('تُحدد لاحقاً','Decide later')}</option><option value="cash">{t('نقداً (بدون تمويل)','Cash (no financing)')}</option><option value="financing">{t('تمويل بنكي','Bank financing')}</option></select></label>
            <label>{t('قالب المستند','Document template')}<select value={templateId} onChange={e=>setTemplateId(e.target.value)}><option value="">{t('النموذج المصور المرفق','Provided photographed form')}</option>{templates.map(v=><option key={v.id} value={v.id}>{isAr?v.label_ar:v.label_en}</option>)}</select></label>
            {!templateId && <details><summary>{t('نص النموذج','Form text')}</summary><p>{t('الأجزاء غير الواضحة محفوظة باللون الأحمر كما في النص المعتمد.','The unclear parts are retained in red as requested.')}</p><label>{t('البند 4','Clause 4')}<textarea required value={clause4} onChange={e=>setClause4(e.target.value)}/></label><label>{t('البند 5','Clause 5')}<textarea required value={clause5} onChange={e=>setClause5(e.target.value)}/></label></details>}
            <details open><summary>{t('بيانات البنك في النموذج','Bank details in the form')}</summary>{input('bank_name','اسم البنك','Bank name',!templateId)}{input('bank_account_name','اسم الحساب','Account name',!templateId)}{input('bank_iban','الآيبان','IBAN',!templateId)}</details>
          </fieldset>
          <p className="reservation-note">{t('إنشاء المستند يحدّث مرحلة وحالة العميل والوحدة إلى طلب حجز. تأكيد الحجز يتم يدوياً من إجراءات الوحدة بعد الإرسال وإرفاق النموذج الموقّع وإثبات الدفع.','Creating the document updates the client and unit stages and statuses to Requested reservation. It is confirmed manually from the unit actions once it was sent and the signed form and payment evidence are attached.')}{followupId?t(' طلب الحجز يُكمل المتابعة المفتوحة.',' The request completes the open follow-up.'):''}</p>
          <div className="reservation-actions">
            {!created && <Button type="button" variant="secondary" disabled={busy||templateLoading} onClick={()=>void previewPdf()}><Download size={15}/>{t('تحميل المعاينة','Download preview')}</Button>}
            {!created && <Button type="submit" disabled={busy || (!canSubmit && !pendingRequest.current)}>{busy?t('جارٍ الإنشاء…','Creating…'):pendingRequest.current?t('إعادة محاولة الطلب نفسه','Retry the same request'):t('إنشاء طلب الحجز وPDF','Create reservation & PDF')}</Button>}
            {created && !created.file_id && <Button type="button" disabled={busy} onClick={()=>void create()}>{t('إعادة حفظ PDF','Retry saving PDF')}</Button>}
            {created?.file_id && <Button type="button" onClick={()=>void openInventoryPdf(created.file_id!)}><FileText size={15}/>{t('فتح PDF','Open PDF')}</Button>}
            {created && <Button type="button" variant="secondary" onClick={onClose}>{initialUnitId?t('العودة للوحدة','Back to unit'):t('تم','Done')}</Button>}
          </div>
        </form>
      </div>
      <div className="reservation-tool-preview"><iframe ref={previewFrame} onLoad={e=>fitPreview(e.currentTarget)} title={t('معاينة نموذج الحجز','Reservation form preview')} sandbox="allow-same-origin" srcDoc={previewHtml}/></div>
    </div>
  </Modal>;
}
