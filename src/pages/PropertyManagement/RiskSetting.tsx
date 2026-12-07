/** Financial/portal access changes use the original settings writer after explicit consequences. */
import {useContext,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {Button} from '@/components/ui/standard/Button';
import {Switch,StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {Overlay} from '@/components/ui/standard/Overlay';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmMemoryDraft} from './designScope';
import {usePmText} from './standardPm';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {useAct} from './parts';
type Risk='rent_enabled'|'owner'|'tenant'|'contractor';
interface Draft{target:boolean;source:boolean;note:string;receipt:Row|null}
/** `explainedByCard`: the card explains what the switch does once, behind its ⓘ, so the row carries no description of its own (P13.S2, P13.S7.1). */
export function RiskSetting({kind,data,onSaved,explainedByCard=false}:{kind:Risk;data:Row;onSaved:(value:Row)=>void;explainedByCard?:boolean}){
 const {t}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),[open,setOpen]=useState(false),[draft,setDraft,clear]=usePmMemoryDraft<Draft>('settings-risk:'+kind,()=>({target:false,source:false,note:'',receipt:null})),[conflict,setConflict]=useState<Row|null>(null),completed=useRef(false),once=useRef(false),inspect=useAct();
 const value=(row:Row)=>kind==='rent_enabled'?!!row.rent_enabled:!!((row.portals??{}) as Record<string,boolean>)[kind],now=value(data),allowed=()=>!!data.can_change&&conflict?.can_change!==false;
 const title=kind==='rent_enabled'?t('التحصيل ودفاتر الملاك','Rent and owner books'):kind==='owner'?t('بوابة الملاك','Owner portal'):kind==='tenant'?t('بوابة المستأجرين','Tenant portal'):t('بوابة المقاولين','Contractor portal');
 const action=kind==='rent_enabled'?(draft.target===draft.source&&draft.target?t('حفظ مذكرة اعتماد قواعد القيد','Save the posting-rules approval note'):draft.target?t('تشغيل التحصيل والدفاتر','Switch rent and books on'):t('إيقاف التحصيل والدفاتر','Switch rent and books off')):(draft.target?t('فتح ','Open '):t('إغلاق ','Close '))+title;
 const command=usePmReceipt<Row>('settings-risk:'+kind,allowed,result=>setDraft(old=>({...old,receipt:result}))),busy=command.busy||inspect.busy;
 const change=()=>{if(busy)return;completed.current=false;if(!command.uncertain&&!draft.receipt)setDraft({target:!now,source:now,note:String(data.rent_rules_note??''),receipt:null});setOpen(true);};
 const submit=async()=>{
  if(once.current||draft.receipt||!allowed()||!command.isCurrent()||kind==='rent_enabled'&&draft.target&&!command.uncertain&&!form.check())return false;
  once.current=true;
  try{
   if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
   let fresh:Row|null=null;
   if(!await inspect.act(()=>api.settings(),result=>{fresh=result as Row;}))return false;
   const current=fresh as Row|null;
   if(!current||!command.isCurrent())return false;
   if(!current.can_change){setConflict(current);return false;}
   if(value(current)!==draft.source){setConflict(current);return false;}
   setConflict(null);const intent={...draft},portals=(current.portals??{}) as Record<string,boolean>;
   const payload=kind==='rent_enabled'?{rent_enabled:intent.target,rent_rules_note:intent.note}:{portals:{...portals,[kind]:intent.target}};
   const confirm=(row:Row)=>{if(typeof row.rent_enabled!=='boolean'||!row.portals||value(row)!==intent.target||kind==='rent_enabled'&&intent.target&&String(row.rent_rules_note??'')!==intent.note)throw new Error('Unconfirmed property setting receipt');return row;};
   return await command.run(async()=>confirm(await api.saveSettings(payload)),async()=>{
    const result=await api.settings();
    if(value(result)!==intent.target||kind==='rent_enabled'&&intent.target&&String(result.rent_rules_note??'')!==intent.note)throw new UserFacingError(t('لم تتأكد النتيجة في هذه القراءة. لم نكرر التغيير.','This read has not confirmed the result. The change has not been repeated.'));
    return confirm(result);
   });
  }finally{once.current=false;}
 };
 const finish=()=>{if(!draft.receipt||completed.current||!command.isCurrent())return;completed.current=true;const result=draft.receipt;clear();setOpen(false);onSaved(result);};
 const close=()=>{if(!busy){if(draft.receipt)finish();else setOpen(false);}};
 const description=kind==='rent_enabled'?t('يتيح تسجيل الإيجارات وأموال الملاك بعد اعتماد المحاسب؛ لا يحرّك أموالاً.','Allows rent and owner-money records after accountant approval; it moves no money.'):t('يتيح للحسابات المرتبطة بهذا النوع رؤية بياناتها وملفاتها المسموحة.','Allows linked accounts of this type to see their permitted data and files.');
 return <section className="pm-standard__form"><Switch label={title} description={explainedByCard?'':description} checked={now} onChange={change} disabled={!allowed()||busy}/>
 {kind==='rent_enabled'&&data.rent_rules_note!=null&&<p className="pm-standard__note" dir="auto">{String(data.rent_rules_note)}</p>}
 {command.uncertain&&!open&&<Button tone="secondary" onClick={()=>setOpen(true)}>{t('التحقق من التغيير السابق','Check the previous change')}</Button>}
 {kind==='rent_enabled'&&now&&<Button tone="quiet" disabled={!allowed()||busy} onClick={()=>{if(!command.uncertain&&!draft.receipt)setDraft({target:true,source:true,note:String(data.rent_rules_note??''),receipt:null});completed.current=false;setOpen(true);}}>{t('تحديث مذكرة اعتماد قواعد القيد','Update the posting-rules approval note')}</Button>}
 <Overlay open={open} title={action} onClose={close} closeBlocked={busy} primary={{label:action,busy,result:draft.receipt?'saved':undefined,onResultEnd:finish,disabledReason:!allowed()?t('تحتاج صلاحية إعدادات الأملاك.','Property settings permission is required.'):undefined,onClick:async()=>{await submit();}}} secondary={{label:t('رجوع','Back'),initialFocus:true,disabledReason:busy?t('انتظر اكتمال الإجراء.','Wait for the action to finish.'):undefined,onClick:close}}>
 <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>
 {command.uncertain&&<div><p className="pm-standard__note">{t('قراءة الحالة الحالية لا تؤكد التغيير السابق.','Reading the current state does not confirm the earlier change.')}</p><Button tone="secondary" busy={inspect.busy} onClick={()=>{void inspect.act(()=>api.settings(),row=>setConflict(row as Row));}}>{t('مراجعة الإعداد الحالي','Review the current setting')}</Button></div>}
 {inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(submit)}/>}
 {conflict&&<div><p>{conflict.can_change?t('تغيّر الإعداد؛ راجع القيمة الحالية قبل المتابعة.','The setting changed; review its current value before continuing.'):t('لم تعد صلاحية الإعدادات متاحة.','Settings permission is no longer available.')}</p><p>{t('الحالة الحالية','Current state')}: {value(conflict)?t('مفتوح','On'):t('مغلق','Off')}</p>{!!conflict.can_change&&<Button tone="secondary" onClick={()=>{command.reviewed();setDraft(old=>({...old,source:value(conflict)}));setConflict(null);}}>{t('استخدام الحالة الحالية مع إبقاء إدخالي','Use the current state and keep my entries')}</Button>}</div>}
 {draft.receipt?<p>{t('تأكد الإعداد المطلوب.','The requested setting is confirmed.')}</p>:<><p>{kind==='rent_enabled'?(draft.target?t('يصبح تسجيل التحصيل ودفاتر الملاك متاحاً لمن تسمح لهم صلاحياتهم. اكتب من اعتمد قواعد القيد ومتى قبل التشغيل.','Rent and owner-book records become available to people with permission. Write who approved the posting rules and when before switching on.'):t('يتوقف تسجيل التحصيل ودفاتر الملاك؛ تبقى القيود السابقة محفوظة.','Rent and owner-book recording stops; earlier entries remain.')):draft.target?t('قد تظهر البيانات والملفات المسموحة للحسابات المرتبطة فور فتح البوابة؛ راجع صلاحيات الملفات أولاً.','Permitted data and files may become visible to linked accounts as soon as the portal opens; review file access first.'):t('يتوقف الوصول عبر هذه البوابة؛ تبقى السجلات والملفات محفوظة.','Access through this portal stops; records and files remain.')}</p>
 {kind==='rent_enabled'&&<TextField label={t('من اعتمد قواعد القيد ومتى','Who approved the posting rules, and when')} textarea value={draft.note} onChange={note=>setDraft(old=>({...old,note}))} disabled={busy||command.uncertain} required={draft.target} validate={raw=>draft.target&&raw.trim().length<20?t('اكتب اسم المعتمد وتاريخ الاعتماد في 20 حرفاً على الأقل.','Write the approver and approval date in at least 20 characters.'):undefined}/>}</>}
 </StandardForm></Overlay></section>;
}
