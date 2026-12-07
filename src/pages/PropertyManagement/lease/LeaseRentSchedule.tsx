/**
 * Change 5: the lease's rent schedule on the lease page. Every period is in view; "Record payment" opens the Rent
 * section's own RentReceiptTask unchanged, so a payment is recorded and then verified by the accountant exactly as
 * before. The figures are the server's (app_pm_lease_schedule → app_pm_rent); this file computes no balance.
 */
import {useReturnHref} from './returnTo';
import {useContext,useState} from 'react';
import {RecordLink} from './RecordLink';
import type {Row} from '@/lib/propertyManagement/api';
import {number} from '@/components/ui/standard/format';
import {Num} from '@/components/ui/standard/Num';
import type {KeyFigureItem} from '@/components/ui/standard/KeyFigure';
import {DUE_KIND,METHODS,RECEIPT_STATUS,word} from '@/lib/propertyManagement/labels';
import {Button} from '@/components/ui/standard/Button';
import {DataList} from '@/components/ui/standard/DataList';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {captureTaskPageReturn} from '@/components/ui/standard/TaskPage';
import {lateWords} from '@/components/ui/standard/dates';
import {usePmLoad} from '../parts';
import {PmCard,usePmText} from '../standardPm';
import {RentReceiptTask,type RentReceiptResult} from '../RentReceiptTask';
import {LeasePagesApiContext} from './leasePagesApi';
import {rentLeaseHref} from './links';

const REGISTERED=['approved','active','ended','terminated'];
/** A short period for its column, so it fits on one line: the year is written once when both days share it. */
const shortPeriod=(from:unknown,to:unknown,language:'ar'|'en')=>{
 const day=(value:unknown,year:boolean)=>{const text=String(value??'').slice(0,10),date=new Date(text+'T00:00:00Z');return Number.isNaN(date.getTime())?(text||'—'):new Intl.DateTimeFormat(language==='ar'?'ar-SA-u-ca-gregory-nu-latn':'en-GB',{day:'numeric',month:'short',...(year?{year:'numeric'}:{}),timeZone:'UTC'}).format(date);};
 if(!from)return '—';
 const sameYear=String(from).slice(0,4)===String(to??'').slice(0,4);
 return `${day(from,!sameYear)} – ${day(to,true)}`;
};
const daysBetween=(from:string,to:string)=>Math.round((Date.parse(to)-Date.parse(from))/86400000);

/** A due's state in words, with the days late when it is overdue (the list's late edge reads the same fact). */
export function dueState(due:Row,today:string):{label:[string,string];tone:'success'|'danger'|'sand'|'quiet';late?:number}{
 if(due.cancelled)return {label:['ملغى','Cancelled'],tone:'quiet'};
 const left=Number(due.left),amount=Number(due.amount);
 if(left<=0)return {label:['مسدد','Paid'],tone:'success'};
 const late=today&&String(due.due_on)<today?daysBetween(String(due.due_on),today):0;
 if(late>0)return {label:left<amount?['مسدد جزئياً','Part paid']:['غير مسدد','Unpaid'],tone:'danger',late};
 if(left<amount)return {label:['مسدد جزئياً','Part paid'],tone:'sand'};
 return {label:['قادم','Upcoming'],tone:'quiet'};
}

/**
 * The schedule's read and the payment task's state, shared by the lease page: its key-figure boxes (P13.S3) and its
 * header's «تسجيل دفعة» read the same figures and open the same RentReceiptTask as the schedule card. `enabled` is the
 * schedule permission (pm.leases.schedule_view with pm.rent.view); without it nothing is read, as before.
 */
export function useLeaseSchedule(row:Row,enabled:boolean){
 const {t}=usePmText(),
  pages=useContext(LeasePagesApiContext),
  lease=String(row.id),
  registered=REGISTERED.includes(String(row.status)),
  read=usePmLoad(()=>enabled&&registered?pages.schedule(lease):Promise.resolve(null),[lease,registered,enabled]),
  [recording,setRecording]=useState(false),
  [notice,setNotice]=useState('');
 const data=read.data,
  today=String(data?.today??''),
  inRegister=((data?.leases??[]) as Row[]).find(l=>l.id===lease),
  balance=(inRegister?.balance??{}) as Row,
  dues=((data?.dues??[]) as Row[]).map(due=>({...due,id:String(due.id)})),
  receipts=((data?.receipts??[]) as Row[]).map(r=>({...r,id:String(r.id)})),
  can=(data?.can??{}) as Record<string,boolean>,
  off=/rent_off/.test(read.error)||/المحاسب|accountant/.test(read.error),
  oldestLate=Math.max(0,...dues.map(due=>dueState(due,today).late??0));
 const recordWaits=!data?t('ينتظر قراءة الجدول.','Waits for the schedule to load.'):!can.record?t('يحتاج صلاحية تسجيل المقبوضات.','Needs the permission to record payments.'):!inRegister?t('العقد ليس في سجل الإيجارات بعد.','The lease is not in the rent register yet.'):undefined;
 const record=()=>{if(recordWaits)return;captureTaskPageReturn();setNotice('');setRecording(true);};
 const saved=(result:RentReceiptResult)=>{setRecording(false);setNotice(result.kind==='duplicate'?t('المقبوض موجود مسبقاً؛ لم يُضف مقبوض جديد.','This receipt is already on file; no new receipt was added.'):t('سُجل المقبوض، وينتظر تحقق المحاسب.','The payment is recorded and waits for the accountant to verify it.'));void read.reload();};
 return {lease,registered,enabled,read,data,today,balance,dues,receipts,can,off,oldestLate,recordWaits,record,recording,setRecording,notice,saved};
}
export type LeaseSchedule=ReturnType<typeof useLeaseSchedule>;

/**
 * The lease page's four key-figure boxes (P13.S3): the schedule's own figures, moved out of the schedule card. Only the
 * figures it already read (P13.S3.5): while it loads or failed they show «—», never a false zero; the amount waiting for
 * the accountant is the paid box's hint, the oldest late due's days the late box's hint.
 */
export function leaseKeyFigures(schedule:LeaseSchedule,row:Row,t:(ar:string,en:string)=>string,language:'ar'|'en'):KeyFigureItem[]{
 const {data,balance,oldestLate}=schedule,current=(row.current??{}) as Row,amount=(value:unknown)=>data?number(Number(value??0)):undefined;
 const overdue=Number(balance.overdue??0),pending=Number(balance.pending_receipts??0);
 return [
  {key:'rent',label:t('الإيجار السنوي (ريال)','Yearly rent (SAR)'),value:current.annual_rent!=null?number(Number(current.annual_rent)):undefined},
  {key:'paid',label:t('المدفوع (ريال)','Paid (SAR)'),value:amount(data?.paid),hint:data&&pending>0?<>{t('بانتظار المحاسب: ','To verify: ')}<Num>{number(pending)}</Num></>:undefined},
  {key:'due',label:t('مستحق حتى اليوم (ريال)','Due to date (SAR)'),value:amount(balance.due_now)},
  {key:'late',label:t('متأخر (ريال)','Overdue (SAR)'),value:amount(balance.overdue),tone:overdue>0?'danger':'default',hint:data&&oldestLate>0&&overdue>0?lateWords(oldestLate*86400000,language):undefined},
 ];
}

/**
 * The schedule card. `headerMain`: the page's header already holds «تسجيل دفعة» as its main button (a running lease),
 * so the card does not repeat it (P13.S2.2); otherwise the card's head keeps it as a secondary button, greyed with its
 * reason, as before.
 */
export function LeaseRentSchedule({schedule,headerMain=false}:{schedule:LeaseSchedule;headerMain?:boolean}){
 const back=useReturnHref(),{t,isAr,language}=usePmText(),
  {lease,registered,read,data,today,dues,receipts,off,recordWaits,record,recording,setRecording,notice,saved}=schedule,
  [receiptLimit,setReceiptLimit]=useState(20);
 if(!registered)return <PmCard title={t('جدول الدفعات','Rent schedule')}><p className="pm-standard__note">{t('يظهر الجدول بعد اعتماد العقد.','The schedule appears once the lease is approved.')}</p></PmCard>;
 // The wrapper keeps a wide table inside the card, scrolling in its own box (P10.3, F7).
 return <div className="pm-lease__schedule"><PmCard title={t('جدول الدفعات','Rent schedule')} actions={data&&!headerMain?<Button tone="secondary" disabledReason={recordWaits} onClick={record}>{t('تسجيل دفعة','Record payment')}</Button>:undefined}>
  {notice&&<p role="status" className="pm-standard__note">{notice}</p>}
  {read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  {off&&!data?<p className="pm-standard__note">{t('الإيجارات غير مفعلة لهذه المساحة، فلا يظهر جدول.','Rent is not switched on for this workspace, so there is no schedule.')}</p>:
  <ScreenState status={data?'ready':read.error?'failed':'loading'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>
   <DataList<Row&{id:string}> rows={dues} limit={Math.max(dues.length,1)} quietRow={due=>!!due.cancelled||Number(due.left)<=0}
    empty={{text:t('لا يوجد جدول بعد. يُنشأ عند اعتماد العقد إذا كان الإيجار مفعّلاً؛ لعقد اعتُمد قبل ذلك أنشئه من قسم الإيجار.','No schedule yet. It is made when the lease is approved, if rent is switched on; for a lease approved before that, make it from Rent.')}}
    rowActionsLabel={t('إجراءات الدفعة','Payment actions')}
    rowActions={due=>!due.cancelled&&Number(due.left)>0?[{key:'record',label:t('تسجيل دفعة','Record payment'),opensDialog:true,disabledReason:recordWaits,onClick:record}]:[]}
    columns={[
     {key:'due_on',label:t('الاستحقاق','Due'),kind:'date',primary:true,phone:'title'},
     // Kind and period share a cell, and Paid is Amount less Left, so the row's payment button fits at 1366 (RV-QC-02).
     {key:'period_from',label:t('النوع والفترة','Kind and period'),kind:'text',phone:'fact',value:due=>due.period_from,render:due=>word(DUE_KIND,String(due.kind),isAr)+(due.period_from?' · '+shortPeriod(due.period_from,due.period_to,language):'')},
     {key:'amount',label:t('المبلغ','Amount'),kind:'money',phone:'number'},
     {key:'left',label:t('المتبقي','Left'),kind:'money',phone:'fact'},
     {key:'state',label:t('الحالة','Status'),kind:'status',phone:'chip',value:due=>{const s=dueState(due,today);return {label:t(...s.label),tone:s.tone,late:s.late?s.late*86400000:undefined};}},
    ]}/>
   <h3 className="pm-lease__subhead">{t('الدفعات المسجلة','Recorded payments')}</h3>
   <DataList<Row&{id:string}> rows={receipts} limit={receiptLimit} onLimitChange={setReceiptLimit} getHref={r=>back(rentLeaseHref(lease,r.id))}
    empty={{text:t('لم تُسجل دفعات بعد.','No payments recorded yet.')}}
    columns={[
     {key:'received_on',label:t('الاستلام','Received'),kind:'date',primary:true,phone:'title'},
     {key:'amount',label:t('المبلغ','Amount'),kind:'money',phone:'number'},
     {key:'method',label:t('الطريقة','Method'),kind:'text',phone:'fact',render:r=>word(METHODS,String(r.method),isAr)},
     {key:'status',label:t('التحقق','Verification'),kind:'status',phone:'chip',value:r=>({label:word(RECEIPT_STATUS,String(r.status),isAr),tone:r.status==='verified'?'success':r.status==='pending'?'sand':'quiet'})},
    ]}/>
   <p><RecordLink to={rentLeaseHref(lease)}>{t('فتح العقد في الإيجارات','Open the lease in Rent')}</RecordLink></p>
  </ScreenState>}
  {recording&&data&&<RentReceiptTask lease={lease} draftId="lease-page" data={data} current={value=>read.setData({...data,...value})} retire={()=>{setRecording(false);void read.reload();}} onClose={()=>setRecording(false)} onSaved={saved}/>}
 </PmCard></div>;
}
