/** Ordinary notice timing autosaves; financial/portal access changes keep their explicit consequences. */
import {useContext,useEffect,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {Button} from '@/components/ui/standard/Button';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {createPmQueue,usePmAuthorityKey,usePmMemoryDraft} from './designScope';
import {PmTop,usePmText} from './standardPm';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {useAct,usePmLoad} from './parts';
import {RiskSetting} from './RiskSetting';
import {TemplateEditor} from './TemplateEditor';
import {BellRing,ClipboardCheck,DoorOpen,FileSignature,Wallet} from 'lucide-react';
import {StatusChip} from '@/components/ui/standard/Chips';
import {PpSection} from './PmPeopleParts';
import './PmPeopleScreens.css';
type Setting='lease_notice_days'|'agreement_notice_days';
function TimingSetting({setting,s,serialize,onSaved}:{setting:Setting;s:Row;serialize:<T>(work:()=>Promise<T>)=>Promise<T>;onSaved:(value:Row)=>void}){
 const api=useContext(PmApiContext),{t}=usePmText(),initial=String(s[setting]),[value,setValue,clearValue]=usePmMemoryDraft(`setting:${setting}`,()=>initial),[canonical,setCanonical]=useState(initial),edited=useRef(false),[observed,setObserved]=useState<Row|null>(null);
 const allowed=()=>Boolean(s.can_change),maximum=365,valid=(raw:string)=>/^\d{1,3}$/.test(raw)&&Number(raw)<=maximum;
 const command=usePmReceipt<Row>(`setting:${setting}`,allowed,result=>{setCanonical(String(result[setting]));clearValue(String(result[setting]));setObserved(null);edited.current=false;onSaved(result);});
 const inspect=useAct(),inspectCurrent=()=>inspect.act(()=>api.settings(),value=>setObserved(value as Row));
 const source=useRef(initial);if(source.current!==initial){source.current=initial;setCanonical(initial);if(value===canonical&&!edited.current&&!command.uncertain)clearValue(initial);}
 const save=async(next=value,automatic=false)=>{
  if(command.busy||!allowed()||!valid(next)||automatic&&(!edited.current||!!command.error))return false;
  if(!command.uncertain&&!command.error&&Number(next)===Number(canonical))return true;
  return command.run(()=>serialize(()=>api.saveSettings({[setting]:Number(next)})),async()=>{const result=await api.settings();if(result[setting]!==Number(next))throw new UserFacingError(t('القيمة المسجلة مختلفة. راجعها قبل تغيير جديد؛ إدخالك ما زال هنا.','The saved value is different. Review it before a new change; your entry is still here.'));return result;});
 };
 const label=setting==='lease_notice_days'?t('أيام التنبيه قبل نهاية العقد','Days of notice before a lease ends'):t('أيام التنبيه قبل نهاية الاتفاقية','Days of notice before an agreement ends');
 return <section className="legal-form" aria-label={label}><PmReceiptFailure command={command} retry={()=>pmRetry(()=>save())}/>
  <TextField label={label} value={value} onChange={next=>{if(!command.busy&&!command.uncertain){edited.current=true;setValue(next);}}} onBlur={()=>{void save(value,true);}} inputMode="numeric" dir="ltr" disabled={command.busy||command.uncertain||!allowed()} validate={raw=>valid(raw)?undefined:t(`أدخل عدداً صحيحاً من 0 إلى ${maximum}.`,`Enter a whole number from 0 to ${maximum}.`)}
   hint={t('يحدد متى تظهر النهايات في «اليوم»؛ 0 يعني يوم النهاية فقط.','Sets when endings appear on Today; 0 means the ending day only.')}/>
  <Button tone="quiet" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={!allowed()?t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.'):command.uncertain?t('تحقق من النتيجة السابقة أولاً.','Check the previous result first.'):!valid(value)?t('صحح عدد الأيام أولاً.','Correct the number of days first.'):undefined} onClick={async()=>{await save();}}>{Number(value)===Number(canonical)?t('يُحفظ تلقائياً','Saves automatically'):t('حفظ التغيير','Save change')}</Button>
  {command.uncertain&&<Button tone="secondary" busy={command.busy} onClick={async()=>{await inspectCurrent();}}>{t('مراجعة القيمة المسجلة','Review the saved value')}</Button>}
  {inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(inspectCurrent)}/>}
  {observed&&<div><p>{t('القيمة المسجلة الآن','Currently saved')}: <bdi>{String(observed[setting])}</bdi></p><Button tone="secondary" disabled={command.busy} onClick={()=>{command.reviewed();setCanonical(String(observed[setting]));clearValue(String(observed[setting]));onSaved(observed);edited.current=false;setObserved(null);}}>{t('استخدام القيمة المسجلة','Use the saved value')}</Button></div>}
 </section>;
}

const CLAUSES_LIMIT=20000;
/**
 * The office's standard clauses (contract_clauses, migration 20261205140000): printed after the facts in every contract
 * request's contract. A long text has its own save, through the same queue, draft and missing-reply read as the notices.
 */
function ClausesSetting({s,serialize,onSaved}:{s:Row;serialize:<T>(work:()=>Promise<T>)=>Promise<T>;onSaved:(value:Row)=>void}){
 const api=useContext(PmApiContext),{t}=usePmText(),form=useStandardForm(),initial=String(s.contract_clauses??''),[value,setValue,clearValue]=usePmMemoryDraft('setting:contract_clauses',()=>initial),edited=useRef(false),[observed,setObserved]=useState<Row|null>(null);
 const allowed=()=>Boolean(s.can_change),valid=(raw:string)=>raw.length<=CLAUSES_LIMIT;
 const command=usePmReceipt<Row>('setting:contract_clauses',allowed,result=>{clearValue(String(result.contract_clauses??''));setObserved(null);edited.current=false;onSaved(result);});
 const inspect=useAct(),inspectCurrent=()=>inspect.act(()=>api.settings(),row=>setObserved(row as Row));
 // A newer read replaces the box only while nobody is typing in it.
 const source=useRef(initial);if(source.current!==initial){source.current=initial;if(!edited.current&&!command.uncertain)clearValue(initial);}
 const save=async()=>{
  if(command.busy||!allowed())return false;
  if(!command.uncertain&&!form.check())return false;
  if(!command.uncertain&&!command.error&&value===initial)return true;
  const next=value;
  return command.run(()=>serialize(()=>api.saveSettings({contract_clauses:next})),async()=>{const result=await api.settings();if(String(result.contract_clauses??'')!==next)throw new UserFacingError(t('البنود المسجلة مختلفة. راجعها قبل تغيير جديد؛ إدخالك ما زال هنا.','The saved clauses are different. Review them before a new change; your entry is still here.'));return result;});
 };
 const label=t('نص البنود القياسية','Standard clauses text');
 return <section className="pm-standard__form" aria-label={label}><PmReceiptFailure command={command} retry={()=>pmRetry(()=>save())}/>
  <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void save();}}>
   <TextField label={label} textarea rows={10} value={value} onChange={next=>{if(!command.busy&&!command.uncertain){edited.current=true;setValue(next);}}} disabled={command.busy||command.uncertain||!allowed()} maxLength={CLAUSES_LIMIT}
    validate={raw=>valid(raw)?undefined:t('اختصر البنود إلى 20,000 حرف على الأكثر.','Shorten the clauses to 20,000 characters at most.')} hint={t('اكتبها كما تُطبع؛ يبقى كل سطر في مكانه. إن تُركت فارغة طُبع مكانها سطر يذكّر بإضافتها.','Write them as they print; every line keeps its place. Left empty, the contract prints a line reminding to add them.')}/>
  </StandardForm>
  <div className="pm-standard__actions"><Button tone="secondary" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={!allowed()?t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.'):command.uncertain?t('تحقق من النتيجة السابقة أولاً.','Check the previous result first.'):!valid(value)?t('اختصر البنود أولاً.','Shorten the clauses first.'):value===initial&&!command.error?t('لا تغيير لحفظه.','There is no change to save.'):undefined} onClick={async()=>{await save();}}>{t('حفظ البنود','Save the clauses')}</Button>
  {command.uncertain&&<Button tone="secondary" busy={inspect.busy} onClick={async()=>{await inspectCurrent();}}>{t('مراجعة البنود المسجلة','Review the saved clauses')}</Button>}</div>
  {inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(inspectCurrent)}/>}
  {observed&&<div className="pm-standard__form"><p>{t('البنود المسجلة الآن','Currently saved')}:</p><p className="pm-standard__text">{String(observed.contract_clauses??'')||t('لا بنود مسجلة.','No clauses are saved.')}</p><Button tone="secondary" disabled={command.busy} onClick={()=>{command.reviewed();clearValue(String(observed.contract_clauses??''));onSaved(observed);edited.current=false;setObserved(null);}}>{t('استخدام البنود المسجلة','Use the saved clauses')}</Button></div>}
 </section>;
}

export default function SettingsPage(){const scope=usePmAuthorityKey();return <SettingsForAuthority key={scope}/>;}
function SettingsForAuthority(){
 const {t,isAr}=usePmText(),phone=useNarrowScreen(),read=usePmLoad(api=>api.settings(),[]),templates=usePmLoad(api=>api.templates(),[]),[editing,setEditing]=useState<Row|null>(null),[templateAck,setTemplateAck]=useState<{source:Row[]|null;value:Row}|null>(null),position=useRef<TaskPageReturn|null>(null),mounted=useRef(true),latest=useRef(read.data),queue=useRef<ReturnType<typeof createPmQueue>|null>(null);
 latest.current=read.data;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 if(!queue.current)queue.current=createPmQueue(()=>mounted.current&&!!latest.current?.can_change);
 useEffect(()=>{if(editing||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[editing]);
 const data=read.data,onSaved=(value:Row)=>read.setData({...value,can_change:typeof value.can_change==="boolean"?value.can_change:read.data?.can_change});
 if(editing)return <TemplateEditor template={editing} allowed={()=>!!latest.current?.can_change} onClose={()=>setEditing(null)} onSaved={value=>{setTemplateAck({source:templates.data,value});setEditing(null);void templates.reload();}}/>;
 const groups=[{id:'pm-settings-notices',title:t('التنبيهات','Notices'),icon:<BellRing aria-hidden="true"/>},{id:'pm-settings-money',title:t('الإيجارات وأموال الملاك','Rent and owner money'),icon:<Wallet aria-hidden="true"/>},{id:'pm-settings-portals',title:t('البوابات','Portals'),icon:<DoorOpen aria-hidden="true"/>},{id:'pm-settings-clauses',title:t('بنود العقد','Contract clauses'),icon:<FileSignature aria-hidden="true"/>},{id:'pm-settings-checklists',title:t('قوائم الفحص','Inspection checklists'),icon:<ClipboardCheck aria-hidden="true"/>}];
 const shown=templateAck&&templateAck.source===templates.data?[templateAck.value,...(templates.data??[]).filter(row=>row.kind!==templateAck.value.kind)]:templates.data??[];
 return <section className="pm-standard"><PmTop phone={phone} title={t('الإعدادات','Settings')} refresh={{busy:read.loading||templates.loading,onClick:()=>{void read.reload();void templates.reload();}}}/>
 {data&&read.error&&<RevealedFailureBanner message={read.error+t(' آخر قراءة ظاهرة؛ أعد المحاولة.',' The last read is shown; try again.')} attempt={1} placement="in-place" onRetry={read.retry}/>}
 {/* Settings as clear groups (L7.1, owner feedback 6 Dec 2026): an index on the side on a computer, one card per group with what it changes. */}
 <div className="pp-settings">
 {!phone&&<nav className="pp-settings__index" aria-label={t('مجموعات الإعدادات','Settings groups')}>{groups.map(group=><Button key={group.id} tone="quiet" icon={group.icon} onClick={()=>document.getElementById(group.id)?.scrollIntoView({block:'start',behavior:'smooth'})}>{group.title}</Button>)}</nav>}
 <div className="pp-settings__groups">
 <ScreenState status={!data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.')}} failed={{message:read.error,onRetry:read.retry}}>
 {data&&<><PpSection id="pm-settings-notices" icon={<BellRing aria-hidden="true"/>} title={t('التنبيهات','Notices')} line={t('متى تظهر نهايات العقود والاتفاقيات في «اليوم». تُحفظ تلقائياً.','When lease and agreement endings show on Today. They save on their own.')}><div className="pm-standard__grid">{(['lease_notice_days','agreement_notice_days'] as const).map(setting=><TimingSetting key={setting} setting={setting} s={data} serialize={queue.current!} onSaved={onSaved}/>)}</div></PpSection>
 <PpSection id="pm-settings-money" icon={<Wallet aria-hidden="true"/>} title={t('الإيجارات وأموال الملاك','Rent and owner money')} line={t('تشغيله يطلب ملاحظة اعتماد المحاسب أولاً.','Turning it on asks for the accountant’s approval note first.')}><RiskSetting kind="rent_enabled" data={data} onSaved={onSaved}/></PpSection>
 <PpSection id="pm-settings-portals" icon={<DoorOpen aria-hidden="true"/>} title={t('البوابات','Portals')} line={t('تبقى مغلقة حتى تُراجع صلاحيات الملفات.','Keep them closed until file access is reviewed.')}>{(['owner','tenant','contractor'] as const).map(kind=><RiskSetting key={kind} kind={kind} data={data} onSaved={onSaved}/>)}</PpSection>
 <PpSection id="pm-settings-clauses" icon={<FileSignature aria-hidden="true"/>} title={t('البنود القياسية لعقد الإدارة','Standard clauses of the management contract')} line={t('تُطبع بعد الحقائق في عقد كل طلب تعاقد.','They print after the facts in every contract request’s contract.')}><ClausesSetting s={data} serialize={queue.current!} onSaved={onSaved}/></PpSection></>}
 </ScreenState>
 <PpSection id="pm-settings-checklists" icon={<ClipboardCheck aria-hidden="true"/>} title={t('قوائم الفحص','Inspection checklists')} line={shown.length?t('البنود التي تُفحص عند الاستلام والتسليم والفحص الدوري.','What is checked at move-in, move-out and routine inspections.')+' '+t('العدد','Count')+': '+shown.length:t('البنود التي تُفحص عند الاستلام والتسليم والفحص الدوري.','What is checked at move-in, move-out and routine inspections.')}>{templates.error&&<RevealedFailureBanner placement="in-place" message={templates.error} attempt={1} onRetry={templates.retry}/>}<ScreenState status={!templates.data?templates.error?/permission|صلاحية/i.test(templates.error)?'no-access':'failed':'loading':shown.length?'ready':'empty'} loading={{variant:'list'}} noAccess={{message:t('عرض قوائم الفحص يتطلب صلاحية عرض الأملاك.','Viewing checklists requires property access.')}} failed={{message:templates.error,onRetry:templates.retry}} empty={{message:t('لا توجد قوائم فحص في هذه القراءة.','There are no checklists in this read.')}}>
 <div className="pp-checklists">{shown.map(template=>{const items=(template.items??[]) as Row[];return <section key={String(template.kind)} data-standard-row={String(template.kind)} className="pp-checklist"><div className="pm-standard__head"><h3>{String((isAr?template.name_ar:template.name_en)??template.kind)} · {t('النسخة','Version')} <bdi>{String(template.version_no)}</bdi></h3>{!!data?.can_change&&<Button tone="secondary" onClick={()=>{position.current=captureTaskPageReturn();setEditing(template);}}>{t('تعديل في نسخة جديدة','Edit in a new version')}</Button>}</div><p className="pp-checklist__items" aria-label={t('البنود','Items')+': '+items.length}>{items.map((item,index)=><StatusChip key={String(item.code??index)} tone="sand">{String((isAr?item.label_ar:item.label_en)??'')}</StatusChip>)}</p></section>;})}</div>
 </ScreenState></PpSection></div></div></section>;
}
