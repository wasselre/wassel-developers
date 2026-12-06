import {AgreementSnapshot} from './AgreementSnapshot';
/** Original non-idempotent creation/dated-term actions, with read-only recovery after a missing reply. */
import {useContext,useEffect,useRef,useState} from 'react';
import {PmApiContext,type Row,type Unit} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {FormRow,StandardForm,TextField,Tick,useStandardForm} from '@/components/ui/standard/Field';
import {StepBar} from '@/components/ui/standard/StageBar';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {usePmText,PmCard} from './standardPm';
import {useAct,usePmLoad,riyadhToday} from './parts';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {AgreementTermsFields} from './AgreementTermsFields';
import {usePmPartyQuickAdd} from './pmQuickAdd';
import {pmUnitOption,usePmUnitChoices} from './pmUnitChoices';
import {agreementSource,blankAgreementTerms,termsMatch,type AgreementTerms} from './agreementDesign';
interface Draft{number:string;starts_on:string;ends_on:string;notes:string;owner:string;ownerLabel:string;units:string[];unitLabels:Record<string,string>;startKey:string;terms:AgreementTerms;effective_from:string;source:string;receipt:Row|null}
/** Two units may share a name in different buildings: the building follows the name. */
function unitTickLabel(unit:Unit,isAr:boolean){const option=pmUnitOption(unit,isAr);return option.description?`${option.label} · ${option.description}`:option.label;}

/** Where a new agreement starts from: the building's owner row, the unit or the owner's page (BW-PL-02), with each unit's name. */
export interface AgreementStart{owner?:string;ownerLabel?:string;units?:{id:string;label:string}[]}
/** Which start a draft came from: its owner and its units, so a kept draft is matched to its start, not to later edits. */
const startKeyOf=(start?:AgreementStart)=>start?[start.owner??'',...(start.units??[]).map(unit=>unit.id).sort()].join('|'):'';
export function AgreementEditor({agreement,start,allowed,onClose,onSaved,onUnavailable,onReadCurrent}:{agreement?:Row;start?:AgreementStart;onUnavailable?:()=>void;onReadCurrent?:(row:Row)=>void;allowed:()=>boolean;onClose:()=>void;onSaved:(id:string)=>void}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),key=agreement?'terms:'+agreement.id:'create',seed=(draft:Draft):Draft=>!agreement&&start?{...draft,owner:start.owner??'',ownerLabel:start.owner?start.ownerLabel??'':'',units:(start.units??[]).map(unit=>unit.id),unitLabels:Object.fromEntries((start.units??[]).map(unit=>[unit.id,unit.label])),startKey:startKeyOf(start)}:draft,initial=():Draft=>seed({number:'',starts_on:riyadhToday(),ends_on:'',notes:'',owner:'',ownerLabel:'',units:[],unitLabels:{},startKey:'',terms:blankAgreementTerms(),effective_from:riyadhToday(),source:agreement?agreementSource(agreement):'',receipt:null}),[f,set,clear]=usePmMemoryDraft<Draft>('agreement-editor:'+key,initial),[query,setQuery]=useState(''),[message,setMessage]=useState(''),[observed,setObserved]=useState<Row|null>(null),inspect=useAct(),once=useRef(false),completed=useRef(false);
 const ownerQuickAdd=usePmPartyQuickAdd('owner');
 const owners=usePmLoad(client=>!agreement&&query.length>=2?client.parties({q:query}):Promise.resolve({total:0,parties:[],can:{}}),[query]),units=usePmUnitChoices({enabled:!agreement}),[unitQuery,setUnitQuery]=useState('');
 const command=usePmReceipt<Row>('agreement-editor:'+key,allowed,row=>set(old=>({...old,receipt:row})),reason=>{if(pmRecordReadLost(reason))onUnavailable?.();},value=>onReadCurrent?.(value as Row)),busy=command.busy||inspect.busy,frozen=command.uncertain||!!f.receipt;
 const change=(patch:Partial<Draft>)=>{if(!busy&&!frozen)set(old=>({...old,...patch}));};
 // A new agreement started from a building, unit or owner begins with exactly that owner and those units. A draft kept
 // from an earlier «اتفاقية جديدة» is reused only when it came from this same start (edits made in it stay); otherwise
 // this start begins a fresh draft, so nothing typed for another owner (number, fee, notes, units) carries over
 // (BW-PL-10, BW-PL-10a).
 useEffect(()=>{if(agreement||!start||busy||frozen)return;if((f.startKey??'')!==startKeyOf(start))set(initial());},[]);
 const submit=async()=>{
  if(once.current||f.receipt||!allowed()||!command.isCurrent()||!command.uncertain&&!form.check())return false;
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
 return <TaskPage title={agreement?t('شروط جديدة','New terms'):t('اتفاقية إدارة جديدة','New management agreement')} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy} primary={{label:agreement?t('حفظ الشروط','Save the terms'):t('حفظ المسودة','Save the draft'),busy,result:f.receipt?'saved':undefined,onResultEnd:finish,disabledReason:!allowed()?t('تحتاج صلاحية إدارة الاتفاقيات.','Agreement management permission is required.'):undefined,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>
 {inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(submit)}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 {observed&&<PmCard title={t('القراءة الحالية','Current read')}><AgreementSnapshot row={observed}/><Button tone="secondary" disabled={busy||frozen} onClick={()=>{change({source:agreementSource(observed)});setObserved(null);setMessage('');}}>{t('متابعة إدخالي على القراءة الحالية','Continue my entries on the current read')}</Button></PmCard>}
 {f.receipt?<p role="status">{t('تأكد حفظ','Confirmed saved')}: <bdi>{String(f.receipt.id)}</bdi></p>:<fieldset disabled={busy||frozen} className="pm-standard__form">
 {/* Laid out like a new contract request (owner acceptance, 6 Dec): the agreement's stages, then grouped sections. Fields, permissions and saving unchanged. */}
 <StepBar label={t('مراحل الاتفاقية','Agreement stages')} steps={[t('مسودة','Draft'),t('مراجعة قانونية','Legal review'),t('سارية','Active'),t('منتهية','Ended')]} current={agreement&&String(agreement.status)==='active'?2:0} caption={agreement?undefined:t('المراجعة القانونية اختيارية','Legal review is optional')}/>
 {agreement?<>
 <p className="pm-standard__note">{t('تُضاف شروط مؤرخة جديدة؛ تبقى الأتعاب التي سُجّلت سابقاً على شروطها الأصلية.','Adds new dated terms. Fees already recorded keep their original terms.')}</p>
 <PmCard title={t('الاتفاقية','Agreement')}><p className="pm-standard__text"><bdi>{String(agreement.number)}</bdi></p>
  <DatePicker label={t('تبدأ من','Starting')} value={f.effective_from} onChange={effective_from=>change({effective_from})} allowPast min={String(agreement.starts_on)} max={agreement.ends_on?String(agreement.ends_on):undefined}/></PmCard>
 </>:<>
 <p className="pm-standard__note">{t('تُحفظ الاتفاقية مسودة. تصبح سارية بعد اعتماد شروط تبدأ مع الاتفاقية.','The agreement is saved as a draft. It becomes active once terms that start with it are approved.')}</p>
 <PmCard title={t('الاتفاقية','Agreement')}>
  <TextField label={t('رقم الاتفاقية','Agreement number')} value={f.number} onChange={number=>change({number})} required maxLength={40}/>
  <FormRow keepTogether><DatePicker label={t('تبدأ','Starts')} value={f.starts_on} onChange={starts_on=>change({starts_on})} allowPast/>
  <DatePicker label={t('تنتهي (اختياري)','Ends (optional)')} value={f.ends_on} onChange={ends_on=>change({ends_on})} min={f.starts_on} allowPast optional/></FormRow>
 </PmCard>
 <PmCard title={t('المالك','Owner')}>
 <SearchPicker noRecent label={t('المالك الذي يوقّع','The owner who signs')} value={f.owner} valueLabel={f.ownerLabel} onSearch={setQuery} onChange={(owner,option)=>change({owner,ownerLabel:option.label})} quickAdd={ownerQuickAdd} options={(owners.data?.parties??[]).map(row=>({value:String(row.id),label:String(row.name??'')}))} placeholder={t('ابحث بحرفين على الأقل','Search with at least two characters')}/>
 {owners.error&&<RevealedFailureBanner placement="in-place" message={owners.error} attempt={1} onRetry={owners.retry}/>}
 </PmCard>
 <PmCard title={t('الوحدات المشمولة','Units covered')}>{units.error&&<RevealedFailureBanner placement="in-place" message={units.error} attempt={1} onRetry={units.retry}/>}
   {/* The first read holds up to 200 units; what is typed is searched on the server, so every unit can be ticked (RV6-1). Ticked units stay listed first. */}
   <TextField label={t('ابحث عن وحدة','Search for a unit')} value={unitQuery} onChange={value=>{setUnitQuery(value);units.onSearch(value).catch(()=>undefined);}} maxLength={80} hint={units.ready&&!unitQuery.trim()&&units.total>units.units.length?t(`تظهر ${units.units.length} من ${units.total}. اكتب للبحث في البقية.`,`Showing ${units.units.length} of ${units.total}. Type to search the rest.`):undefined}/>
   {units.searching&&<p className="pm-standard__note" role="status">{t('جارٍ البحث…','Searching…')}</p>}
   {units.searchFailed&&!units.searching&&<RevealedFailureBanner placement="in-place" message={t('تعذر البحث. ما اخترته ما زال هنا.','Search failed. What you chose is still here.')} attempt={1} onRetry={()=>units.onSearch(unitQuery)}/>}
   {f.units.filter(id=>!units.units.some(unit=>unit.id===id)).map(id=>{const unit=units.unitOf(id);return <Tick key={id} label={unit?unitTickLabel(unit,isAr):f.unitLabels?.[id]||t('وحدة مختارة','A chosen unit')} checked onChange={()=>change({units:f.units.filter(other=>other!==id)})}/>;})}
   {units.units.map(unit=><Tick key={unit.id} label={unitTickLabel(unit,isAr)} checked={f.units.includes(unit.id)} onChange={checked=>change({units:checked?[...f.units,unit.id]:f.units.filter(id=>id!==unit.id)})}/>)}
   {units.ready&&!units.searching&&!units.units.length&&<p className="pm-standard__note">{unitQuery.trim()?t('لا توجد وحدة بهذا البحث.','No unit matches this search.'):t('لا توجد وحدات بعد.','There are no units yet.')}</p>}</PmCard>
 </>}
 <PmCard title={t('شروط الاتفاقية','Agreement terms')}><AgreementTermsFields value={f.terms} onChange={patch=>change({terms:{...f.terms,...patch}})}/></PmCard>
 {!agreement&&<PmCard title={t('ملاحظات','Notes')}><TextField label={t('ملاحظات','Notes')} value={f.notes} onChange={notes=>change({notes})} textarea rows={4} maxLength={2000}/></PmCard>}
 </fieldset>}
 </StandardForm></TaskPage>;
}
