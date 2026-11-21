/** Ordinary notice timing autosaves; financial/portal access changes keep their explicit consequences. */
import {useContext,useEffect,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {Button} from '@/components/ui/standard/Button';
import {PageTop} from '@/components/ui/standard/PageTop';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {TextField} from '@/components/ui/standard/Field';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {createPmQueue,usePmAuthorityKey,usePmMemoryDraft} from './designScope';
import {PmCard,usePmText} from './standardPm';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {useAct,usePmLoad} from './parts';
import {RiskSetting} from './RiskSetting';
import {TemplateEditor} from './TemplateEditor';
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

export default function SettingsPage(){const scope=usePmAuthorityKey();return <SettingsForAuthority key={scope}/>;}
function SettingsForAuthority(){
 const {t,isAr}=usePmText(),phone=useNarrowScreen(),read=usePmLoad(api=>api.settings(),[]),templates=usePmLoad(api=>api.templates(),[]),[editing,setEditing]=useState<Row|null>(null),[templateAck,setTemplateAck]=useState<{source:Row[]|null;value:Row}|null>(null),position=useRef<TaskPageReturn|null>(null),mounted=useRef(true),latest=useRef(read.data),queue=useRef<ReturnType<typeof createPmQueue>|null>(null);
 latest.current=read.data;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 if(!queue.current)queue.current=createPmQueue(()=>mounted.current&&!!latest.current?.can_change);
 useEffect(()=>{if(editing||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[editing]);
 const data=read.data,onSaved=(value:Row)=>read.setData({...value,can_change:typeof value.can_change==="boolean"?value.can_change:read.data?.can_change});
 if(editing)return <TemplateEditor template={editing} allowed={()=>!!latest.current?.can_change} onClose={()=>setEditing(null)} onSaved={value=>{setTemplateAck({source:templates.data,value});setEditing(null);void templates.reload();}}/>;
 const shown=templateAck&&templateAck.source===templates.data?[templateAck.value,...(templates.data??[]).filter(row=>row.kind!==templateAck.value.kind)]:templates.data??[];
 return <section className="pm-standard"><PageTop phone={phone} title={t('الإعدادات','Settings')}/><div className="pm-standard__actions"><Button tone="quiet" busy={read.loading||templates.loading} onClick={()=>{void read.reload();void templates.reload();}}>{t('تحديث','Refresh')}</Button></div>
 {data&&read.error&&<RevealedFailureBanner message={read.error+t(' آخر قراءة ظاهرة؛ أعد المحاولة.',' The last read is shown; try again.')} attempt={1} placement="in-place" onRetry={read.retry}/>}
 <ScreenState status={!data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.')}} failed={{message:read.error,onRetry:read.retry}}>
 {data&&<><PmCard title={t('التنبيهات','Notices')}><div className="pm-standard__grid">{(['lease_notice_days','agreement_notice_days'] as const).map(setting=><TimingSetting key={setting} setting={setting} s={data} serialize={queue.current!} onSaved={onSaved}/>)}</div></PmCard>
 <PmCard title={t('الإيجارات وأموال الملاك','Rent and owner money')}><RiskSetting kind="rent_enabled" data={data} onSaved={onSaved}/></PmCard>
 <PmCard title={t('البوابات','Portals')}><p className="pm-standard__note">{t('تبقى مغلقة حتى تُراجع صلاحيات الملفات.','Keep them closed until file access is reviewed.')}</p>{(['owner','tenant','contractor'] as const).map(kind=><RiskSetting key={kind} kind={kind} data={data} onSaved={onSaved}/>)}</PmCard></>}
 </ScreenState>
 <PmCard title={t('قوائم الفحص','Inspection checklists')}>{templates.error&&<RevealedFailureBanner placement="in-place" message={templates.error} attempt={1} onRetry={templates.retry}/>}<ScreenState status={!templates.data?templates.error?/permission|صلاحية/i.test(templates.error)?'no-access':'failed':'loading':shown.length?'ready':'empty'} loading={{variant:'list'}} noAccess={{message:t('عرض قوائم الفحص يتطلب صلاحية عرض الأملاك.','Viewing checklists requires property access.')}} failed={{message:templates.error,onRetry:templates.retry}} empty={{message:t('لا توجد قوائم فحص في هذه القراءة.','There are no checklists in this read.')}}>
 {shown.map(template=><section key={String(template.kind)} data-standard-row={String(template.kind)} className="pm-standard__form"><div className="pm-standard__head"><h3>{String((isAr?template.name_ar:template.name_en)??template.kind)} · {t('النسخة','Version')} <bdi>{String(template.version_no)}</bdi></h3>{!!data?.can_change&&<Button tone="secondary" onClick={()=>{position.current=captureTaskPageReturn();setEditing(template);}}>{t('تعديل في نسخة جديدة','Edit in a new version')}</Button>}</div><p className="pm-standard__note">{((template.items??[]) as Row[]).map(item=>String((isAr?item.label_ar:item.label_en)??'')).join(isAr?'، ':', ')}</p></section>)}
 </ScreenState></PmCard></section>;
}
