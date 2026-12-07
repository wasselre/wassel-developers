import {AgreementSnapshot} from './AgreementSnapshot';
/** Original non-idempotent creation/dated-term actions, with read-only recovery after a missing reply. */
import {useContext,useRef,useState,type ReactNode} from 'react';
import {Coins,FileText,Home} from 'lucide-react';
import {MissingFields,type MissingField} from '@/components/ui/standard/MissingFields';
import './Agreements.css';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {StandardForm,TextField,Tick,useStandardForm} from '@/components/ui/standard/Field';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {icons} from '@/components/ui/standard/icons';
import {PmNewPerson} from './PmNewPerson';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {usePmText,PmCard} from './standardPm';
import {useAct,usePmLoad,riyadhToday} from './parts';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {AgreementTermsFields} from './AgreementTermsFields';
import {agreementSource,blankAgreementTerms,termsMatch,type AgreementTerms} from './agreementDesign';
interface Draft{number:string;starts_on:string;ends_on:string;notes:string;owner:string;ownerLabel:string;units:string[];terms:AgreementTerms;effective_from:string;source:string;receipt:Row|null}
export function AgreementEditor({agreement,allowed,onClose,onSaved,onUnavailable,onReadCurrent}:{agreement?:Row;onUnavailable?:()=>void;onReadCurrent?:(row:Row)=>void;allowed:()=>boolean;onClose:()=>void;onSaved:(id:string)=>void}){
 const {t}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),key=agreement?'terms:'+agreement.id:'create',initial=():Draft=>({number:'',starts_on:riyadhToday(),ends_on:'',notes:'',owner:'',ownerLabel:'',units:[],terms:blankAgreementTerms(),effective_from:riyadhToday(),source:agreement?agreementSource(agreement):'',receipt:null}),[f,set,clear]=usePmMemoryDraft<Draft>('agreement-editor:'+key,initial),[query,setQuery]=useState(''),[message,setMessage]=useState(''),[observed,setObserved]=useState<Row|null>(null),inspect=useAct(),once=useRef(false),completed=useRef(false);
 const owners=usePmLoad(client=>!agreement&&query.length>=2?client.parties({q:query}):Promise.resolve({total:0,parties:[],can:{}}),[query]),units=usePmLoad(client=>!agreement?client.portfolio({}):Promise.resolve(null),[!!agreement]);
 // A new owner is added in a pop-up on this page and picked at once (owner brief 6 Dec 2026), not by leaving for People.
 const [newPerson,setNewPerson]=useState(false),[missing,setMissing]=useState<MissingField[]>([]);
 const command=usePmReceipt<Row>('agreement-editor:'+key,allowed,row=>set(old=>({...old,receipt:row})),reason=>{if(pmRecordReadLost(reason))onUnavailable?.();},value=>onReadCurrent?.(value as Row)),busy=command.busy||inspect.busy,frozen=command.uncertain||!!f.receipt;
 const change=(patch:Partial<Draft>)=>{if(!busy&&!frozen)set(old=>({...old,...patch}));};
 const submit=async()=>{
  if(once.current||f.receipt||!allowed()||!command.isCurrent())return false;
  if(!command.uncertain){const gaps=gapsOf(f);if(gaps.length){setMissing(gaps);return false;}if(!form.check())return false;}
  once.current=true;setMessage('');
  try{
   if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
   if(!agreement&&(!f.owner||!f.units.length||!f.starts_on||f.ends_on&&f.ends_on<f.starts_on)){setMessage(t('اختر المالك والوحدات، وراجع ترتيب التواريخ.','Choose the owner and units, and check the date order.'));return false;}
   let current:Row|null=null,list:Row[]=[];
   if(!await inspect.act(async()=>{if(agreement){let row:Row;try{row=await api.agreement(String(agreement.id));}catch(reason){if(command.isCurrent()&&pmRecordReadLost(reason))onUnavailable?.();throw reason;}if(!(row.can as Record<string,boolean>)?.manage)throw new UserFacingError(t('لم تعد صلاحية إدارة الاتفاقية متاحة.','Agreement management permission is no longer available.'));return row;}let rows:Awaited<ReturnType<typeof api.agreements>>;try{rows=await api.agreements({});}catch(reason){if(command.isCurrent()&&pmRecordReadLost(reason))onUnavailable?.();throw reason;}if(!rows.can.manage)throw new UserFacingError(t('لم تعد صلاحية إنشاء الاتفاقية متاحة.','Agreement creation permission is no longer available.'));list=rows.agreements;return null;},value=>{current=value as Row|null;}))return false;
   if(!command.isCurrent()||!allowed())return false;
   if(current)onReadCurrent?.(current);
   if(agreement&&current&&agreementSource(current)!==f.source){setObserved(current);setMessage(t('تغيّرت الاتفاقية أو شروطها. راجع القراءة الحالية قبل إضافة شروط.','The agreement or its terms changed. Review the current read before adding terms.'));return false;}
   const actor=useAppStore.getState().currentUserId,terms=structuredClone(f.terms),baseline=new Set(agreement?((current as Row|null)?.terms as Row[]??[]).map(row=>row.id):list.map(row=>row.id));
   const body:Row=agreement?{id:agreement.id,effective_from:f.effective_from,...terms}:{number:f.number,starts_on:f.starts_on,ends_on:f.ends_on||null,notes:f.notes,owner_party_id:f.owner,units:[...f.units],terms};
   return await command.run(async()=>{const value=await api.agreementAction(agreement?'terms_add':'save',body);if(!value.id)throw new Error('Unconfirmed agreement receipt');return value;},async report=>{
    if(agreement){const fresh=await api.agreement(String(agreement.id));report?.(fresh);const row=(fresh.terms as Row[]).find(row=>!baseline.has(row.id)&&row.created_by===actor&&String(row.effective_from).slice(0,10)===f.effective_from&&termsMatch(row,terms));if(row)return {ok:true,id:row.id};}
    else{const fresh=await api.agreements({}),candidates=fresh.agreements.filter(row=>!baseline.has(row.id)&&row.number===f.number.trim());for(const candidate of candidates){const row=await api.agreement(String(candidate.id)),unitIds=(row.units as Row[]).map(unit=>String(unit.id)).sort(),expected=[...f.units].sort();if(row.created_by===actor&&row.owner_party_id===f.owner&&String(row.starts_on).slice(0,10)===f.starts_on&&(row.ends_on??null)===(f.ends_on||null)&&String(row.notes??'')===f.notes.trim()&&JSON.stringify(unitIds)===JSON.stringify(expected)&&(row.terms as Row[]).some(row=>row.created_by===actor&&termsMatch(row,terms)))return {ok:true,id:row.id,version:row.version};}}
    throw new UserFacingError(t('لم تؤكد القراءة الحفظ السابق. لم نكرر الإنشاء؛ إدخالك ما زال هنا.','This read has not confirmed the earlier save. It has not been created again; your entries are still here.'));
   });
  }finally{once.current=false;}
 };
 const finish=()=>{if(!f.receipt||completed.current||!command.isCurrent())return;completed.current=true;const id=agreement?String(agreement.id):String(f.receipt.id);clear();onSaved(id);};
 // Owner decision 6 Dec 2026 (as on the contract request form): no asterisks; Save lists what is still missing and jumps to each box.
 const gapsOf=(draft:Draft):MissingField[]=>{const where=t('الأتعاب','Fee'),gaps:MissingField[]=[];
  if(!agreement){if(!draft.number.trim())gaps.push({id:'agr-number',label:t('رقم الاتفاقية','Agreement number'),where:t('الاتفاقية','Agreement')});if(!draft.owner)gaps.push({id:'agr-owner',label:t('المالك الذي يوقّع','The owner who signs'),where:t('الاتفاقية','Agreement')});if(!draft.units.length)gaps.push({id:'agr-units',label:t('وحدة واحدة على الأقل','At least one unit'),where:t('الوحدات المشمولة','Units covered')});}
  if(draft.terms.fee_basis==='percent_of_collected'&&!String(draft.terms.fee_percent).trim())gaps.push({id:'agr-fee-percent',label:t('نسبة الأتعاب ٪','Fee percent'),where});
  if(draft.terms.fee_basis==='fixed_monthly'&&!String(draft.terms.fee_fixed).trim())gaps.push({id:'agr-fee-fixed',label:t('المبلغ الشهري','Monthly amount'),where});
  return gaps;};
 const termsSection=<Section id="agr-terms" icon={<Coins/>} title={t('الأتعاب وما يتولاه المكتب','Fee and office duties')} hint={agreement?t('تُضاف شروط مؤرخة جديدة؛ تبقى الأتعاب التي سُجّلت سابقاً على شروطها الأصلية.','Adds new dated terms. Fees already recorded keep their original terms.'):t('ما يتقاضاه المكتب وما يحق له فعله نيابة عن المالك.','What the office charges, and what it may do for the owner.')}>
  {agreement&&<div className="cr-grid"><div className="cr-cell" data-span="4" data-field-holder><DatePicker label={t('تبدأ من','Starting')} value={f.effective_from} onChange={effective_from=>change({effective_from})} allowPast min={String(agreement.starts_on)} max={agreement.ends_on?String(agreement.ends_on):undefined}/></div></div>}
  <AgreementTermsFields value={f.terms} onChange={patch=>change({terms:{...f.terms,...patch}})} askAtSave ids={{fee_percent:'agr-fee-percent',fee_fixed:'agr-fee-fixed'}}/></Section>;
 return <TaskPage title={agreement?t('شروط جديدة','New terms'):t('اتفاقية إدارة جديدة','New management agreement')} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy} primary={{label:agreement?t('حفظ الشروط','Save the terms'):t('حفظ المسودة','Save the draft'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,disabledReason:!allowed()?t('تحتاج صلاحية إدارة الاتفاقيات.','Agreement management permission is required.'):undefined,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="cr-form" onSubmit={()=>{void submit();}}><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>
 {inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(submit)}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 {observed&&<PmCard title={t('القراءة الحالية','Current read')}><AgreementSnapshot row={observed}/><Button tone="secondary" disabled={busy||frozen} onClick={()=>{change({source:agreementSource(observed)});setObserved(null);setMessage('');}}>{t('متابعة إدخالي على القراءة الحالية','Continue my entries on the current read')}</Button></PmCard>}
 {f.receipt?<p>{t('تأكد حفظ','Confirmed saved')}: <bdi>{String(f.receipt.id)}</bdi></p>:<fieldset disabled={busy||frozen} className="cr-form__body">
 {agreement?<><p className="cr-lead"><bdi>{String(agreement.number)}</bdi> · {t('شروط مؤرخة جديدة تبدأ في التاريخ الذي تختاره.','New dated terms that start on the date you choose.')}</p>{termsSection}</>:<>
 <p className="cr-lead">{t('تُحفظ الاتفاقية مسودة؛ لا يبدأ المكتب إدارة وحداتها قبل تفعيلها.','The agreement is saved as a draft; the office does not start managing its units before it is activated.')}</p>
 <Section id="agr-main" icon={<FileText/>} title={t('الاتفاقية والمالك','Agreement and owner')} hint={t('رقمها ومدتها والمالك الذي يوقّعها.','Its number, its dates and the owner who signs it.')}>
  <div className="cr-grid">
   <div className="cr-cell" data-span="4" data-field-holder><TextField id="agr-number" label={t('رقم الاتفاقية','Agreement number')} value={f.number} onChange={number=>change({number})} maxLength={40}/></div>
   <div className="cr-cell" data-span="4" data-field-holder><DatePicker label={t('تبدأ','Starts')} value={f.starts_on} onChange={starts_on=>change({starts_on})} allowPast/></div>
   <div className="cr-cell" data-span="4" data-field-holder><DatePicker label={t('تنتهي (اختياري)','Ends (optional)')} value={f.ends_on} onChange={ends_on=>change({ends_on})} min={f.starts_on} allowPast optional/></div>
   <div className="cr-cell" data-span="8" data-field-holder id="agr-owner"><SearchPicker noRecent label={t('المالك الذي يوقّع','The owner who signs')} value={f.owner} valueLabel={f.ownerLabel} onSearch={setQuery} onChange={(owner,option)=>change({owner,ownerLabel:option.label})} options={(owners.data?.parties??[]).map(row=>({value:String(row.id),label:String(row.name??'')}))} placeholder={t('ابحث بحرفين على الأقل','Search with at least two characters')}/>
    {owners.error&&<RevealedFailureBanner placement="in-place" message={owners.error} attempt={1} onRetry={owners.retry}/>}</div>
   <div className="cr-cell agr-owner-add" data-span="4"><Button tone="quiet" icon={<icons.plus/>} aria-haspopup="dialog" onClick={()=>setNewPerson(true)}>{t('المالك ليس في الأشخاص؟ أضفه هنا','Owner not in People? Add them here')}</Button></div>
   <div className="cr-cell" data-span="12" data-field-holder><TextField label={t('ملاحظات','Notes')} value={f.notes} onChange={notes=>change({notes})} textarea rows={2} maxLength={2000}/></div>
  </div>
  {newPerson&&<PmNewPerson onClose={()=>setNewPerson(false)} onSaved={person=>{setNewPerson(false);change({owner:person.id,ownerLabel:person.label});}}/>}
 </Section>
 <Section id="agr-units-section" icon={<Home/>} title={t('الوحدات المشمولة','Units covered')} hint={units.data?t('الوحدات المحمّلة','Loaded units')+': '+units.data.units.length+' '+t('من','of')+' '+units.data.total+'. '+t('تُظهر هذه القراءة حتى 200 وحدة.','This read shows up to 200 units.'):undefined} actions={f.units.length?<span className="agr-count"><bdi>{f.units.length}</bdi></span>:undefined}>
  {units.error&&<RevealedFailureBanner placement="in-place" message={units.error} attempt={1} onRetry={units.retry}/>}
  <div className="agr-units-pick" id="agr-units" data-field-holder>{units.data?.units.map(unit=><Tick key={unit.id} label={unit.label} checked={f.units.includes(unit.id)} onChange={checked=>change({units:checked?[...f.units,unit.id]:f.units.filter(id=>id!==unit.id)})}/>)}</div>
 </Section>
 {termsSection}</>}
 </fieldset>}
 </StandardForm>
 <MissingFields items={missing} onClose={()=>setMissing([])}/></TaskPage>;
}
/** A titled part of the form with its icon tile, as on the contract request form. */
function Section({id,icon,title,hint,actions,children}:{id:string;icon:ReactNode;title:string;hint?:string;actions?:ReactNode;children:ReactNode}){
 return <section className="cr-section" aria-labelledby={id+'-title'} id={id}>
  <header className="cr-section__head"><span className="cr-section__icon" aria-hidden="true">{icon}</span><div className="cr-section__words"><h2 id={id+'-title'}>{title}</h2>{hint&&<p>{hint}</p>}</div>{actions&&<div className="cr-section__actions">{actions}</div>}</header>
  {children}</section>;
}
