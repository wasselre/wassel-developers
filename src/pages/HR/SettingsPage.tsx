/** HR settings keep the original policy values and partial-patch API. */
import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HrApiContext, type Row } from '@/lib/hr/api';
import { refusalCode } from '@/lib/parties/errors';
import { COUNTING, PAY, word } from '@/lib/hr/labels';
import { addDays, daysText, monthsText } from '@/lib/hr/format';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList } from '@/components/ui/standard/DataList';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { UndoBar } from '@/components/ui/standard/UndoBar';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { EmptyState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import { Facts, HrChoice, HrHistory, Quoted, hrMoment, hrRange, latin } from './standard';
import { confirmedHrRefusal, HrCalendarField, HrChoiceField, hrMay, hrRetry, useHrPageCommand, useHrPageRead } from './availabilityDesign';
import { SettingsSaveState, settingsUndoCommand, useHrSettingsWrite } from './settingsDesign';
import { personName, text, useT } from './parts';
import './availabilityStandard.css';
export default function SettingsPage() {
 const actor=useAppStore((s)=>`${s.currentUserId}:${s.authUid??''}`),access=useAccessStore((s)=>s.me);
 const authority=JSON.stringify([access?.user_id,access?.is_owner,access?.workspaces.filter(w=>w.kind==='hr').map(w=>[w.id,w.member,w.permissions])]);
 return <TaskPageBoundary><SettingsForActor key={`${actor}:${authority}`}/></TaskPageBoundary>;
}
function SettingsForActor(){
 const t=useT(),phone=useNarrowScreen(),canRead=hrMay('hr.settings')||hrMay('hr.leave.policies'),read=useHrPageRead(a=>a.settings(),'settings',canRead),view=useListState('hr-settings',{extras:['group']});
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const [local,setLocal]=useState<{base:Row|null;value:Row|null}>({base:null,value:null}),[busy,setBusy]=useState(false),[undo,setUndo]=useState<SettingUndo|null>(null);
 const data=local.base===read.data?local.value:read.data,onSaved=(value:Row)=>setLocal({base:read.data,value});
 const edit=!!(data?.can as Row|undefined)?.edit&&hrMay('hr.settings'),allowed=()=>edit&&!read.error&&!read.loading;
 const groups=[...(edit?[{id:'switch',ar:'تشغيل المساحة',en:'Workspace switch'},{id:'calendar',ar:'الإجازات والعطل',en:'Leave and holidays'},{id:'templates',ar:'بنود القوائم',en:'Checklist items'}]:[]),...(hrMay('hr.leave.policies')?[{id:'policies',ar:'سياسة الإجازات',en:'Leave policy'}]:[]),...(hrMay('hr.history.view')?[{id:'history',ar:'سجل الإعدادات والسياسة',en:'Settings and policy history'}]:[])];
 const selected=groups.some(g=>g.id===view.extras.group)?view.extras.group!:phone?'':groups[0]?.id??'';
 return <section className="hr-availability-standard" aria-label={t('الإعدادات','Settings')}><PageTop title={t('إعدادات الموارد البشرية','HR settings')} phone={phone}/><div className="hr-availability-actions"><Button tone="quiet" busy={read.loading} disabled={busy} onClick={()=>{void read.reload();}}>{t('تحديث','Refresh')}</Button></div>
 {!canRead&&<NoAccessState/>}{read.error&&<FailureBanner message={read.error} attempt={read.attempt} onRetry={read.retry} onClose={read.closeError}/>} {read.loading&&!data&&<LoadingShapes variant="form"/>}
 {data&&<div className="hr-settings-layout"><nav aria-label={t('مجموعات الإعدادات','Settings groups')} hidden={phone&&!!selected} className="hr-settings-groups">{groups.map(g=><Button key={g.id} tone={selected===g.id?'secondary':'quiet'} fullWidth disabled={busy} aria-current={selected===g.id?'page':undefined} onClick={()=>view.setExtra('group',g.id)}>{t(g.ar,g.en)}</Button>)}</nav><div className="hr-availability-section">
 {phone&&selected&&<Button tone="quiet" disabled={busy} onClick={()=>view.setExtra('group','')}>{t('العودة للإعدادات','Back to settings')}</Button>}
 <div hidden={selected!=='switch'}>{edit&&<WorkspaceSwitch data={data} allowed={allowed} onSaved={onSaved} onBusy={setBusy} onUndoReady={setUndo} undoLocked={!!undo}/>}</div>
 <div hidden={selected!=='calendar'}>{edit&&<CalendarSettings data={data} allowed={allowed} onSaved={onSaved} onBusy={setBusy} onUndoReady={setUndo}/>}</div>
 <div hidden={selected!=='templates'}>{edit&&<Templates data={data} allowed={allowed} onSaved={onSaved} onBusy={setBusy} onUndoReady={setUndo} undoLocked={!!undo}/>}</div>
 <div hidden={selected!=='policies'}>{hrMay('hr.leave.policies')&&<Policies/>}</div>
 <div hidden={selected!=='history'}>{hrMay('hr.history.view')&&<section className="hr-availability-section"><h2>{t('سجل الإعدادات والسياسة','Settings and policy history')}</h2><HrHistory entity="settings" id={null}/></section>}</div>
 </div></div>}
 {undo&&createPortal(<UndoBar key={undo.id} message={undo.message} onUndo={async()=>{await undo.run();if(!mounted.current)return;setUndo(null);requestAnimationFrame(()=>{if(!mounted.current)return;const target=document.querySelector<HTMLElement>('[data-task-page] h1')??document.querySelector<HTMLElement>('.hr-availability-standard h1');if(target){target.tabIndex=-1;target.focus();}});}} onExpire={()=>{undo.expire();setUndo(null);}}/>,document.fullscreenElement||document.body)}
 </section>;
}
type SettingUndo={id:string;message:string;run:()=>Promise<void>;expire:()=>void};
type SettingsProps={data:Row;allowed:()=>boolean;onSaved:(value:Row)=>void;onBusy:(busy:boolean)=>void;onUndoReady?:(undo:SettingUndo)=>void;undoLocked?:boolean};
function WorkspaceSwitch({data,allowed,onSaved,onBusy,onUndoReady,undoLocked}:SettingsProps){
 const t=useT(),lang=useStandardLanguage(),ar=lang==='ar',form=useStandardForm(),[off,setOff]=useState(false),[reason,setReason]=useState('');
 const before=useRef<{enabled:boolean;reason:string|null}|null>(null),live=useRef<ReturnType<typeof useHrSettingsWrite>|null>(null),currentData=useRef(data);currentData.current=data;
 const command=useHrSettingsWrite(allowed,value=>{
  onSaved(value);const original=before.current;if(!original)return;before.current=null;
  onUndoReady?.({id:crypto.randomUUID(),message:value.enabled===false?t('أُوقفت الموارد البشرية.','HR switched off.'):t('شُغّلت الموارد البشرية.','HR switched on.'),expire:()=>{},run:async()=>{
   const current=await settingsUndoCommand(live,t('أعد قراءة الإعدادات قبل التراجع.','Reread settings before undoing.'));
   const why=original.enabled?null:original.reason||t('تراجع عن تشغيل الموارد البشرية','Undo switching HR on');
   const saved=current.snapshot()??currentData.current;if(saved.enabled===original.enabled&&(original.enabled||(saved.switch as Row|null)?.reason===why))return;
   if(!await current.save({},original.enabled,why))throw new UserFacingError(t('لم يتأكد التراجع؛ أعد المحاولة.','Undo was not confirmed; try again.'));
  }});
 },onBusy);live.current=command;
 const on=data.enabled!==false,sw=data.switch as Row|null;
 const remember=()=>{if(!before.current)before.current={enabled:on,reason:text(sw?.reason)||null};};
 const stop=async()=>{if(!form.check())return false;remember();const ok=await command.save({},false,reason.trim());if(ok){setOff(false);setReason('');}return ok;};
 return <section className="hr-availability-section"><h2>{t('تشغيل مساحة العمل','Workspace switch')}</h2><StatusChip tone={on?'success':'sand'}>{on?t('تعمل','On'):t('متوقفة','Off')}</StatusChip>{!!sw?.changed_at&&<p className="hr-availability-metadata">{hrMoment(sw.changed_at,lang)} · {personName(sw.changed_by as Row|null,ar)}</p>}{!!sw?.reason&&<Quoted>{text(sw.reason)}</Quoted>}
 <p>{t('وهي متوقفة تبقى القراءة متاحة وتنتظر التغييرات.','While it is off, reading works and changes wait.')}</p><Button tone="secondary" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={undoLocked?t('استخدم التراجع الحالي أو انتظر انتهاؤه.','Use the current undo or wait for it to finish.'):!allowed()||command.uncertain?t('أعد قراءة الإعدادات أولاً.','Reread settings first.'):undefined} onClick={()=>{if(on){before.current=null;setReason('');setOff(true);}else{remember();void command.save({},true,null);}}}>{on?t('إيقاف','Switch off'):t('تشغيل','Switch on')}</Button><SettingsSaveState command={command}/>
 <Overlay open={off} title={t('إيقاف الموارد البشرية','Switch HR off')} closeBlocked={command.busy} onClose={()=>{if(!command.busy)setOff(false);}} primary={{label:t('إيقاف','Switch off'),tone:'danger',busy:command.busy,disabledReason:allowed()&&!command.uncertain?undefined:t('أعد قراءة الإعدادات أولاً.','Reread settings first.'),onClick:async()=>{await stop();}}} secondary={{label:t('تراجع','Back'),initialFocus:true,onClick:()=>{if(!command.busy)setOff(false);}}}><StandardForm form={form} className="hr-availability-form" onSubmit={()=>{void stop();}}><p>{t('تتوقف تغييرات الموارد البشرية حتى تشغيلها؛ تبقى القراءة والسجل.','HR changes wait until it is switched on; reading and history remain.')}</p>{command.error&&<RevealedFailureBanner message={command.uncertain?t('لم يتأكد الحفظ. إعادة المحاولة تقرأ الإعداد دون تكرار التغيير.','Saving was not confirmed. Retry reads the setting without repeating the change.'):command.error} attempt={command.attempt} onClose={command.closeError} onRetry={()=>hrRetry(stop)}/>}<TextField label={t('لماذا تتوقف الموارد البشرية؟','Why is HR switched off?')} value={reason} onChange={setReason} required maxLength={500} disabled={command.busy||command.uncertain}/></StandardForm></Overlay>
 </section>;
}

const DAYS:Array<[number,string,string]>=[[7,'الأحد','Sunday'],[1,'الاثنين','Monday'],[2,'الثلاثاء','Tuesday'],[3,'الأربعاء','Wednesday'],[4,'الخميس','Thursday'],[5,'الجمعة','Friday'],[6,'السبت','Saturday']];
function CalendarSettings({data,allowed,onSaved,onBusy,onUndoReady,undoLocked}:SettingsProps){
 const t=useT(),language=useStandardLanguage(),ar=language==='ar',form=useStandardForm(),[draft,setDraft]=useState<Row>(data),[holiday,setHoliday]=useState<number|null>(null),[from,setFrom]=useState(''),[to,setTo]=useState(''),[nameAr,setNameAr]=useState(''),[nameEn,setNameEn]=useState(''),[undoActive,setUndoActive]=useState(false);
 const latest=useRef(draft);latest.current=draft;
 const removed=useRef<{row:Row;index:number;count:number}|null>(null),live=useRef<ReturnType<typeof useHrSettingsWrite>|null>(null);
 const command=useHrSettingsWrite(allowed,(value)=>{
  onSaved(value);
  const item=removed.current;if(!item)return;removed.current=null;setUndoActive(true);
  onUndoReady?.({id:crypto.randomUUID(),message:t('أُزيلت العطلة.','Holiday removed.'),expire:()=>setUndoActive(false),run:async()=>{
   const currentCommand=await settingsUndoCommand(live,t('أعد قراءة الإعدادات قبل التراجع.','Reread settings before undoing.'));
   const current=((currentCommand.snapshot()?.holidays??latest.current.holidays??[])as Row[]).map(h=>({...h}));
   if(current.filter(h=>JSON.stringify(h)===JSON.stringify(item.row)).length>=item.count){setUndoActive(false);return;}current.splice(Math.min(item.index,current.length),0,item.row);
   if(!await currentCommand.save({holidays:current}))throw new UserFacingError(t('لم يتأكد التراجع؛ أعد المحاولة.','Undo was not confirmed; try again.'));setUndoActive(false);
  }});
 },onBusy);live.current=command;
 useEffect(()=>{if(!command.error&&!command.uncertain)setDraft(data);},[data]);
 const disabled=command.busy||command.uncertain||!allowed(),holidays=(draft.holidays??[])as Row[],weekend=((draft.weekend??[5,6])as number[]).map(Number);
 const change=(patch:Row)=>{if(disabled)return;removed.current=null;setDraft(old=>({...old,...patch}));void command.save(patch);};
 const edit=(index:number)=>{const h=holidays[index];setFrom(text(h?.from));setTo(text(h?.to));setNameAr(text(h?.name_ar));setNameEn(text(h?.name_en));command.closeError();setHoliday(index);};
 const saveHoliday=async()=>{
  if(!form.check()||holiday==null)return false;
  const next=holidays.map(h=>({...h})),item={from,to:to||from,name_ar:nameAr,name_en:nameEn};
  if(holiday===next.length)next.push(item);else next[holiday]=item;
  removed.current=null;setDraft(old=>({...old,holidays:next}));const ok=await command.save({holidays:next});if(ok)setHoliday(null);return ok;
 };
 const remove=async(index:number)=>{if(disabled||undoActive||undoLocked)return;removed.current={row:{...holidays[index]},index,count:holidays.filter(h=>JSON.stringify(h)===JSON.stringify(holidays[index])).length};const next=holidays.filter((_,i)=>i!==index);setDraft(old=>({...old,holidays:next}));await command.save({holidays:next});};
 return <section className="hr-availability-section"><h2>{t('الإجازات والعطل','Leave and holidays')}</h2><p>{t('تحدد سنة الرصيد وأيام الراحة والعطل التي يستعملها احتساب الإجازات.','These set the balance year, rest days and holidays used when counting leave.')}</p>
 <HrChoice label={t('سنة الإجازة','Leave year')} value={text(draft.leave_year)||'hire_date'} disabled={disabled} onChange={leave_year=>change({leave_year})} options={[{value:'hire_date',label:t('من تاريخ بداية خدمة كل موظف','From each person’s start date')},{value:'calendar',label:t('السنة الميلادية','The calendar year')}]}/>
 <div className="hr-availability-section"><h3>{t('أيام الراحة الأسبوعية','Weekly rest days')}</h3>{DAYS.map(([n,arabic,english])=><Tick key={n} label={ar?arabic:english} checked={weekend.includes(n)} disabled={disabled||!weekend.includes(n)&&weekend.length>=3} onChange={checked=>change({weekend:checked?[...weekend,n]:weekend.filter(day=>day!==n)})}/>)}</div>
 <Tick label={t('يوم التأسيس (22 فبراير) واليوم الوطني (23 سبتمبر) كل سنة','Founding Day (22 February) and National Day (23 September) every year')} description={t('تُحتسب العطلتان الثابتتان عند حساب أيام الإجازة.','The two fixed holidays are included when counting leave days.')} checked={draft.fixed_holidays!==false} disabled={disabled} onChange={fixed_holidays=>change({fixed_holidays})}/><SettingsSaveState command={command}/>
 <h3>{t('العطل بتاريخها','Dated holidays')}</h3><p>{t('عيد الفطر 4 أيام وعيد الأضحى 4 أيام حسب التقويم الهجري كل سنة، وأي يوم تعويض.','Eid al-Fitr 4 days and Eid al-Adha 4 days by the Hijri calendar each year, and any day in lieu.')}</p>
 <ul className="hr-availability-cards">{holidays.map((h,index)=><li key={index} className="hr-availability-card"><h3>{text(ar?h.name_ar:h.name_en)}</h3><p>{hrRange(h.from,h.to||h.from,language)}</p><div className="hr-availability-actions"><Button tone="secondary" disabled={disabled||undoActive||undoLocked} onClick={()=>edit(index)}>{t('تعديل','Edit')}</Button><Button tone="quiet" disabled={disabled||undoActive||undoLocked} onClick={()=>{void remove(index);}}>{t('حذف','Remove')}</Button></div></li>)}</ul>
 {!holidays.length&&<EmptyState message={t('ستظهر هنا العطل المحددة بتاريخها.','Dated holidays will appear here.')} action={{label:t('عطلة','Holiday'),onClick:()=>edit(0),disabledReason:disabled||undoLocked?t('أعد القراءة أو أكمل الإجراء الحالي أولاً.','Refresh the read or finish the current action first.'):undefined}}/>}
 {!!holidays.length&&<Button tone="secondary" disabled={disabled||undoActive||undoLocked} disabledReason={holidays.length>=60?t('يمكن حفظ 60 عطلة كحد أقصى.','Up to 60 dated holidays can be stored.'):undefined} onClick={()=>edit(holidays.length)}>{t('عطلة','Holiday')}</Button>}<p>{t('العطل داخل الإجازة السنوية تمددها ولا تُحسب منها. إذا وافقت العطلة يوم راحة أضف يوم التعويض هنا.','Holidays inside annual leave extend it and are not counted. When a holiday falls on a rest day, add its day in lieu here.')}</p>
 <Overlay open={holiday!==null} title={t('العطلة','Holiday')} closeBlocked={command.busy} onClose={()=>{if(!command.busy)setHoliday(null);}} primary={{label:t('حفظ العطلة','Save holiday'),busy:command.busy,disabledReason:disabled?t('انتظر اكتمال القراءة أو الحفظ.','Wait for reading or saving to finish.'):undefined,onClick:async()=>{await saveHoliday();}}} secondary={{label:t('إلغاء','Cancel'),onClick:()=>{if(!command.busy)setHoliday(null);}}}><StandardForm form={form} className="hr-availability-form" onSubmit={()=>{void saveHoliday();}}>{command.error&&<RevealedFailureBanner message={command.uncertain?t('لم يتأكد الحفظ. إعادة المحاولة تقرأ الإعداد دون تكرار التغيير.','Saving was not confirmed. Retry reads the setting without repeating the change.'):command.error} attempt={command.attempt} onClose={command.closeError} onRetry={()=>hrRetry(saveHoliday)}/>}<HrCalendarField form={form} label={t('من','From')} value={from} onChange={setFrom} required disabled={command.busy||command.uncertain}/><HrCalendarField form={form} label={t('إلى','To')} value={to} min={from||undefined} max={from?addDays(from,14):undefined} onChange={setTo} disabled={command.busy||command.uncertain}/><TextField label={t('الاسم بالعربية','Name in Arabic')} value={nameAr} onChange={setNameAr} required maxLength={80} disabled={command.busy||command.uncertain}/><TextField label={t('الاسم بالإنجليزية','Name in English')} value={nameEn} onChange={setNameEn} required maxLength={80} disabled={command.busy||command.uncertain}/></StandardForm></Overlay>
 </section>;
}

const TEMPLATE_KINDS=[['joining_tasks','قائمة الانضمام','Joining checklist'],['leaving_tasks','قائمة المغادرة','Leaving checklist'],['change_tasks','قائمة التغيير','Change checklist']]as const;
function Templates(props:SettingsProps){
 const t=useT(),view=useListState('hr-settings-templates',{extras:['kind']}),kind=TEMPLATE_KINDS.some(([key])=>key===view.extras.kind)?view.extras.kind!:'joining_tasks';
 return <section className="hr-availability-section"><h2>{t('بنود القوائم','Checklist items')}</h2><HrChoice label={t('نوع القائمة','Checklist kind')} value={kind} onChange={next=>view.setExtra('kind',next)} options={TEMPLATE_KINDS.map(([value,arabic,english])=>({value,label:t(arabic,english)}))}/>{TEMPLATE_KINDS.map(([key])=><div key={key} hidden={kind!==key}><TemplateKind {...props} kind={key}/></div>)}<p>{t('تُضاف تلقائياً بنود حساب الدخول والمراجعة القانونية وحزمة آخر شهر حين تلزم.','The sign-in, Legal review and last-month pay pack items are added by themselves when needed.')}</p></section>;
}
function TemplateKind({data,kind,allowed,onSaved,onBusy,onUndoReady,undoLocked}:SettingsProps&{kind:string}){
 const t=useT(),ar=useStandardLanguage()==='ar',form=useStandardForm(),[rows,setRows]=useState<Row[]>(((data[kind]as Row[])??[]).map(row=>({...row}))),[editing,setEditing]=useState<string|null>(null),[nameAr,setNameAr]=useState(''),[nameEn,setNameEn]=useState(''),[required,setRequired]=useState(true),[evidence,setEvidence]=useState(false);
 const latest=useRef(rows);latest.current=rows;const removed=useRef<{row:Row;index:number}|null>(null),live=useRef<ReturnType<typeof useHrSettingsWrite>|null>(null);
 const clean=(items:Row[])=>items.map((row,index)=>({key:text(row.key)||`item_${index+1}`,title_ar:text(row.title_ar),title_en:text(row.title_en),required:Boolean(row.required),evidence:Boolean(row.evidence)}));
 const command=useHrSettingsWrite(allowed,value=>{
  onSaved(value);const item=removed.current;if(!item)return;removed.current=null;
  onUndoReady?.({id:crypto.randomUUID(),message:t('أُزيل البند.','Item removed.'),expire:()=>{},run:async()=>{
   const currentCommand=await settingsUndoCommand(live,t('أعد قراءة الإعدادات قبل التراجع.','Reread settings before undoing.'));
   const next=((currentCommand.snapshot()?.[kind]??latest.current)as Row[]).map(row=>({...row}));if(next.some(row=>row.key===item.row.key))return;next.splice(Math.min(item.index,next.length),0,item.row);
   if(!await currentCommand.save({[kind]:clean(next)}))throw new UserFacingError(t('لم يتأكد التراجع؛ أعد المحاولة.','Undo was not confirmed; try again.'));
  }});
 },onBusy);live.current=command;
 useEffect(()=>{if(!command.error&&!command.uncertain)setRows(((data[kind]as Row[])??[]).map(row=>({...row})));},[data,kind]);
 const disabled=command.busy||command.uncertain||!allowed();
 const edit=(row?:Row)=>{removed.current=null;setEditing(row?text(row.key):`item_${crypto.randomUUID().replace(/-/g,'').slice(0,24)}`);setNameAr(text(row?.title_ar));setNameEn(text(row?.title_en));setRequired(row?Boolean(row.required):true);setEvidence(row?Boolean(row.evidence):false);command.closeError();};
 const save=async()=>{
  if(!form.check()||editing==null)return false;
  const row={key:editing,title_ar:nameAr,title_en:nameEn,required,evidence};
  const next=rows.some(old=>old.key===editing)?rows.map(old=>old.key===editing?row:old):[...rows,row];if(next.length>40)return false;
  removed.current=null;setRows(next);const ok=await command.save({[kind]:clean(next)});if(ok)setEditing(null);return ok;
 };
 const remove=async(index:number)=>{if(disabled||undoLocked)return;removed.current={row:{...rows[index]},index};const next=rows.filter((_,i)=>i!==index);setRows(next);await command.save({[kind]:clean(next)});};
 return <div className="hr-availability-section"><SettingsSaveState command={command}/><ul className="hr-availability-cards">{rows.map((row,index)=><li key={text(row.key)||index} className="hr-availability-card"><h3>{text(ar?row.title_ar:row.title_en)}</h3><div className="hr-availability-actions"><StatusChip tone="quiet">{row.required?t('مطلوب','Required'):t('اختياري','Optional')}</StatusChip>{!!row.evidence&&<StatusChip tone="sand">{t('يتطلب إثباتاً','Evidence required')}</StatusChip>}<Button tone="secondary" disabled={disabled||undoLocked} onClick={()=>edit(row)}>{t('تعديل','Edit')}</Button><Button tone="quiet" disabled={disabled||undoLocked} onClick={()=>{void remove(index);}}>{t('حذف','Remove')}</Button></div></li>)}</ul>{!rows.length&&<EmptyState message={t('ستظهر هنا بنود القائمة.','Checklist items will appear here.')} action={{label:t('بند','Item'),onClick:()=>edit(),disabledReason:disabled||undoLocked?t('أعد القراءة أو أكمل الإجراء الحالي أولاً.','Refresh the read or finish the current action first.'):undefined}}/>}{!!rows.length&&<Button tone="secondary" disabled={disabled||undoLocked} disabledReason={rows.length>=40?t('يمكن حفظ 40 بنداً كحد أقصى.','Up to 40 items can be stored.'):undefined} onClick={()=>edit()}>{t('بند','Item')}</Button>}
 <Overlay open={editing!==null} title={t('البند','Item')} closeBlocked={command.busy} onClose={()=>{if(!command.busy)setEditing(null);}} primary={{label:t('حفظ البند','Save item'),busy:command.busy,disabledReason:disabled?t('أعد قراءة الإعدادات أولاً.','Reread settings first.'):undefined,onClick:async()=>{await save();}}} secondary={{label:t('إلغاء','Cancel'),onClick:()=>{if(!command.busy)setEditing(null);}}}><StandardForm form={form} className="hr-availability-form" onSubmit={()=>{void save();}}>{command.error&&<RevealedFailureBanner message={command.uncertain?t('لم يتأكد الحفظ. إعادة المحاولة تقرأ الإعداد دون تكرار التغيير.','Saving was not confirmed. Retry reads the setting without repeating the change.'):command.error} attempt={command.attempt} onClose={command.closeError} onRetry={()=>hrRetry(save)}/>}<TextField label={t('البند بالعربية','Item in Arabic')} value={nameAr} onChange={setNameAr} required maxLength={160} disabled={command.busy||command.uncertain}/><TextField label={t('البند بالإنجليزية','Item in English')} value={nameEn} onChange={setNameEn} required maxLength={160} disabled={command.busy||command.uncertain}/><Tick label={t('مطلوب','Required')} checked={required} onChange={setRequired} disabled={command.busy||command.uncertain}/><Tick label={t('يحتاج إثباتاً','Needs evidence')} checked={evidence} onChange={setEvidence} disabled={command.busy||command.uncertain}/></StandardForm></Overlay>
 </div>;
}

const POLICY_TEXT_KEYS=['name_ar','name_en','length_months','length_days','pay','counting','article','conditions_ar','conditions_en']as const;
function policyFields(row:Row):Record<string,string>{return Object.fromEntries(POLICY_TEXT_KEYS.map(key=>[key,text(row[key])]));}
function policyCompare(row:Row):string{
 const sort=(value:unknown):unknown=>Array.isArray(value)?value.map(sort):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>[key,sort(value)])):value;
 return JSON.stringify(sort({...Object.fromEntries(POLICY_TEXT_KEYS.map(key=>[key,key==='length_months'||key==='length_days'?Number(row[key]):text(row[key]).trim()])),active:!!row.active,rules:row.rules??{}}));
}
function Policies(){
 const t=useT(),ar=useStandardLanguage()==='ar',read=useHrPageRead(api=>api.leaveTypes(),'settings-policies',hrMay('hr.leave.policies')),[selected,setSelected]=useState<string|null>(null),[local,setLocal]=useState<{base:Row[]|null;rows:Row[]|null}>({base:null,rows:null});
 const rows=local.base===read.data?local.rows:read.data;
 const saved=(row:Row)=>setLocal({base:read.data,rows:(rows??[]).map(old=>old.key===row.key?row:old)});
 const close=()=>{const key=selected;setSelected(null);requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(key??'')}"]`)?.focus());};
 return <section className="hr-availability-section"><h2>{t('سياسة الإجازات','Leave policy')}</h2><p>{t('القيم الافتراضية من نظام العمل ولائحته التنفيذية (تعديلات 1446هـ). يُعدَّل كل سطر وتبقى مادته؛ يُحفظ ما كان عليه في السجل.','The defaults come from the Labour Law and its executive regulations (2024 amendments). Every row can be edited and keeps its article; what it was stays in the history.')}</p>
 <Button tone="quiet" busy={read.loading} onClick={()=>{void read.reload();}}>{t('تحديث السياسة','Refresh policy')}</Button>{read.error&&<FailureBanner message={read.error} attempt={read.attempt} onClose={read.closeError} onRetry={read.retry}/>} {read.loading&&!rows&&<LoadingShapes variant="list"/>}
 {rows&&<DataList rows={rows.map((row):Row&{id:string}=>({...row,id:String(row.key)}))} columns={[
 {key:'name',label:t('الإجازة','Leave'),kind:'text',primary:true,phone:'title',value:row=>text(ar?row.name_ar:row.name_en)},
 {key:'length',label:t('المدة','Length'),kind:'text',phone:'fact',value:row=>[Number(row.length_months)?latin(monthsText(Number(row.length_months),ar)):'',Number(row.length_days)?latin(daysText(Number(row.length_days),ar)):''].filter(Boolean).join(ar?' و ':' and ')||'—'},
 {key:'pay',label:t('الأجر','Pay'),kind:'text',phone:'fact',value:row=>word(PAY,String(row.pay),ar)},
 {key:'counting',label:t('طريقة العد','Counting'),kind:'text',phone:'fact',value:row=>word(COUNTING,String(row.counting),ar)},
 {key:'active',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:row.active?t('متاح للطلب','Can be asked for'):t('موقوف','Off'),tone:row.active?'sand':'quiet'})},
 ]} onOpen={row=>setSelected(String(row.key))} empty={{text:t('لا أنواع إجازة متاحة.','No leave types are available.')}}/>}
 {(rows??[]).map(row=><PolicyEditor key={String(row.key)} type={row} open={selected===row.key} ready={!read.error&&!read.loading&&hrMay('hr.leave.policies')} onClose={close} onSaved={saved}/>)}
 </section>;
}
function PolicyEditor({type,open,ready,onClose,onSaved}:{type:Row;open:boolean;ready:boolean;onClose:()=>void;onSaved:(row:Row)=>void}){
 const t=useT(),ar=useStandardLanguage()==='ar',api=useContext(HrApiContext),form=useStandardForm(),[f,setF]=useState(()=>policyFields(type)),[active,setActive]=useState(Boolean(type.active)),[rules,setRules]=useState(()=>JSON.stringify(type.rules??{},null,2)),[recovery,setRecovery]=useState<'conflict'|'unknown'|null>(null),[latestSaved,setLatestSaved]=useState<Row|null>(null),[message,setMessage]=useState('');
 const version=useRef(Number(type.version)),baseline=useRef(policyCompare(type)),attempted=useRef<Row|null>(null),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const command=useHrPageCommand(()=>ready&&hrMay('hr.leave.policies')&&!recovery);
 const parseRules=()=>{try{const value:unknown=JSON.parse(rules);return value&&typeof value==='object'&&!Array.isArray(value)?value as Row:null;}catch{return null;}};
 const fields=()=>({...f,active,rules:parseRules()??{}}),dirty=policyCompare(fields())!==baseline.current;
 const sync=(row:Row)=>{version.current=Number(row.version);baseline.current=policyCompare(row);setF(policyFields(row));setActive(Boolean(row.active));setRules(JSON.stringify(row.rules??{},null,2));setRecovery(null);setLatestSaved(null);onSaved(row);};
 const save=async()=>{
  if(!dirty||!form.check())return false;const parsed=parseRules();if(!parsed)return false;const payload={...f,active,rules:parsed},expected=version.current;attempted.current=payload;
  return command.run(async()=>{try{return await api.saveLeaveType(String(type.key),expected,payload);}catch(error){if(refusalCode(error)==='version_conflict')setRecovery('conflict');else if(!confirmedHrRefusal(error))setRecovery('unknown');throw error;}},sync);
 };
 const reread=async()=>{
  if(!hrMay('hr.leave.policies'))throw new UserFacingError(t('هذا الإجراء غير متاح الآن.','This action is not available now.'));
  const rows=await api.leaveTypes(),current=rows.find(row=>row.key===type.key);
  if(!mounted.current||!hrMay('hr.leave.policies'))return;
  if(!current)throw new UserFacingError(t('لم يعد هذا النوع متاحاً.','This leave type is no longer available.'));
  if(recovery==='unknown'&&attempted.current&&policyCompare(current)===policyCompare(attempted.current)){sync(current);setMessage(t('تأكد حفظ المحاولة السابقة؛ لم تتكرر.','The earlier save is confirmed; it was not repeated.'));command.closeError();return;}
  version.current=Number(current.version);baseline.current=policyCompare(current);setLatestSaved(current);onSaved(current);setRecovery(null);setMessage(t('قُرئت النسخة الحالية. ما كتبته باقٍ؛ قارنها بالقيم المحفوظة قبل الحفظ.','The current version was read. Your entries remain; compare them with the saved values before saving.'));command.closeError();
 };
 const set=(key:string,value:string)=>{setMessage('');setF(old=>({...old,[key]:value}));};
 const integer=(max:number)=>(value:string)=>/^\d+$/.test(value)&&Number(value)<=max?undefined:t('أدخل عدداً صحيحاً ضمن الحد الظاهر.','Enter a whole number within the shown limit.');
 return <TaskPage open={open} title={text(ar?type.name_ar:type.name_en)} onClose={onClose} closeBlocked={command.busy} primary={{label:t('حفظ السياسة','Save policy'),busy:command.busy,result:command.saved?'saved':undefined,disabledReason:recovery?t('أعد قراءة السياسة قبل الحفظ.','Reread the policy before saving.'):!ready?t('حدّث القراءة قبل تعديل السياسة.','Refresh the read before changing the policy.'):!dirty?t('لا تغييرات للحفظ.','There are no changes to save.'):undefined,onClick:async()=>{await save();}}} secondary={{label:t('العودة للسياسة','Back to policy'),onClick:onClose}}><StandardForm form={form} className="hr-availability-form" onSubmit={()=>{void save();}}>
 {command.error&&<RevealedFailureBanner message={recovery?t('لم يتأكد الحفظ أو تغيّرت النسخة. إعادة المحاولة تقرأ السياسة دون تكرار الحفظ.','Saving was not confirmed or the version changed. Retry reads the policy without repeating the save.'):command.error} attempt={command.attempt} onClose={command.closeError} onRetry={recovery?reread:()=>hrRetry(save)}/>}
 {message&&<p role="status">{message}</p>}
 <TextField label={t('الاسم بالعربية','Name in Arabic')} value={f.name_ar??''} onChange={v=>set('name_ar',v)} required maxLength={120} disabled={command.busy}/><TextField label={t('الاسم بالإنجليزية','Name in English')} value={f.name_en??''} onChange={v=>set('name_en',v)} required maxLength={120} disabled={command.busy}/>
 <TextField label={t('المادة','Article')} value={f.article??''} onChange={v=>set('article',v)} maxLength={80} hint={t('تبقى المادة المحفوظة إذا تركت الحقل فارغاً.','The saved article is retained if this field is left blank.')} disabled={command.busy}/>
 <TextField label={t('المدة: أشهر','Length: months')} value={f.length_months??'0'} onChange={v=>set('length_months',latin(v))} inputMode="numeric" required validate={integer(12)} hint={t('من 0 إلى 12 شهراً.','From 0 to 12 months.')} disabled={command.busy}/><TextField label={t('المدة: أيام','Length: days')} value={f.length_days??'0'} onChange={v=>set('length_days',latin(v))} inputMode="numeric" required validate={integer(366)} hint={t('من 0 إلى 366 يوماً.','From 0 to 366 days.')} disabled={command.busy}/>
 <HrChoiceField form={form} label={t('الأجر','Pay')} value={f.pay??''} onChange={v=>set('pay',v)} required disabled={command.busy} options={['full','tiered','none','conditional'].map(value=>({value,label:word(PAY,value,ar)}))}/><HrChoiceField form={form} label={t('طريقة العد','Counting')} value={f.counting??''} onChange={v=>set('counting',v)} required disabled={command.busy} options={['calendar','working'].map(value=>({value,label:word(COUNTING,value,ar)}))}/>
 <Tick label={t('متاح للطلب','Can be asked for')} checked={active} onChange={setActive} disabled={command.busy}/><TextField label={t('الشروط بالعربية','Conditions in Arabic')} value={f.conditions_ar??''} onChange={v=>set('conditions_ar',v)} textarea rows={3} maxLength={600} disabled={command.busy}/><TextField label={t('الشروط بالإنجليزية','Conditions in English')} value={f.conditions_en??''} onChange={v=>set('conditions_en',v)} textarea rows={3} maxLength={600} disabled={command.busy}/>
 <TextField label={t('القواعد (للمختص)','Rules (for a specialist)')} value={rules} onChange={value=>{setMessage('');setRules(value);}} textarea rows={5} dir="ltr" validate={()=>parseRules()?undefined:t('القواعد ليست كائن JSON صحيحاً.','The rules must be a valid JSON object.')} disabled={command.busy}/>
 {recovery&&!command.error&&<Button tone="quiet" onClick={reread}>{t('إعادة قراءة السياسة','Reread policy')}</Button>}
 {latestSaved&&<details><summary>{t('القيم المحفوظة في النسخة الحالية','Values saved in the current version')}</summary><Facts items={POLICY_TEXT_KEYS.map(key=>({label:({name_ar:t('الاسم بالعربية','Name in Arabic'),name_en:t('الاسم بالإنجليزية','Name in English'),length_months:t('أشهر','Months'),length_days:t('أيام','Days'),pay:t('الأجر','Pay'),counting:t('طريقة العد','Counting'),article:t('المادة','Article'),conditions_ar:t('الشروط بالعربية','Conditions in Arabic'),conditions_en:t('الشروط بالإنجليزية','Conditions in English')})[key],value:key==='pay'?word(PAY,String(latestSaved[key]),ar):key==='counting'?word(COUNTING,String(latestSaved[key]),ar):text(latestSaved[key])}))}/><p>{latestSaved.active?t('متاح للطلب','Can be asked for'):t('موقوف','Off')}</p><pre className="hr-policy-rules">{JSON.stringify(latestSaved.rules??{},null,2)}</pre></details>}
 </StandardForm></TaskPage>;
}
