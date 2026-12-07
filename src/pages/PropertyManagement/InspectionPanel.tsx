/** The original checklist, in the current page. Save and completion retain separate receipts. */
import {useContext,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {CONDITIONS,word} from '@/lib/propertyManagement/labels';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {Button} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmPendingDraftKeys,pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {useAct,usePmLoad} from './parts';
import {PmCard,usePmText} from './standardPm';
import {PmReceiptFailure,pmRetry,usePmReceipt} from './receiptDesign';
import {LrHead} from './LeasingRentKit';
import {InspectionCompletion,InspectionPhoto} from './InspectionTasks';
import {inspectionEntriesPresent,inspectionPayload,inspectionSource,type InspectionItem,type InspectionResults} from './inspectionDesign';

export default function InspectionPanel({id,onDone}:{id:string;onDone:()=>void}){
 const {t}=usePmText(),read=usePmLoad(api=>api.inspection(id),[id]),[retired,setRetired]=useState(false);
 const retry=async()=>{await read.retry();setRetired(false);};
 if(!read.data||retired)return <TaskPage title={t('الفحص','Inspection')} onClose={onDone}><ScreenState status={retired||read.error?'failed':'loading'} loading={{variant:'record-body'}} failed={{message:retired?t('لم تعد قراءة هذا الفحص متاحة.','This inspection is no longer available.'):read.error,onRetry:retry}}>{null}</ScreenState></TaskPage>;
 return <InspectionEditor key={id} row={read.data} error={read.error} retry={retry} current={read.setData} retire={()=>setRetired(true)} onDone={onDone}/>;
}
interface Draft{edits:InspectionResults;source:string;receipt:'ack'|'current'|null}
function InspectionEditor({row,error,retry,current,retire,onDone}:{row:Row;error:string;retry:()=>Promise<void>;current:(row:Row)=>void;retire:()=>void;onDone:()=>void}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),id=String(row.id),form=useStandardForm(),[f,set]=usePmMemoryDraft<Draft>('inspection:'+id,()=>({edits:{},source:inspectionSource(row),receipt:null})),[review,setReview]=useState<Row|null>(null),[message,setMessage]=useState(''),[task,setTask]=useState<string|null>(null),once=useRef(false),preflight=useAct();
 const observe=(value:unknown)=>current(value as Row),lost=(reason:unknown)=>{if(pmRecordReadLost(reason))retire();};
 const save=usePmReceipt<{kind:'ack'|'current';row?:Row}>('inspection-save:'+id,()=>true,receipt=>{if(receipt.row)current(receipt.row);set(old=>({...old,edits:{},source:receipt.row?inspectionSource(receipt.row):old.source,receipt:receipt.kind}));},lost,observe);
 const busy=save.busy||preflight.busy,open=row.status==='open'&&!!row.can_edit,frozen=busy||save.uncertain,items=(row.items??[]) as InspectionItem[],saved=(row.results??{}) as InspectionResults,dirty=Object.keys(f.edits).length>0,pendingCompletion=pmPendingDraftKeys('receipt:inspection-complete:'+id).length>0,pendingPhotos=items.filter(it=>pmPendingDraftKeys('receipt:inspection-photo:'+id+':'+it.key).length>0),title=row.kind==='move_in'?t('فحص الاستلام','Move-in inspection'):row.kind==='move_out'?t('فحص التسليم','Move-out inspection'):t('فحص دوري','Routine inspection');
 const change=(key:string,patch:InspectionResults[string])=>{if(open&&!frozen)set(old=>({...old,receipt:null,edits:{...old.edits,[key]:{...old.edits[key],...patch}}}));};
 const submit=async()=>{
  if(once.current||!save.isCurrent()||!save.uncertain&&!form.check())return false;once.current=true;setMessage('');
  try{
   if(save.uncertain)return await save.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
   if(!open||!dirty)return false;
   let fresh:Row|null=null;
   if(!await preflight.act(async()=>{try{return await api.inspection(id);}catch(reason){if(save.isCurrent())lost(reason);throw reason;}},value=>{fresh=value as Row;current(value as Row);} ))return false;
   if(!save.isCurrent()||!fresh)return false;const latest=fresh as Row;
   if(latest.status!=='open'||!latest.can_edit){setMessage(t('لم يعد هذا الفحص قابلاً للتعديل.','This inspection can no longer be edited.'));return false;}
   if(inspectionSource(latest)!==f.source){setReview(latest);setMessage(t('تغيّرت قراءة الفحص. راجعها قبل حفظ إدخالك.','The inspection read changed. Review it before saving your entries.'));return false;}
   const payload=inspectionPayload((latest.results??{}) as InspectionResults,structuredClone(f.edits)),version=Number(latest.version);
   const ok=await save.run(async()=>{await api.inspectionAction('save',{id,results:payload});return {kind:'ack' as const};},async report=>{const value=await api.inspection(id);report?.(value);if(!inspectionEntriesPresent(value,version,payload))throw new UserFacingError(t('لم تؤكد القراءة وجود إدخالك؛ لم نكرر الحفظ.','The read has not confirmed these entries; the save has not been repeated.'));return {kind:'current' as const,row:value};});
   if(ok&&save.isCurrent()){try{const value=await api.inspection(id);if(save.isCurrent()){current(value);set(old=>({...old,source:inspectionSource(value)}));}}catch(reason){if(save.isCurrent())lost(reason);}}
   return ok;
  }finally{once.current=false;}
 };
 const reviewCompletion=async()=>{if(save.uncertain){await submit();return;}if(dirty&&!await submit())return;if(save.isCurrent())setTask('complete');};
 return <TaskPage title={title} closeBlocked={busy} onClose={()=>{if(!busy)onDone();}} primary={!task&&(open||save.uncertain)?{label:save.uncertain?t('التحقق من الحفظ السابق','Check the earlier save'):dirty?t('حفظ ومراجعة الإكمال','Save and review completion'):t('مراجعة إكمال الفحص','Review completion'),busy,onClick:reviewCompletion}:undefined}>
 <div className="pm-standard"><LrHead title={String(row.unit??'')||title} chip={{tone:row.status==='completed'?'success':row.status==='cancelled'?'quiet':'sand',label:row.status==='completed'?t('مكتمل','Completed'):row.status==='cancelled'?t('ملغى','Cancelled'):t('مفتوح','Open')}} meta={<><span>{t('نسخة القائمة','Checklist version')} <bdi>{String(row.template_version)}</bdi></span><Button tone="quiet" disabled={busy} onClick={()=>{void retry().catch(()=>undefined);}}>{t('تحديث','Refresh')}</Button></>} stats={[[t('البنود','Items'),<bdi>{items.length}</bdi>],[t('بحالة مسجلة','With a condition'),<bdi>{items.filter(it=>({...saved[it.key],...f.edits[it.key]}).condition).length}</bdi>],[t('ينقص','Missing'),<bdi>{((row.missing??[]) as string[]).length}</bdi>]]}/>
 {error&&<RevealedFailureBanner placement="in-place" message={error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>}
 <PmReceiptFailure command={save} retry={()=>pmRetry(submit)}/>{preflight.error&&<RevealedFailureBanner message={preflight.error} attempt={preflight.attempt} onClose={preflight.clear} onRetry={()=>pmRetry(submit)}/>}{message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 {f.receipt&&<p role="status">{f.receipt==='ack'?t('حُفظت النتائج.','The results were saved.'):t('تحتوي القراءة الحالية على إدخالك. لم نكرر الحفظ.','The current read contains your entries. The save was not repeated.')}</p>}
 {review&&<PmCard title={t('القراءة الحالية','Current read')}><InspectionReadFacts row={review}/><Button tone="secondary" disabled={frozen} onClick={()=>{set(old=>({...old,source:inspectionSource(review)}));setReview(null);setMessage('');}}>{t('متابعة إدخالي على القراءة الحالية','Continue my entries on the current read')}</Button></PmCard>}
 <div className="pm-standard__actions">{!task&&open&&dirty&&<Button tone="secondary" busy={busy} onClick={async()=>{await submit();}}>{t('حفظ فقط','Save only')}</Button>}{pendingCompletion&&<Button tone="secondary" onClick={()=>setTask('complete')}>{t('التحقق من الإكمال السابق','Check the earlier completion')}</Button>}{pendingPhotos.map(it=><Button key={it.key} tone="secondary" onClick={()=>setTask('photo:'+it.key)}>{t('التحقق من الصورة السابقة','Check the earlier photo')}: {isAr?it.label_ar:it.label_en}</Button>)}</div>
 <StandardForm form={form} className="lr-form lr-form--full" onSubmit={()=>{void submit();}}><fieldset className="lr-items" disabled={!open||frozen}>
 {items.map(it=>{const v={...saved[it.key],...f.edits[it.key]},photos=((row.photos??[]) as Row[]).filter(photo=>photo.item_key===it.key),label=isAr?it.label_ar:it.label_en;return <section key={it.key} className="lr-item" aria-label={label}><div className="lr-item__head"><h3>{label}</h3>{it.photo_required&&<span className="pm-standard__note">{t('صور','Photos')} <bdi>{photos.length}</bdi></span>}</div><ChoiceButtons label={t('الحالة','Condition')+' · '+label} value={v.condition??''} onChange={condition=>change(it.key,{condition})} options={Object.keys(CONDITIONS).map(value=>({value,label:word(CONDITIONS,value,isAr),disabled:!open||frozen}))}/>{it.reading&&<TextField label={t('القراءة','Reading')+' · '+label} value={v.reading??''} maxLength={40} onChange={reading=>change(it.key,{reading})}/>}<TextField label={t('ملاحظة','Note')+' · '+label} value={v.note??''} maxLength={1000} textarea onChange={note=>change(it.key,{note})}/>{it.photo_required&&<p className="pm-standard__note">{v.condition==='not_applicable'?t('لا تُطلب صورة أو قراءة عند اختيار «لا ينطبق».','No photo or reading is required for Not applicable.'):photos.length?(isAr?<>صورة مطلوبة · أُضيفت <bdi>{photos.length}</bdi></>:<>Photo required · <bdi>{photos.length}</bdi> added</>):t('صورة مطلوبة · لم تُضف بعد','Photo required · none added yet')}</p>}{photos.length>0&&<ul className="lr-item__photos">{photos.map(photo=><li key={String(photo.id)}><bdi>{String(photo.name??photo.file_id)}</bdi></li>)}</ul>}{open&&<Button tone="secondary" disabled={frozen} onClick={()=>setTask('photo:'+it.key)}>{t('إضافة صورة','Add photo')} · {label}</Button>}</section>;})}</fieldset></StandardForm>
 <InspectionMissing row={row}/>{row.status==='completed'&&<p className="pm-standard__note">{t('اكتمل هذا الفحص. حالة جاهزية الوحدة تُقرأ من سجل الوحدة، ولا يدل اكتمال الفحص وحده على أنها جاهزة.','This inspection is complete. Read unit readiness from its record; completing an inspection alone does not establish that the unit is ready.')}</p>}
 {task==='complete'&&<InspectionCompletion row={row} current={current} retire={retire} onClose={()=>setTask(null)} onSaved={()=>{setTask(null);void retry().catch(()=>undefined);}}/>}{task?.startsWith('photo:')&&<InspectionPhoto row={row} item={items.find(it=>it.key===task.slice(6))!} current={current} retire={retire} onClose={()=>setTask(null)} onSaved={()=>{setTask(null);void retry().catch(()=>undefined);}}/>}</div></TaskPage>;
}
export function InspectionMissing({row}:{row:Row}){const {t,isAr}=usePmText(),items=(row.items??[]) as InspectionItem[],missing=(row.missing??[]) as string[];return missing.length?<PmCard title={t('ينقص في آخر قراءة محفوظة','Missing in the last saved read')}><ul>{missing.map(value=>{const [kind,key]=value.split(':'),it=items.find(item=>item.key===key);return <li key={value}>{it?(isAr?it.label_ar:it.label_en):key}: {kind==='photo'?t('صورة','Photo'):kind==='reading'?t('القراءة','Reading'):t('الحالة','Condition')}</li>;})}</ul><p className="pm-standard__note">{t('تُراجع المتطلبات بعد الحفظ؛ الإكمال يخضع للقراءة الحالية.','Requirements are checked after saving; completion uses the current read.')}</p></PmCard>:null;}
export function InspectionReadFacts({row}:{row:Row}){const {t,isAr}=usePmText(),results=(row.results??{}) as InspectionResults;return <><p>{String(row.unit??'')} · {t('الحفظ رقم','Save no.')} <bdi>{String(row.version)}</bdi> · {row.status==='completed'?t('مكتمل','Completed'):row.status==='cancelled'?t('ملغى','Cancelled'):t('مفتوح','Open')}</p>{((row.items??[]) as InspectionItem[]).map(it=><div key={it.key}><strong>{isAr?it.label_ar:it.label_en}</strong><p>{word(CONDITIONS,results[it.key]?.condition??'',isAr)} · {results[it.key]?.reading??'—'}</p><p className="pm-standard__text">{results[it.key]?.note}</p></div>)}<InspectionMissing row={row}/></>;}
