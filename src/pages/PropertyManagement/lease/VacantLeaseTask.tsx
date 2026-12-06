/**
 * Change 7: a lease from a vacant unit, in four short steps (unit and rent; tenant; period and payments; review). It
 * enters the leasing-request chain (owner decision, option A): sending it submits a leasing application prefilled with
 * the unit (app_pm_lease_request_from_unit → application_save). Approval and the lease draft then follow as today.
 * Opened at /property-management/leasing?pm-leasing-x-from_unit=<unit> (the unit page's button links there).
 */
import {useContext,useEffect,useRef,useState} from 'react';
import {RecordLink} from './RecordLink';
import type {Row} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {sar} from '@/lib/commerce/format';
import {CYCLES,OCCUPANCY,word} from '@/lib/propertyManagement/labels';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {StepBar} from '@/components/ui/standard/StageBar';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {usePmMemoryDraft} from '../designScope';
import {riyadhToday,useAct,usePmLoad} from '../parts';
import {PmCard,pmDay,usePmText} from '../standardPm';
import {PmMoneyField} from '../PmMoneyField';
import {leaseMoneyValid,leaseMoneyWords} from '../leaseDesign';
import {LeasePagesApiContext} from './leasePagesApi';
import {leasingHref,personHref,unitHref} from './links';
import {pmNoAccess} from './TenantPage';

interface Draft{step:number;annual_rent:string;payment_cycle:string;party:string;partyLabel:string;starts_on:string;months:string;notes:string;prefilled:boolean;sentAt:string;sent:Row|null}
const STEPS=[['الوحدة والإيجار','Unit and rent'],['المستأجر','Tenant'],['المدة والدفعات','Period and payments'],['المراجعة','Review']] as const satisfies readonly (readonly [string,string])[];
const monthsValid=(value:string)=>/^\d{1,3}$/.test(value.trim())&&Number(value)>=1&&Number(value)<=120;
/** The end date the application will carry (start + months), shown only; the server derives the same when drafting. */
/** The lease's last day, as the server writes it when the request becomes a lease: start + months (Postgres clamps to the month's last day) − 1 day. */
export function leaseEndDay(starts:string,months:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(starts)||!monthsValid(months))return '';const [y=0,m=1,day=1]=starts.split('-').map(Number),total=m-1+Number(months),year=y+Math.floor(total/12),month=total%12,last=new Date(Date.UTC(year,month+1,0)).getUTCDate(),d=new Date(Date.UTC(year,month,Math.min(day,last)));d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);}

export function VacantLeaseTask({unit,onClose}:{unit:string;onClose:()=>void}){
 const {t,isAr,language}=usePmText(),pages=useContext(LeasePagesApiContext),form=useStandardForm(),prefill=usePmLoad(()=>pages.requestPrefill(unit),[unit]),[query,setQuery]=useState(''),people=usePmLoad(client=>query.trim().length>=2?client.parties({q:query.trim()}):Promise.resolve({total:0,parties:[] as Row[],can:{}}),[query]),send=useAct(),once=useRef(false),[message,setMessage]=useState('');
 const [f,set,clear]=usePmMemoryDraft<Draft>('lease-from-unit:'+unit,()=>({step:0,annual_rent:'',payment_cycle:'quarterly',party:'',partyLabel:'',starts_on:riyadhToday(),months:'12',notes:'',prefilled:false,sentAt:'',sent:null}));
 const data=prefill.data,actor=useAppStore(s=>s.currentUserId);
 // The unit's latest rent and cycle are a starting value the person can change, taken once.
 useEffect(()=>{if(data&&!f.prefilled)set(old=>old.prefilled?old:({...old,prefilled:true,annual_rent:old.annual_rent||(data.last_rent!=null?String(data.last_rent):''),payment_cycle:data.last_cycle?String(data.last_cycle):old.payment_cycle}));},[data,f.prefilled,set]);
 const change=(patch:Partial<Draft>)=>{setMessage('');set(old=>({...old,...patch}));},vacant=data?.occupancy==='vacant',building=data?.building as Row|null,owners=(data?.owners??[]) as Row[],open=data?.open_request as Row|null,ends=leaseEndDay(f.starts_on,f.months);
 const stepWaits=(step:number):string|undefined=>{
  if(step===0){if(!vacant)return t('الوحدة ليست شاغرة، فلا يُبدأ منها طلب تأجير.','The unit is not vacant, so a leasing request cannot start from it.');if(!leaseMoneyValid(f.annual_rent,true))return t('اكتب إيجاراً سنوياً موجباً بدقة هللة.','Write a positive yearly rent with halala precision.');}
  if(step===1&&!f.party)return t('اختر المستأجر.','Choose the tenant.');
  if(step===2){if(!/^\d{4}-\d{2}-\d{2}$/.test(f.starts_on))return t('اختر تاريخ البداية.','Choose the start date.');if(!monthsValid(f.months))return t('المدة من 1 إلى 120 شهراً.','The period is 1 to 120 months.');}
  return undefined;
 };
 const firstWaiting=[0,1,2].find(step=>stepWaits(step)),reviewWaits=firstWaiting===undefined?undefined:stepWaits(firstWaiting);
 // A dropped reply is checked against the unit's open request before anything is sent again (the request is not idempotent).
 const confirmEarlier=async(started:string)=>{const fresh=await pages.requestPrefill(unit);prefill.setData(fresh);const req=fresh.open_request as Row|null;return req&&String(req.party_id)===f.party&&String(req.created_by)===String(actor)&&String(req.created_at)>=started?req:null;};
 const submit=async()=>{if(once.current||f.sent||reviewWaits)return;once.current=true;setMessage('');try{
  const started=f.sentAt||new Date(Date.now()-60000).toISOString();
  if(f.sentAt){const earlier=await confirmEarlier(started).catch(()=>null);if(earlier){change({sent:{id:earlier.id}});return;}}
  set(old=>({...old,sentAt:started}));
  await send.act(async()=>{try{return await pages.requestFromUnit({pm_unit_id:unit,party_id:f.party,annual_rent:f.annual_rent.trim(),payment_cycle:f.payment_cycle,starts_on:f.starts_on,months:f.months.trim(),notes:f.notes.trim()});}catch(reason){const earlier=await confirmEarlier(started).catch(()=>null);if(earlier)return {ok:true,id:earlier.id};throw reason;}},value=>set(old=>({...old,sent:value as Row})));
 }finally{once.current=false;}};
 const finish=()=>{clear();onClose();};
 if(f.sent)return <TaskPage title={t('طلب تأجير من وحدة شاغرة','Leasing request from a vacant unit')} onClose={finish} primary={{label:t('تم','Done'),onClick:finish}}><div className="pm-standard"><PmCard title={t('أُرسل طلب التأجير','The leasing request is sent')}><p role="status">{t('ينتظر الطلب الاعتماد. بعد اعتماده تُنشأ مسودة العقد كالمعتاد من طلبات التأجير.','The request waits for approval. Once approved, the lease draft is created as usual from Leasing applications.')}</p><p><RecordLink to={leasingHref()+'?pm-leasing-view=applications'}>{t('طلبات التأجير','Leasing applications')}</RecordLink> · <RecordLink to={unitHref(unit)}>{String(data?.unit??t('الوحدة','The unit'))}</RecordLink></p></PmCard></div></TaskPage>;
 const step=f.step,last=step===3,waits=last?reviewWaits:stepWaits(step);
 return <TaskPage title={t('طلب تأجير من وحدة شاغرة','Leasing request from a vacant unit')} onClose={onClose} closeBlocked={send.busy}
  primary={data?{label:last?t('إرسال طلب التأجير للاعتماد','Send the leasing request for approval'):t('التالي','Next'),busy:send.busy,disabledReason:waits,onClick:async()=>{if(!form.check())return;if(last)await submit();else change({step:step+1});}}:undefined}
  secondary={data&&step>0?{label:t('السابق','Back'),onClick:()=>change({step:step-1})}:undefined}>
 <div className="pm-standard"><ScreenState status={data?'ready':prefill.error?pmNoAccess(prefill.error)?'no-access':'failed':'loading'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية بدء طلب تأجير من وحدة شاغرة.','You need the permission to start a leasing request from a vacant unit.')}} failed={{message:prefill.error,onRetry:prefill.retry}}>
  <StepBar label={t('خطوات الطلب','Request steps')} steps={STEPS.map(([ar,en])=>t(ar,en))} current={step}/>
  {send.error&&<RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={submit}/>}
  {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
  <StandardForm form={form} className="pm-standard__form" onSubmit={()=>undefined}><fieldset className="pm-standard__form" disabled={send.busy}>
  {step===0&&<PmCard title={t(...STEPS[0])}>
   <dl className="pm-standard__grid"><div><dt>{t('الوحدة','Unit')}</dt><dd><RecordLink to={unitHref(unit)}>{String(data?.unit??'')}</RecordLink></dd></div><div><dt>{t('المبنى','Building')}</dt><dd>{building?String(isAr?building.name:building.name_en):'—'}</dd></div><div><dt>{t('الإشغال','Occupancy')}</dt><dd>{word(OCCUPANCY,String(data?.occupancy??''),isAr)}</dd></div><div><dt>{t('الملاك','Owners')}</dt><dd>{owners.length?owners.map((o,i)=><span key={String(o.party_id)}>{i>0?(isAr?'، ':', '):''}<RecordLink to={personHref(String(o.party_id),'owner')}>{String(o.name??'')}</RecordLink></span>):'—'}</dd></div></dl>
   {!vacant&&<p className="pm-standard__note" role="alert">{t('الوحدة ليست شاغرة، فلا يُبدأ منها طلب تأجير.','The unit is not vacant, so a leasing request cannot start from it.')}</p>}
   {open&&<p className="pm-standard__note">{t('يوجد طلب تأجير لهذه الوحدة ينتظر الاعتماد','A leasing request for this unit already waits for approval')}: {String(open.party??'')} · {pmDay(open.created_at,language)}</p>}
   <PmMoneyField label={t('الإيجار السنوي','Yearly rent')} value={f.annual_rent} onChange={annual_rent=>change({annual_rent})} inputMode="decimal" required hint={data?.last_rent!=null?t('من آخر عقد للوحدة؛ يمكنك تغييره.','From the unit’s latest lease; you can change it.'):leaseMoneyWords(f.annual_rent,language)} validate={value=>leaseMoneyValid(value,true)?undefined:t('اكتب إيجاراً سنوياً موجباً بدقة هللة.','Write a positive yearly rent with halala precision.')}/>
   <ChoiceButtons label={t('الدفع','Paid')} value={f.payment_cycle} onChange={payment_cycle=>change({payment_cycle})} options={Object.keys(CYCLES).map(value=>({value,label:word(CYCLES,value,isAr)}))}/>
  </PmCard>}
  {step===1&&<PmCard title={t(...STEPS[1])}>
   <SearchPicker noRecent label={t('المستأجر','Tenant')} value={f.party} valueLabel={f.partyLabel} onSearch={setQuery} onChange={(party,option)=>change({party,partyLabel:option.label})} options={((people.data?.parties??[]) as Row[]).map(row=>({value:String(row.id),label:String(row.name??''),description:row.phone?String(row.phone):undefined}))} placeholder={t('ابحث بحرفين على الأقل','Search with at least two characters')}/>
   {people.error&&<RevealedFailureBanner placement="in-place" message={people.error} attempt={1} onRetry={people.retry}/>}
   <p className="pm-standard__note">{t('المستأجر شخص في سجل الأشخاص. أضفه هناك إن لم يظهر.','The tenant is a person in People. Add them there if they do not appear.')}</p>
  </PmCard>}
  {step===2&&<PmCard title={t(...STEPS[2])}>
   <DatePicker label={t('يبدأ','Starts')} value={f.starts_on} onChange={starts_on=>change({starts_on})} allowPast/>
   <TextField label={t('عدد الأشهر','Months')} value={f.months} onChange={months=>change({months})} inputMode="numeric" required hint={t('من 1 إلى 120 شهراً.','1 to 120 months.')}/>
   <p>{t('ينتهي','Ends')}: {ends?pmDay(ends,language):'—'} · {t('الدفع','Paid')}: {word(CYCLES,f.payment_cycle,isAr)}</p>
   <TextField label={t('ملاحظات (اختياري)','Notes (optional)')} value={f.notes} onChange={notes=>change({notes})} textarea maxLength={2000}/>
  </PmCard>}
  {step===3&&<PmCard title={t(...STEPS[3])}>
   <dl className="pm-standard__grid">{([[t('الوحدة','Unit'),String(data?.unit??''),0],[t('المستأجر','Tenant'),f.partyLabel||'—',1],[t('الإيجار السنوي','Yearly rent'),f.annual_rent?sar(f.annual_rent,isAr):'—',0],[t('الدفع','Paid'),word(CYCLES,f.payment_cycle,isAr),0],[t('يبدأ','Starts'),pmDay(f.starts_on,language),2],[t('عدد الأشهر','Months'),f.months,2],[t('ينتهي','Ends'),ends?pmDay(ends,language):'—',2]] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
   {!!f.notes.trim()&&<p className="pm-standard__text">{f.notes}</p>}
   {reviewWaits&&<p className="pm-standard__note" role="alert">{reviewWaits}</p>}
   <p className="pm-standard__note">{t('يُرسل طلب تأجير للاعتماد. بعد اعتماده تُنشأ مسودة العقد كالمعتاد، ثم الاعتماد ورقم إيجار.','This sends a leasing request for approval. Once approved, the lease draft is created as usual, then its approval and Ejar number.')}</p>
  </PmCard>}
  </fieldset></StandardForm>
 </ScreenState></div></TaskPage>;
}
