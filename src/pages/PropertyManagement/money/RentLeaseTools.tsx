/**
 * The lease collection page's daily-money pieces (change 10 and 11, docs/pm-daily-money.md): who the lease is (every
 * name opens its record), the fixed button row (the same five buttons in the same place; what is not available stays
 * grey and says why, P1.5/W7), the copy-only reminder text, the contact log, the follow-up log, and the tenant's receipt.
 * Nothing here sends a message: the reminder is text to copy, and the receipt is printed by the person.
 */
import {useContext,useState} from 'react';
import {PmApiContext,requestKey,type Row} from '@/lib/propertyManagement/api';
import {useHas} from '@/lib/access/useAccess';
import {documentMoney} from '@/lib/propertyManagement/documentMoney';
import {companyLogoUrl,useCompanyProfile,useCompanyStore} from '@/lib/companyProfile/client';
import {companyDisplayName,companyLegalName,companyNameForText} from '@/lib/companyProfile/format';
import {Button} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {StatusChip} from '@/components/ui/standard/Chips';
import {Num} from '@/components/ui/standard/Num';
import {Overlay} from '@/components/ui/standard/Overlay';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {toDateValue} from '@/components/ui/standard/dates';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {money} from '@/components/ui/standard/format';
import {useAct,usePmLoad} from '../parts';
import {PmCard,pmDay,pmMoment,usePmText} from '../standardPm';
import {PmLink,tenantHref,useUnitBuildingLinks} from './links';
import {printReceipt,receiptReference} from './receiptDocument';
import './money.css';

const n=(value:unknown)=>Number(value??0)||0;
export const CONTACT_CHANNELS=['call','whatsapp','sms','email','visit','other'] as const;
export const CONTACT_WORDS:Record<string,[string,string]>={call:['اتصال','Call'],whatsapp:['واتساب','WhatsApp'],sms:['رسالة نصية','Text message'],email:['بريد إلكتروني','Email'],visit:['زيارة','Visit'],other:['تواصل آخر','Other contact']};

/** The lease's people and places, each a link to its record, and how late it is. */
/** The lease's people and places as links. `status` false leaves out the late chip where the page's header tag and boxes already say it (P13.S2). */
export function LeaseIdentity({row,account,status=true}:{row:Row;account:Row|null;status?:boolean}){
 const {t,isAr,language}=usePmText(),places=useUnitBuildingLinks(),building=(account?.building??null) as Row|null,overdue=n((row.balance as Row|null)?.overdue);
 return <p className="pm-standard__identity">
  <PmLink to={account?.tenant_id?tenantHref(String(account.tenant_id)):null}>{String(row.tenant??'—')}</PmLink>
  <PmLink to={places.unit(account?.unit_id)}>{String(row.unit??'—')}</PmLink>
  {building&&<PmLink to={places.building(building.id)}>{String((isAr?building.name:building.name_en||building.name)??'')}</PmLink>}
  <bdi>{String(row.number??'')}</bdi>
  {!status?null:overdue>0?<StatusChip tone="danger">{t('متأخر','Late')} <Num>{money(overdue,language)}</Num>{account?.late_since?<> · {t('منذ','since')} {pmDay(account.late_since,language)}</>:null}</StatusChip>:<StatusChip tone="success">{t('لا متأخرات','Nothing late')}</StatusChip>}
 </p>;
}

export interface LeaseActionsInput{row:Row;can:Row;blocked:string;onRecord:()=>void;onPromise:()=>void;onContact:()=>void;onReminder:()=>void;onCredit:()=>void;onSchedule:()=>void;onDispute:()=>void}
export interface LeaseAction{key:string;label:string;onClick:()=>void;disabledReason?:string}
/**
 * The lease's actions: «تسجيل دفعة» as the page's main button, and the other six in one actions menu (rule 11). The
 * set and the order never change by stage (rule 3); one that cannot be used now stays listed, grey, with why (P1.5, W7).
 */
export function useLeaseActions({row,can,blocked,onRecord,onPromise,onContact,onReminder,onCredit,onSchedule,onDispute}:LeaseActionsInput):{primary:LeaseAction;more:LeaseAction[]}{
 const {t}=usePmText(),contact=useHas('property','pm.rent.contact_log'),reminder=useHas('property','pm.rent.reminder_text'),balance=(row.balance??{}) as Row;
 const reason=(allowed:boolean,missing:string,extra?:string)=>blocked||(!allowed?missing:extra)||undefined;
 const record=t('تحتاج صلاحية تسجيل المقبوضات.','Needs the permission to record receipts.');
 return {
  primary:{key:'record',label:t('تسجيل دفعة','Record payment'),onClick:onRecord,disabledReason:reason(!!can.record,record)},
  more:[
   {key:'promise',label:t('وعد بالسداد','Promise to pay'),onClick:onPromise,disabledReason:reason(!!can.record,record)},
   {key:'contact',label:t('تسجيل تواصل','Log contact'),onClick:onContact,disabledReason:reason(contact,t('تحتاج صلاحية تسجيل التواصل.','Needs the permission to log contacts.'))},
   {key:'reminder',label:t('نص تذكير','Reminder text'),onClick:onReminder,disabledReason:reason(reminder,t('تحتاج صلاحية نص التذكير.','Needs the permission for reminder text.'),n(balance.overdue)>0?undefined:t('لا يوجد مبلغ متأخر للتذكير به.','There is nothing late to remind about.'))},
   {key:'credit',label:t('استخدام الرصيد الدائن','Use credit balance'),onClick:onCredit,disabledReason:reason(!!can.verify,t('تحتاج صلاحية التحقق من المقبوضات.','Needs the permission to verify receipts.'),n(balance.credit)>0?undefined:t('لا يوجد رصيد دائن لهذا المستأجر.','This tenant has no credit balance.'))},
   {key:'schedule',label:t('إنشاء أو تحديث جدول الإيجار','Make or update the rent schedule'),onClick:onSchedule,disabledReason:reason(!!can.record,record)},
   {key:'dispute',label:t('اعتراض','Dispute'),onClick:onDispute,disabledReason:reason(!!can.record,record)},
  ],
 };
}

/** The reminder's words, with the amount and since when, signed by the company (the tenant is its customer). */
export function reminderText({tenant,number,unit,overdue,since,company,lang}:{tenant:string;number:string;unit:string;overdue:number;since:string;company:string;lang:'ar'|'en'}){
 const amount=documentMoney(overdue,lang),when=since?(lang==='ar'?` منذ ${since}`:` since ${since}`):'';
 return lang==='ar'
  ?`السلام عليكم ${tenant}،\nنذكّركم بأن على عقد الإيجار ${number} للوحدة ${unit} مبلغاً متأخراً قدره ${amount}${when}.\nنرجو السداد أو التواصل معنا إن كان لديكم استفسار.\n${company}`
  :`Hello ${tenant},\nThis is a reminder that lease ${number} for unit ${unit} has ${amount} overdue${when}.\nPlease pay or contact us if you have any question.\n${company}`;
}

export function ReminderTextTask({row,account,onClose}:{row:Row;account:Row|null;onClose:()=>void}){
 const {t,isAr,language}=usePmText(),profile=useCompanyProfile(),[copied,setCopied]=useState<''|'yes'|'no'>('');
 const text=reminderText({tenant:String(row.tenant??''),number:String(row.number??''),unit:String(row.unit??''),overdue:n((row.balance as Row|null)?.overdue),since:account?.late_since?pmDay(account.late_since,language):'',company:companyNameForText(profile,isAr?'ar':'en'),lang:language});
 const copy=async()=>{try{await navigator.clipboard.writeText(text);setCopied('yes');}catch{setCopied('no');}};
 return <Overlay open title={t('نص تذكير','Reminder text')} onClose={onClose} primary={{label:t('نسخ النص','Copy the text'),onClick:copy}}>
  <div className="pm-standard__form"><p className="pm-standard__text currency-letters" dir={isAr?'rtl':'ltr'}>{text}</p>
  {copied==='yes'&&<p role="status">{t('نُسخ النص. لم يُرسل شيء.','The text is copied. Nothing was sent.')}</p>}
  {copied==='no'&&<RevealedFailureBanner placement="in-place" message={t('منع المتصفح النسخ. حدّد النص وانسخه يدوياً.','The browser blocked copying. Select the text and copy it yourself.')} attempt={1}/>}
  <p className="pm-standard__note">{t('هذا نص للنسخ فقط؛ لا يرسل النظام رسائل. أرسله من قناة الشركة المعتمدة.','This is text to copy only; the system sends no message. Send it from the company’s approved channel.')}</p></div>
 </Overlay>;
}

/** One contact with the tenant: the channel, what was said and, if agreed, the day to follow up (today to 90 days ahead;
 * it feeds the urgency order). The request id is kept, so a retry never logs it twice. */
/** `followUpOn` is the lease's current follow-up day from the accounts read; a future one is filled in, so logging a
 * contact without touching the date keeps the follow-up already agreed. */
export function ContactLogTask({lease,followUpOn,onClose,onSaved}:{lease:string;followUpOn?:string;onClose:()=>void;onSaved:()=>void}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),[request]=useState(()=>requestKey()),[channel,setChannel]=useState('call'),[note,setNote]=useState(''),[followUp,setFollowUp]=useState(()=>{const current=String(followUpOn??'').slice(0,10);return current&&current>=toDateValue(new Date())?current:'';}),[done,setDone]=useState(false),save=useAct();
 const today=toDateValue(new Date()),latest=toDateValue(new Date(Date.now()+90*86400000));
 const submit=async()=>{if(done||!form.check())return;await save.act(()=>api.rentContactLog({lease_id:lease,channel,note:note.trim(),request_id:request,...(followUp?{follow_up_on:followUp}:{})}),()=>setDone(true));};
 return <Overlay open title={t('تسجيل تواصل','Log contact')} closeBlocked={save.busy} onClose={()=>{if(done)onSaved();else onClose();}} primary={{label:t('حفظ التواصل','Save the contact'),busy:save.busy,result:done?'saved':undefined,onResultEnd:onSaved,onClick:submit}}>
  <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}>
   {save.error&&<RevealedFailureBanner message={save.error} attempt={save.attempt} onClose={save.clear} onRetry={submit}/>}
   <fieldset className="pm-standard__form" disabled={save.busy||done}>
    <ChoiceButtons label={t('كيف تواصلت','How you made contact')} value={channel} onChange={setChannel} options={CONTACT_CHANNELS.map(value=>({value,label:CONTACT_WORDS[value]![isAr?0:1]}))}/>
    <TextField label={t('ما الذي قيل','What was said')} value={note} onChange={setNote} required textarea maxLength={500}/>
    <DatePicker label={t('موعد المتابعة التالية','Next follow-up on')} value={followUp} onChange={setFollowUp} min={today} max={latest} optional clearable/>
   </fieldset>
   <p className="pm-standard__note">{t('يُسجَّل في سجل متابعة العقد باسمك. لا يُرسل شيء للمستأجر.','It is added to the lease’s follow-up log under your name. Nothing is sent to the tenant.')}</p>
  </StandardForm>
 </Overlay>;
}

const LOG_WORDS:Record<string,[string,string]>={promise_added:['وعد بالسداد','Promise to pay'],promise_kept:['وفى بالوعد','Promise kept'],promise_broken:['لم يفِ بالوعد','Promise not kept'],promise_cancelled:['أُلغي الوعد','Promise cancelled']};
/** Promises and contacts in one log, newest first, with when and who. A broken promise is marked. */
export function FollowUpLogCard({lease,reloadKey,size}:{lease:string;reloadKey:number;size?:'small'|'medium'|'wide'}){
 const {t,isAr,language}=usePmText(),allowed=useHas('property','pm.rent.follow_up_log'),read=usePmLoad(api=>allowed?api.rentFollowups(lease):Promise.resolve(null),[allowed,lease,reloadKey]);
 if(!allowed)return null;
 const entries=((read.data?.entries??[]) as Row[]);
 return <PmCard size={size} title={t('سجل المتابعة','Follow-up log')}>
  {read.error&&read.data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  <ScreenState status={!read.data?read.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>
   {entries.length?<ul className="pm-money__log">{entries.map(entry=>{const details=(entry.details??{}) as Row,action=String(entry.action),label=action==='contact_logged'?CONTACT_WORDS[String(details.channel)]??CONTACT_WORDS.other!:LOG_WORDS[action]??[action,action];return <li key={String(entry.id)} className="pm-money__log-entry">
    <div className="pm-money__log-head"><span>{pmMoment(entry.at,language)}</span>{action==='promise_broken'?<StatusChip tone="danger">{label[isAr?0:1]}</StatusChip>:<StatusChip tone={action==='promise_kept'?'success':'quiet'}>{label[isAr?0:1]}</StatusChip>}</div>
    {action==='promise_added'&&details.amount!==undefined&&<p className="pm-standard__note"><Num>{money(n(details.amount),language)}</Num>{details.promised_on?<> · {t('موعده','due')} {pmDay(details.promised_on,language)}</>:null}</p>}
    {action==='contact_logged'&&!!details.follow_up_on&&<p className="pm-standard__note">{t('المتابعة التالية','Next follow-up')} {pmDay(details.follow_up_on,language)}</p>}
    {!!entry.reason&&<p className="pm-standard__text">{String(entry.reason)}</p>}
    <p className="pm-standard__note">{t('بواسطة','By')} {String((entry.actor as Row|null)?.name??'—')}</p>
   </li>;})}</ul>:<p className="pm-standard__note">{t('لا وعود ولا تواصل مسجل بعد.','No promises or contacts are logged yet.')}</p>}
  </ScreenState>
 </PmCard>;
}

/** The tenant's receipt for a verified payment, printed with the company's identity. Only after verification. */
export function TenantReceiptCard({receipt}:{receipt:Row}){
 const {t,isAr}=usePmText(),allowed=useHas('property','pm.rent.tenant_receipt'),verified=receipt.status==='verified',profile=useCompanyProfile(),company=useCompanyStore(state=>state.status),read=usePmLoad(api=>allowed&&verified?api.rentReceiptDocument(String(receipt.id)):Promise.resolve(null),[allowed,verified,String(receipt.id)]),[failure,setFailure]=useState<{message:string;attempt:number}|null>(null);
 if(!allowed)return null;
 // Before verification there is no receipt and nothing to press: one quiet line, so the accountant's own actions lead (UI-R1-07).
 if(!verified)return <p className="pm-standard__note">{receipt.status==='pending'?t('يصدر سند قبض المستأجر بعد التحقق من الدفعة.','The tenant receipt is issued after the payment is verified.'):t('رُفضت هذه الدفعة أو أُلغيت، فلا سند لها.','This payment was rejected or reversed, so it has no receipt.')}</p>;
 const preparing=!read.data&&!read.error||company==='idle'||company==='loading';
 // A receipt always names its issuer (product rule 4): with no company name in the profile there is nothing to print yet.
 const noIssuer=company==='ready'&&!companyLegalName(profile,isAr?'ar':'en')&&!companyDisplayName(profile,isAr?'ar':'en');
 // The print window opens inside the click itself (a pop-up blocker allows nothing later), so the receipt and the company are read beforehand.
 const print=()=>{
  const fail=(message:string)=>setFailure(old=>({message,attempt:(old?.attempt??0)+1}));
  if(preparing){fail(t('ما زال السند يُجهَّز؛ أعد المحاولة بعد لحظة.','The receipt is still being prepared; try again in a moment.'));return;}
  if(company==='error'){void useCompanyStore.getState().load();fail(t('تعذرت قراءة بيانات الشركة، فلم يُجهَّز السند. أعد المحاولة.','The company details could not be read, so the receipt was not prepared. Try again.'));return;}
  if(!read.data){void read.retry();fail(read.error||t('تعذرت قراءة السند.','The receipt could not be read.'));return;}
  if(!printReceipt({doc:read.data,profile,logoUrl:companyLogoUrl(profile),lang:isAr?'ar':'en'}))fail(t('منع المتصفح فتح نافذة السند. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.','The browser blocked the receipt window. Allow pop-ups for this site, then try again.'));
  else setFailure(null);
 };
 return <PmCard title={t('سند قبض المستأجر','Tenant receipt')}>
  <p className="pm-standard__note">{t('المرجع','Reference')} <bdi>{receiptReference(receipt.id)}</bdi> · {t('تحقق منه','Verified by')} {String((receipt.decided_by as Row|null)?.name??'—')}</p>
  {failure&&<RevealedFailureBanner message={failure.message} attempt={failure.attempt} onClose={()=>setFailure(null)}/>}
  <div className="pm-standard__actions"><Button tone="secondary" busy={preparing} disabledReason={noIssuer?t('أضف اسم الشركة في ملفها أولاً؛ السند يحمل اسم الشركة.','Add the company name to its profile first; the receipt carries the company name.'):undefined} onClick={print}>{t('طباعة أو حفظ PDF','Print or save as PDF')}</Button></div>
  <p className="pm-standard__note">{t('يحمل السند هوية الشركة من ملفها، ويُبيّن ما سُدّد كما وُزّع عند التحقق. إرساله للمستأجر عبر واتساب غير متاح هنا.','The receipt carries the company’s identity from its profile and shows what was paid as split on verification. Sending it to the tenant on WhatsApp is not available here.')}</p>
 </PmCard>;
}
