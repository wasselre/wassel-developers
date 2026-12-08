/** Timing changes save on valid user blur; the workspace switch retains its explicit routing consequence. */
import {useContext,useEffect,useRef,useState} from 'react';
import {LegalApiContext,type LegalSettings} from '@/lib/legal/api';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip} from '@/components/ui/standard/Chips';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {Overlay} from '@/components/ui/standard/Overlay';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {PageTop} from '@/components/ui/standard/PageTop';
import {ScreenState} from '@/components/ui/standard/States';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {createLegalQueue,legalMay,useLegalAuthorityKey,useLegalMemoryDraft} from './designScope';
import {LegalCard,useLegalText,momentText} from './legalStandard';
import {LegalReceiptFailure,legalRetry,useLegalReceipt} from './receiptDesign';
import {personName} from '@/lib/legal/labels';
import {useAct,useLegalLoad,PrivacyLine} from './parts';

type Setting=keyof LegalSettings['settings'];
function TimingSetting({setting,s,serialize,onSaved}:{setting:Setting;s:LegalSettings;serialize:<T>(work:()=>Promise<T>)=>Promise<T>;onSaved:(value:LegalSettings)=>void}){
 const api=useContext(LegalApiContext),{t}=useLegalText(),initial=String(s.settings[setting]),[value,setValue,clearValue]=useLegalMemoryDraft(`setting:${setting}`,()=>initial),[canonical,setCanonical]=useState(initial),edited=useRef(false),[observed,setObserved]=useState<LegalSettings|null>(null);
 const allowed=()=>legalMay('legal.settings'),maximum=setting==='obligation_notice_days'?90:60,valid=(raw:string)=>/^\d{1,3}$/.test(raw)&&Number(raw)<=maximum;
 const command=useLegalReceipt<LegalSettings>(`setting:${setting}`,allowed,result=>{setCanonical(String(result.settings[setting]));clearValue(String(result.settings[setting]));setObserved(null);edited.current=false;onSaved(result);});
 const inspect=useAct(),inspectCurrent=()=>inspect.act(()=>api.settings(),value=>setObserved(value as LegalSettings));
 const source=useRef(initial);if(source.current!==initial){source.current=initial;setCanonical(initial);if(value===canonical&&!edited.current&&!command.uncertain)clearValue(initial);}
 const save=async(next=value,automatic=false)=>{
  if(command.busy||!allowed()||!valid(next)||automatic&&(!edited.current||!!command.error))return false;
  if(!command.uncertain&&!command.error&&Number(next)===Number(canonical))return true;
  return command.run(()=>serialize(()=>api.saveSettings({[setting]:Number(next)},null,null)),async()=>{const result=await api.settings();if(result.settings[setting]!==Number(next))throw new UserFacingError(t('القيمة المسجلة مختلفة. راجعها قبل تغيير جديد؛ إدخالك ما زال هنا.','The saved value is different. Review it before a new change; your entry is still here.'));return result;});
 };
 const label=setting==='obligation_notice_days'?t('تظهر الالتزامات في «اليوم» قبل موعدها بـ (يوم)','Duties show on Today this many days before they are due'):t('مدة الرد المعتادة على الطلبات بالأيام','Usual answer time for requests, in days');
 return <section className="legal-form" aria-label={label}><LegalReceiptFailure command={command} retry={()=>legalRetry(()=>save())}/>
  <TextField label={label} value={value} onChange={next=>{if(!command.busy&&!command.uncertain){edited.current=true;setValue(next);}}} onBlur={()=>{void save(value,true);}} inputMode="numeric" dir="ltr" disabled={command.busy||command.uncertain||!allowed()} validate={raw=>valid(raw)?undefined:t(`أدخل عدداً صحيحاً من 0 إلى ${maximum}.`,`Enter a whole number from 0 to ${maximum}.`)}
   hint={setting==='obligation_notice_days'?t('عدد أيام التذكير قبل موعد الالتزام.','The number of days before a duty is due when it appears.'):t('يحدد موعد الطلب الجديد إن لم يحدده صاحبه؛ 0 لا يحدد موعداً.','Sets a new request’s due date when its owner leaves it empty; 0 sets no date.')}/>
  <Button tone="quiet" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={!allowed()?t('تحتاج صلاحية إعدادات الشؤون القانونية.','Legal settings permission is required.'):command.uncertain?t('تحقق من النتيجة السابقة أولاً.','Check the previous result first.'):!valid(value)?t('صحح عدد الأيام أولاً.','Correct the number of days first.'):undefined} onClick={async()=>{await save();}}>{Number(value)===Number(canonical)?t('يُحفظ تلقائياً','Saves automatically'):t('حفظ التغيير','Save change')}</Button>
  {command.uncertain&&<Button tone="secondary" busy={command.busy} onClick={async()=>{await inspectCurrent();}}>{t('مراجعة القيمة المسجلة','Review the saved value')}</Button>}
  {inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>legalRetry(inspectCurrent)}/>}
  {observed&&<div><p>{t('القيمة المسجلة الآن','Currently saved')}: <bdi>{observed.settings[setting]}</bdi></p><Button tone="secondary" disabled={command.busy} onClick={()=>{command.reviewed();setCanonical(String(observed.settings[setting]));clearValue(String(observed.settings[setting]));onSaved(observed);edited.current=false;setObserved(null);}}>{t('استخدام القيمة المسجلة','Use the saved value')}</Button></div>}
 </section>;
}
function WorkspaceSwitch({s,onSaved}:{s:LegalSettings;onSaved:(value:LegalSettings)=>void}){
 const api=useContext(LegalApiContext),{t,language,isAr}=useLegalText(),form=useStandardForm(),[off,setOff]=useState(false),[reason,setReason]=useLegalMemoryDraft('switch-off-reason',()=>''),target=useRef(!s.enabled);
 const command=useLegalReceipt<LegalSettings>('switch',()=>legalMay('legal.settings'),result=>{setReason('');setOff(false);onSaved(result);});
 const request=async(enabled:boolean)=>{if(command.busy||command.uncertain||!legalMay('legal.settings')||!enabled&&!form.check())return false;target.current=enabled;return command.run(()=>api.saveSettings({},enabled,enabled?null:reason.trim()),async()=>{const result=await api.settings();if(result.enabled!==enabled)throw new UserFacingError(t('لم تتأكد حالة الشؤون القانونية المطلوبة. إعادة المحاولة تقرأ فقط.','The requested Legal state is not confirmed. Retry only reads.'));return result;});};
 const failure=<LegalReceiptFailure command={command} retry={()=>legalRetry(()=>request(target.current))}/>;
 return <LegalCard title={t('تشغيل مساحة العمل','The workspace switch')}><StatusChip tone={s.enabled?'success':'quiet'}>{s.enabled?t('الشؤون القانونية تعمل.','Legal is on.'):t('الشؤون القانونية متوقفة.','Legal is switched off.')}</StatusChip>
  {s.switch&&<p className="legal-meta">{personName(s.switch.changed_by,isAr)} · {momentText(s.switch.changed_at,language)}{s.switch.reason?` — ${s.switch.reason}`:''}</p>}
  <p>{t('عند الإيقاف لا يتغير شيء في الشؤون القانونية، ويُسجّل زميل لدى الجهة المرسِلة ما تم خارج التطبيق مع تاريخه.','Switched off, nothing changes in Legal, and a colleague on the sending side records what happened outside the app, with its date.')}</p>
  <Button tone="secondary" busy={command.busy} disabledReason={!legalMay('legal.settings')?t('تحتاج صلاحية الإعدادات.','Settings permission is required.'):command.uncertain&&!s.enabled?t('تحقق من النتيجة السابقة أولاً.','Check the previous result first.'):undefined} onClick={async()=>{if(s.enabled)setOff(true);else await request(true);}}>{s.enabled?t('إيقاف الشؤون القانونية','Switch Legal off'):t('تشغيل الشؤون القانونية','Switch Legal on')}</Button>{!off&&failure}
  <Overlay open={off} title={t('إيقاف الشؤون القانونية','Switch Legal off')} closeBlocked={command.busy} onClose={()=>{if(!command.busy)setOff(false);}} primary={{label:t('إيقاف الشؤون القانونية','Switch Legal off'),tone:'danger',busy:command.busy,disabledReason:command.uncertain?t('تحقق من النتيجة السابقة أولاً.','Check the previous result first.'):undefined,onClick:async()=>{await request(false);}}} secondary={{label:t('رجوع','Back'),initialFocus:true,disabledReason:command.busy?t('انتظر اكتمال الإجراء.','Wait for the action to finish.'):undefined,onClick:()=>{if(!command.busy)setOff(false);}}}>
   <StandardForm form={form} className="legal-sheet" onSubmit={()=>{void request(false);}}>{failure}<p>{t('تتوقف التغييرات داخل الشؤون القانونية. يُسجّل زميل لدى الجهة المرسِلة ما تم خارج التطبيق مع تاريخه؛ تبقى الوقائع السابقة محفوظة.','Changes in Legal stop. A colleague on the sending side records what happened outside the app, with its date; earlier records are kept.')}</p><TextField label={t('سبب الإيقاف','Why it is switched off')} value={reason} onChange={setReason} required maxLength={500} disabled={command.busy||command.uncertain} validate={value=>value.trim().length>=3?undefined:t('اكتب 3 أحرف على الأقل.','Write at least 3 characters.')}/></StandardForm>
  </Overlay>
 </LegalCard>;
}
export default function SettingsPage(){const scope=useLegalAuthorityKey();return <SettingsForAuthority key={scope}/>;}
function SettingsForAuthority(){
 const {t}=useLegalText(),narrow=useNarrowScreen(),read=useLegalLoad(api=>api.settings(),[]),mounted=useRef(true),queue=useRef<ReturnType<typeof createLegalQueue>|null>(null),[failed,setFailed]=useState(0),[dismissed,setDismissed]=useState(''),[ack,setAck]=useState<{source:LegalSettings|null;value:LegalSettings}|null>(null);
 const data=read.data&&ack?.source===read.data?ack.value:read.data;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 if(!queue.current)queue.current=createLegalQueue(()=>mounted.current&&legalMay('legal.settings'));const serialize=queue.current;
 const save=(value:LegalSettings)=>setAck({source:read.data,value});
 return <section className="legal-screen"><PageTop title={t('الإعدادات','Settings')} phone={narrow}/><PrivacyLine/><Button tone="quiet" busy={read.loading} onClick={async()=>{try{setDismissed('');await read.retry();}catch{setFailed(value=>value+1);}}}>{t('تحديث','Refresh')}</Button>
  {data&&read.error&&dismissed!==read.error&&<RevealedFailureBanner message={read.error} attempt={failed} onClose={()=>setDismissed(read.error)} onRetry={read.retry}/>}
  <ScreenState status={!data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body',label:t('جارٍ تحميل الإعدادات','Loading settings')}} noAccess={{message:t('تحتاج صلاحية إعدادات الشؤون القانونية.','Legal settings permission is required.')}} failed={{message:read.error,attempt:failed,onRetry:read.retry}}>
   {data&&<><LegalCard title={t('التذكير والمواعيد','Reminders and timing')}><div className="legal-settings-grid">{(['obligation_notice_days','request_due_days'] as const).map(setting=><TimingSetting key={setting} setting={setting} s={data} serialize={serialize} onSaved={save}/>)}</div></LegalCard><WorkspaceSwitch s={data} onSaved={save}/></>}
  </ScreenState>
 </section>;
}
