/** Ordinary notice timing autosaves; financial/portal access changes keep their explicit consequences. */
import {useContext,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {useCanAccessPage} from '@/hooks/usePermission';
import {useHas} from '@/lib/access/useAccess';
import {EjarOfficeSection,EjarReadinessSection} from './EjarConnector';
import {PmEjarSupports} from './PmEjarWorkspace';
import {PmImportHistory} from './PmImportWorkspace';
import {PmPapersList} from './PmPapersList';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {Button} from '@/components/ui/standard/Button';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {createPmQueue,usePmAuthorityKey,usePmMemoryDraft} from './designScope';
import {usePmText} from './standardPm';
import {PlaceCard,PlaceColumns,PlaceTop} from './placesParts';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {useAct,usePmLoad} from './parts';
import {RiskSetting} from './RiskSetting';
import {TemplateEditor} from './TemplateEditor';
import {RentCeilingSetting} from './lease/RentCeilingSetting';
type Setting='lease_notice_days'|'agreement_notice_days'|'next_tenant_days'|'enquiry_reply_minutes';
/**
 * One setting on one row (P13.K5): the number, then its save. The two notice settings share one hint under them, given
 * as `hintId`; a setting with a hint of its own shows it under its row. The hint still describes the field.
 */
function TimingSetting({setting,s,serialize,onSaved,hintId}:{setting:Setting;s:Row;serialize:<T>(work:()=>Promise<T>)=>Promise<T>;onSaved:(value:Row)=>void;hintId?:string}){
 const api=useContext(PmApiContext),{t}=usePmText(),ownHintId=useId(),initial=String(s[setting]),[value,setValue,clearValue]=usePmMemoryDraft(`setting:${setting}`,()=>initial),[canonical,setCanonical]=useState(initial),edited=useRef(false),[observed,setObserved]=useState<Row|null>(null);
 const allowed=()=>Boolean(s.can_change),minutes=setting==='enquiry_reply_minutes',maximum=minutes?1440:365,valid=(raw:string)=>/^\d{1,4}$/.test(raw)&&Number(raw)<=maximum;
 const command=usePmReceipt<Row>(`setting:${setting}`,allowed,result=>{setCanonical(String(result[setting]));clearValue(String(result[setting]));setObserved(null);edited.current=false;onSaved(result);});
 const inspect=useAct(),inspectCurrent=()=>inspect.act(()=>api.settings(),value=>setObserved(value as Row));
 const source=useRef(initial);if(source.current!==initial){source.current=initial;setCanonical(initial);if(value===canonical&&!edited.current&&!command.uncertain)clearValue(initial);}
 const save=async(next=value,automatic=false)=>{
  if(command.busy||!allowed()||!valid(next)||automatic&&(!edited.current||!!command.error))return false;
  if(!command.uncertain&&!command.error&&Number(next)===Number(canonical))return true;
  return command.run(()=>serialize(()=>api.saveSettings({[setting]:Number(next)})),async()=>{const result=await api.settings();if(result[setting]!==Number(next))throw new UserFacingError(t('القيمة المسجلة مختلفة. راجعها قبل تغيير جديد؛ إدخالك ما زال هنا.','The saved value is different. Review it before a new change; your entry is still here.'));return result;});
 };
 const label=minutes?t('دقائق الرد على استفسار إيجار جديد','Minutes to answer a new renting enquiry'):setting==='lease_notice_days'?t('أيام التنبيه قبل نهاية العقد','Days of notice before a lease ends'):setting==='next_tenant_days'?t('أيام عرض الوحدة للمستأجر التالي قبل أن تفرغ','Days before a unit is free to offer it to the next tenant'):t('أيام التنبيه قبل نهاية الاتفاقية','Days of notice before an agreement ends');
 const ownHint=minutes?t('تُحسب الدقائق ضمن ساعات عمل إدارة الأملاك، فإن مضت دون رد ظهر الاستفسار المحوَّل من المبيعات أو من المساعد بوسم «متأخرة». اكتب 0 ليُعدّ متأخراً فور وصوله.','Counted in Property Management working hours; once they pass without a reply, an enquiry sent by Sales or the assistant shows the Overdue tag. 0 marks it late as soon as it arrives.'):setting==='next_tenant_days'?t('الوحدات التي ينتهي عقدها خلال هذه الأيام تظهر في «إنشاء عقد» للمستأجر التالي؛ 0 يعني الوحدات الشاغرة فقط.','Units whose lease ends within these days are offered in Create a lease for the next tenant; 0 offers vacant units only.'):null;
 return <section className="pm-settings__setting" aria-label={label}><PmReceiptFailure command={command} retry={()=>pmRetry(()=>save())}/>
  <div className="pm-settings__row"><TextField className="pm-settings__days" label={label} value={value} onChange={next=>{if(!command.busy&&!command.uncertain){edited.current=true;setValue(next);}}} onBlur={()=>{void save(value,true);}} inputMode="numeric" dir="ltr" disabled={command.busy||command.uncertain||!allowed()} validate={raw=>valid(raw)?undefined:t(`أدخل عدداً صحيحاً من 0 إلى ${maximum}.`,`Enter a whole number from 0 to ${maximum}.`)} aria-describedby={ownHint?ownHintId:hintId}/>
  <Button tone="quiet" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={!allowed()?t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.'):command.uncertain?t('تحقق من النتيجة السابقة أولاً.','Check the previous result first.'):!valid(value)?(minutes?t('صحح عدد الدقائق أولاً.','Correct the number of minutes first.'):t('صحح عدد الأيام أولاً.','Correct the number of days first.')):undefined} onClick={async()=>{await save();}}>{Number(value)===Number(canonical)?t('يُحفظ تلقائياً','Saves automatically'):t('حفظ التغيير','Save change')}</Button></div>
  {ownHint&&<p id={ownHintId} className="pm-settings__hint">{ownHint}</p>}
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
   <TextField label={label} textarea rows={5} value={value} onChange={next=>{if(!command.busy&&!command.uncertain){edited.current=true;setValue(next);}}} disabled={command.busy||command.uncertain||!allowed()} maxLength={CLAUSES_LIMIT}
    validate={raw=>valid(raw)?undefined:t('اختصر البنود إلى 20,000 حرف على الأكثر.','Shorten the clauses to 20,000 characters at most.')} hint={t('اكتبها كما تُطبع؛ يبقى كل سطر في مكانه. إن تُركت فارغة طُبع مكانها سطر يذكّر بإضافتها.','Write them as they print; every line keeps its place. Left empty, the contract prints a line reminding to add them.')}/>
  </StandardForm>
  <div className="pm-standard__actions"><Button tone="secondary" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={!allowed()?t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.'):command.uncertain?t('تحقق من النتيجة السابقة أولاً.','Check the previous result first.'):!valid(value)?t('اختصر البنود أولاً.','Shorten the clauses first.'):value===initial&&!command.error?t('لا تغيير لحفظه.','There is no change to save.'):undefined} onClick={async()=>{await save();}}>{t('حفظ البنود','Save the clauses')}</Button>
  {command.uncertain&&<Button tone="secondary" busy={inspect.busy} onClick={async()=>{await inspectCurrent();}}>{t('مراجعة البنود المسجلة','Review the saved clauses')}</Button>}</div>
  {inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(inspectCurrent)}/>}
  {observed&&<div className="pm-standard__form"><p>{t('البنود المسجلة الآن','Currently saved')}:</p><p className="pm-standard__text">{String(observed.contract_clauses??'')||t('لا بنود مسجلة.','No clauses are saved.')}</p><Button tone="secondary" disabled={command.busy} onClick={()=>{command.reviewed();clearValue(String(observed.contract_clauses??''));onSaved(observed);edited.current=false;setObserved(null);}}>{t('استخدام البنود المسجلة','Use the saved clauses')}</Button></div>}
 </section>;
}

export default function SettingsPage(){const scope=usePmAuthorityKey();return <SettingsForAuthority key={scope}/>;}
/**
 * Settings is one of the eight places (owner decision 2026-12-06, docs/property-management.md «Places»). It shows to
 * anyone holding one of its cards' keys, and each card shows by its own key, as it did in its former section:
 * the office settings (pm.settings), «ربط المكتب بإيجار» (pm.ejar.office or pm.ejar.send), «جاهزية العقود لإيجار»
 * (pm.ejar.send), «ما يدعمه إيجار» (read with pm.leasing.view, changed with pm.settings), «الاستيرادات السابقة»
 * (pm.import) and, until every record shows its papers, «الأوراق» (pm.papers.view).
 *
 * P13.K5 (owner UI rule 16): the setting cards sit in two columns, each setting on one row, with the Ejar office card
 * under the clauses and checklists; the cards that hold a table (Ejar readiness, what Ejar supports, earlier imports,
 * papers) then take the whole width, as a table needs (P13.S4.1). A phone reads the first column, then the second,
 * then the tables: the cards' former order.
 */
function SettingsForAuthority(){
 const {t}=usePmText(),phone=useNarrowScreen(),settingsPage=useCanAccessPage('pm_settings'),settingsKey=useHas('property','pm.settings'),canSettings=settingsPage&&settingsKey,canEjar=useCanAccessPage('pm_ejar'),canImports=useCanAccessPage('pm_imports'),canPapers=useCanAccessPage('pm_papers'),office=useHas('property','pm.ejar.office'),send=useHas('property','pm.ejar.send');
 const ejarOffice=office||send?<EjarOfficeSection key="ejar-office"/>:null;
 const tables=<>{send&&<EjarReadinessSection/>}
  {canSettings&&canEjar&&<section id="pm-ejar-supports" aria-label={t('ما يدعمه إيجار','What Ejar supports')}><PmEjarSupports/></section>}
  {canImports&&<section id="pm-imports" aria-label={t('الاستيرادات السابقة','Earlier imports')}><PmImportHistory/></section>}
  {canPapers&&<PmPapersList embedded/>}</>;
 if(canSettings)return <OfficeSettings ejarOffice={ejarOffice} tables={tables}/>;
 // Each moved card brings its own refresh; the page title needs none.
 return <section className="pm-standard pm-places"><PlaceTop phone={phone} title={t('الإعدادات','Settings')}/><div className="pm-settings"><RentCeilingSetting/>{ejarOffice}{tables}</div></section>;
}
function OfficeSettings({ejarOffice,tables}:{ejarOffice:ReactNode;tables:ReactNode}){
 const {t,isAr}=usePmText(),phone=useNarrowScreen(),endingsHint=useId(),read=usePmLoad(api=>api.settings(),[]),templates=usePmLoad(api=>api.templates(),[]),[editing,setEditing]=useState<Row|null>(null),[templateAck,setTemplateAck]=useState<{source:Row[]|null;value:Row}|null>(null),position=useRef<TaskPageReturn|null>(null),mounted=useRef(true),latest=useRef(read.data),queue=useRef<ReturnType<typeof createPmQueue>|null>(null);
 latest.current=read.data;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 if(!queue.current)queue.current=createPmQueue(()=>mounted.current&&!!latest.current?.can_change);
 useEffect(()=>{if(editing||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[editing]);
 const data=read.data,onSaved=(value:Row)=>read.setData({...value,can_change:typeof value.can_change==="boolean"?value.can_change:read.data?.can_change});
 if(editing)return <TemplateEditor template={editing} allowed={()=>!!latest.current?.can_change} onClose={()=>setEditing(null)} onSaved={value=>{setTemplateAck({source:templates.data,value});setEditing(null);void templates.reload();}}/>;
 const shown=templateAck&&templateAck.source===templates.data?[templateAck.value,...(templates.data??[]).filter(row=>row.kind!==templateAck.value.kind)]:templates.data??[];
 /* next_tenant_days (pm-lease's migration 20261206235000) shows once the server returns it as a number. */
 const notices=data?<PlaceCard key="notices" title={t('التنبيهات','Notices')}>
  <TimingSetting setting="lease_notice_days" s={data} serialize={queue.current!} onSaved={onSaved} hintId={endingsHint}/>
  <TimingSetting setting="agreement_notice_days" s={data} serialize={queue.current!} onSaved={onSaved} hintId={endingsHint}/>
  <p id={endingsHint} className="pm-settings__hint">{t('يحددان متى تظهر النهايات في «اليوم»؛ 0 يعني يوم النهاية فقط.','They set when endings appear on Today; 0 means the ending day only.')}</p>
  {typeof data.next_tenant_days==='number'&&<TimingSetting setting="next_tenant_days" s={data} serialize={queue.current!} onSaved={onSaved}/>}
  {/* enquiry_reply_minutes (20261218900000) shows once the server returns it as a number. */}
  {typeof data.enquiry_reply_minutes==='number'&&<TimingSetting setting="enquiry_reply_minutes" s={data} serialize={queue.current!} onSaved={onSaved}/>}
 </PlaceCard>:null;
 const office=<ScreenState key="office" status={!data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.')}} failed={{message:read.error,onRetry:read.retry}}>
  {data&&<div className="pm-settings__col">{notices}
   <PlaceCard title={t('الإيجارات وأموال الملاك','Rent and owner money')}><RiskSetting kind="rent_enabled" data={data} onSaved={onSaved}/></PlaceCard>
   <RentCeilingSetting/>
   {/* The caution applies while a portal is open, so it stays in view (P13.S7.4); what a portal does sits behind the ⓘ once, not under each switch (P13.S2). */}
   <PlaceCard title={t('البوابات','Portals')} help={<p>{t('يتيح فتح البوابة للحسابات المرتبطة بهذا النوع رؤية بياناتها وملفاتها المسموحة.','Opening a portal allows linked accounts of that type to see their permitted data and files.')}</p>}><p className="pm-standard__note">{t('تبقى مغلقة حتى تُراجع صلاحيات الملفات.','Keep them closed until file access is reviewed.')}</p>{(['owner','tenant','contractor'] as const).map(kind=><RiskSetting key={kind} kind={kind} data={data} onSaved={onSaved} explainedByCard/>)}</PlaceCard>
  </div>}
 </ScreenState>;
 const clauses=data?<PlaceCard key="clauses" title={t('البنود القياسية لعقد الإدارة','Standard clauses of the management contract')} help={<p>{t('تُطبع بعد الحقائق في عقد كل طلب تعاقد.','They print after the facts in every contract request’s contract.')}</p>}><ClausesSetting s={data} serialize={queue.current!} onSaved={onSaved}/></PlaceCard>:null;
 const checklists=<PlaceCard key="checklists" title={t('قوائم الفحص','Inspection checklists')}>{templates.error&&<RevealedFailureBanner placement="in-place" message={templates.error} attempt={1} onRetry={templates.retry}/>}<ScreenState status={!templates.data?templates.error?/permission|صلاحية/i.test(templates.error)?'no-access':'failed':'loading':shown.length?'ready':'empty'} loading={{variant:'list'}} noAccess={{message:t('عرض قوائم الفحص يتطلب صلاحية عرض الأملاك.','Viewing checklists requires property access.')}} failed={{message:templates.error,onRetry:templates.retry}} empty={{message:t('لا توجد قوائم فحص في هذه القراءة.','There are no checklists in this read.')}}>
  <ul className="pm-settings__list" aria-label={t('قوائم الفحص','Inspection checklists')}>{shown.map(template=><li key={String(template.kind)} data-standard-row={String(template.kind)} className="pm-settings__item"><div className="pm-settings__item-text"><h3>{String((isAr?template.name_ar:template.name_en)??template.kind)} <span className="pm-settings__version">{t('النسخة','Version')} <bdi>{String(template.version_no)}</bdi></span></h3><p className="pm-standard__note">{((template.items??[]) as Row[]).map(item=>String((isAr?item.label_ar:item.label_en)??'')).join(isAr?'، ':', ')}</p></div>{!!data?.can_change&&<Button tone="secondary" onClick={()=>{position.current=captureTaskPageReturn();setEditing(template);}}>{t('تعديل في نسخة جديدة','Edit in a new version')}</Button>}</li>)}</ul>
 </ScreenState></PlaceCard>;
 return <section className="pm-standard pm-places"><PlaceTop phone={phone} title={t('الإعدادات','Settings')} refresh={{busy:read.loading||templates.loading,onClick:()=>{void read.reload();void templates.reload();}}}/>
  {data&&read.error&&<RevealedFailureBanner message={read.error+t(' آخر قراءة ظاهرة؛ أعد المحاولة.',' The last read is shown; try again.')} attempt={1} placement="in-place" onRetry={read.retry}/>}
  <div className="pm-settings"><PlaceColumns first={[office]} second={[clauses,checklists,ejarOffice]}/>{tables}</div>
 </section>;
}
