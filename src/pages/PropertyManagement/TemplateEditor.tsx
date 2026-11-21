/** A new checklist version never changes inspections already using an older version. */
import {useContext,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {Button} from '@/components/ui/standard/Button';
import {StandardForm,TextField,Tick,useStandardForm} from '@/components/ui/standard/Field';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {UndoBar} from '@/components/ui/standard/UndoBar';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmMemoryDraft} from './designScope';
import {usePmText} from './standardPm';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {useAct} from './parts';
interface Item{uid:string;key:string;label_ar:string;label_en:string;photo_required:boolean;reading:boolean}
interface Draft{baseId:string;baseVersion:number;kind:string;name_ar:string;name_en:string;items:Item[];receipt:Row|null}
const payloadItems=(items:Item[])=>items.map(({key,label_ar,label_en,photo_required,reading})=>({key,label_ar,label_en,photo_required,reading}));
function initial(template:Row):Draft{return {baseId:String(template.id),baseVersion:Number(template.version_no),kind:String(template.kind),name_ar:String(template.name_ar??''),name_en:String(template.name_en??''),items:((template.items??[]) as Row[]).map((item,index)=>({uid:'original-'+index,key:String(item.key??''),label_ar:String(item.label_ar??''),label_en:String(item.label_en??''),photo_required:!!item.photo_required,reading:!!item.reading})),receipt:null};}
export function TemplateEditor({template,allowed,onSaved,onClose}:{template:Row;allowed:()=>boolean;onSaved:(row:Row)=>void;onClose:()=>void}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),[fields,setFields,clear]=usePmMemoryDraft<Draft>('template-version:'+String(template.kind),()=>initial(template)),inspect=useAct(),[observed,setObserved]=useState<Row|null>(null),[error,setError]=useState(''),[removed,setRemoved]=useState<{item:Item;index:number}|null>(null),once=useRef(false),completed=useRef(false);
 const command=usePmReceipt<Row>('template-version:'+fields.kind,allowed,row=>setFields(old=>({...old,receipt:row}))),busy=command.busy||inspect.busy,frozen=command.uncertain||!!fields.receipt;
 const submit=async()=>{
  if(once.current||fields.receipt||!allowed()||!command.isCurrent()||!command.uncertain&&!form.check())return false;
  once.current=true;setError('');
  try{
   if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
   if(!fields.items.length||fields.items.length>80||new Set(fields.items.map(item=>item.key)).size!==fields.items.length){setError(t('استخدم من بند واحد إلى 80 بنداً، برمز مختلف لكل بند.','Use one to 80 items, with a different code for each item.'));return false;}
   let current:Row[]|null=null;
   if(!await inspect.act(async()=>{const settings=await api.settings();if(!settings.can_change)throw new UserFacingError(t('لم تعد صلاحية الإعدادات متاحة.','Settings permission is no longer available.'));return api.templates();},value=>{current=value as Row[];}))return false;
   if(!current||!command.isCurrent()||!allowed())return false;
   const rows=current as Row[],latest=rows.find(row=>row.kind===fields.kind);
   if(!latest||latest.id!==fields.baseId||Number(latest.version_no)!==fields.baseVersion){setObserved(latest??null);setError(t('تغيّرت قائمة الفحص؛ راجع النسخة الحالية قبل إنشاء نسخة جديدة.','The checklist changed; review its current version before creating another.'));return false;}
   const before=new Set(rows.map(row=>row.id)),actor=useAppStore.getState().currentUserId,items=payloadItems(fields.items),body={kind:fields.kind,name_ar:fields.name_ar,name_en:fields.name_en,items};
   return await command.run(async()=>{
    const receipt=await api.inspectionAction('template_save',body);
    if(!receipt.id||!Number.isInteger(receipt.version_no)||Number(receipt.version_no)<=fields.baseVersion)throw new Error('Unconfirmed checklist version receipt');
    return {id:receipt.id,version_no:receipt.version_no,...body};
   },async()=>{
    const fresh=await api.templates(),row=fresh.find(row=>!before.has(row.id)&&row.kind===fields.kind&&Number(row.version_no)>fields.baseVersion&&row.created_by===actor&&row.name_ar===fields.name_ar&&row.name_en===fields.name_en&&Array.isArray(row.items)&&JSON.stringify(payloadItems(row.items as Item[]))===JSON.stringify(items));
    if(!row)throw new UserFacingError(t('لم تتأكد النسخة الجديدة في هذه القراءة. لم نكرر إنشاءها؛ إدخالك ما زال هنا.','This read has not confirmed the new version. It has not been created again; your entries are still here.'));
    return row;
   });
  }finally{once.current=false;}
 };
 const finish=()=>{if(!fields.receipt||completed.current||!command.isCurrent())return;completed.current=true;const row=fields.receipt;clear();onSaved(row);};
 const change=(uid:string,patch:Partial<Item>)=>{if(!busy&&!frozen)setFields(old=>({...old,items:old.items.map(item=>item.uid===uid?{...item,...patch}:item)}));};
 const close=()=>{if(!busy){if(fields.receipt)finish();else onClose();}};
 return <TaskPage title={t('نسخة جديدة لقائمة الفحص','New checklist version')} onClose={close} closeBlocked={busy} primary={{label:t('حفظ نسخة جديدة','Save a new version'),busy,result:fields.receipt?'saved':undefined,onResultEnd:finish,disabledReason:!allowed()?t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.'):undefined,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>
 {command.uncertain&&<div><p className="pm-standard__note">{t('النسخة الحالية لا تؤكد الحفظ السابق.','The current version does not confirm the earlier save.')}</p><Button tone="secondary" busy={inspect.busy} onClick={()=>{void inspect.act(()=>api.templates(),value=>setObserved((value as Row[]).find(row=>row.kind===fields.kind)??null));}}>{t('مراجعة قائمة الفحص الحالية','Review the current checklist')}</Button></div>}
 {inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(submit)}/>}
 {error&&<RevealedFailureBanner placement="in-place" message={error} attempt={1}/>}
 {observed&&<div><p>{t('النسخة الحالية','Current version')}: <bdi>{String(observed.version_no)}</bdi>. {t('يبقى إدخالك كما هو.','Your entries are kept.')}</p><Button tone="secondary" disabled={busy||!!fields.receipt} onClick={()=>{command.reviewed();setFields(old=>({...old,baseId:String(observed.id),baseVersion:Number(observed.version_no)}));setObserved(null);setError('');}}>{t('متابعة إدخالي على النسخة الحالية','Continue my entries on the current version')}</Button></div>}
 {fields.receipt?<p>{t('تأكد حفظ النسخة','The saved version is confirmed')}: <bdi>{String(fields.receipt.version_no)}</bdi></p>:<fieldset className="pm-standard__form" disabled={busy||frozen}>
 <p>{isAr?fields.name_ar:fields.name_en} · {t('من النسخة','From version')} <bdi>{fields.baseVersion}</bdi></p><p className="pm-standard__note">{t('تنشئ نسخة جديدة؛ تبقى الفحوص الجارية على النسخة التي بدأت بها.','Creates a new version; inspections already running keep the version they started with.')}</p>
 {fields.items.map((item,index)=><section key={item.uid} className="pm-standard__card" aria-label={t('البند ','Item ')+(index+1)}><div className="pm-standard__head"><h2>{t('البند ','Item ')}<bdi>{index+1}</bdi></h2><Button tone="quiet" onClick={()=>{setRemoved({item,index});setFields(old=>({...old,items:old.items.filter(row=>row.uid!==item.uid)}));}}>{t('إزالة البند','Remove item')}</Button></div>
 <TextField label={t('رمز البند الثابت','Stable item code')} value={item.key} onChange={key=>change(item.uid,{key})} required maxLength={40} dir="ltr" validate={raw=>/^[a-z0-9_]{1,40}$/.test(raw)?undefined:t('استخدم أحرفاً إنجليزية صغيرة وأرقاماً وشرطة سفلية فقط.','Use lowercase English letters, numbers and underscore only.')} hint={t('يميز البند نفسه عند إنشاء نسخة جديدة.','Identifies the same item across versions.')}/>
 <TextField label={t('اسم البند بالعربية','Arabic item name')} value={item.label_ar} onChange={label_ar=>change(item.uid,{label_ar})} required dir="rtl"/>
 <TextField label={t('اسم البند بالإنجليزية','English item name')} value={item.label_en} onChange={label_en=>change(item.uid,{label_en})} required dir="ltr"/>
 <Tick label={t('صورة مطلوبة','Photo required')} checked={item.photo_required} onChange={photo_required=>change(item.uid,{photo_required})}/>
 <Tick label={t('قراءة مطلوبة','Reading required')} checked={item.reading} onChange={reading=>change(item.uid,{reading})}/></section>)}
 <Button tone="secondary" disabledReason={fields.items.length>=80?t('الحد 80 بنداً.','The limit is 80 items.'):undefined} onClick={()=>{const used=new Set(fields.items.map(item=>item.key));let number=fields.items.length+1;while(used.has('item_'+number))number++;setFields(old=>({...old,items:[...old.items,{uid:crypto.randomUUID(),key:'item_'+number,label_ar:'',label_en:'',photo_required:false,reading:false}]}));}}>{t('إضافة بند','Add an item')}</Button>
 </fieldset>}
 {removed&&!busy&&!frozen&&<UndoBar message={t('أُزيل البند من هذه المسودة.','The item was removed from this draft.')} onExpire={()=>setRemoved(null)} onDismiss={()=>setRemoved(null)} onUndo={()=>{setFields(old=>({...old,items:[...old.items.slice(0,removed.index),removed.item,...old.items.slice(removed.index)]}));setRemoved(null);}}/>}
 </StandardForm></TaskPage>;
}
