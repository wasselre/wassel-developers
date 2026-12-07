/**
 * Closing a month as one task page (owner rule 13, decision of 6 Dec: sections and a progress bar): 1 book the rent
 * that fell due, 2 the reconciliation, 3 close. Every section and its button always show; a button that cannot run is
 * greyed with its reason (rule 3). period_close refuses the same on its own; booking and closing stay the original
 * finance actions, which post each due once and never repeat a posting.
 */
import {useContext,useEffect,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {storedText} from '@/lib/propertyManagement/labels';
import {TaskPage,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {Overlay} from '@/components/ui/standard/Overlay';
import {Button} from '@/components/ui/standard/Button';
import {TextField} from '@/components/ui/standard/Field';
import {MonthPicker} from '@/components/ui/standard/MonthPicker';
import {DataList} from '@/components/ui/standard/DataList';
import {KeyFigures} from '@/components/ui/standard/KeyFigure';
import {HelpButton} from '@/components/ui/standard/HelpButton';
import {number} from '@/components/ui/standard/format';
import {StageStrip,type StageStripStep} from '@/components/ui/standard/StageBar';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {riyadhToday,usePmLoad} from '../parts';
import {PmCard,pmDay,pmMoment,usePmText} from '../standardPm';
import {PmReceiptFailure,pmRetry,usePmReceipt} from '../receiptDesign';
import {pmFinanceReadLost} from '../pmFinanceDesign';
import {CHECK_NAMES} from '../PmReconcileTask';
import {Crumbs} from '../repairs/Crumbs';
import {pmLinks} from '../repairs/links';
import {ownerMoneyApi} from './ownerMoneyApi';
import {bookBlocked,bookUntil,closeBlocked,monthCloseStage,reopenBlocked} from './ownerMoneyStages';
import {ReconcileIssues} from './ReconcileIssues';
import './ownerMoney.css';

type Outcome={ok:true}|{ok:false;absent:true};
type Done=''|'book'|'close'|'reopen';
/** The month before today's (Riyadh): the one usually being closed. */
export function lastMonth(today:string){const [y,m]=today.split('-').map(Number);const year=m===1?y!-1:y!,month=m===1?12:m!-1;return `${year}-${String(month).padStart(2,'0')}`;}

export function MonthCloseTask({period:initial,onClose,onChanged,retire,resume}:{period?:string;onClose:()=>void;/** A month was booked, closed or reopened: the list behind is stale. */onChanged?:()=>void;retire?:()=>void;resume?:TaskPageReturn|null}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),money=ownerMoneyApi(api),today=riyadhToday();
 const [period,setPeriod]=useState(initial&&/^\d{4}-(0[1-9]|1[0-2])$/.test(initial)?initial:lastMonth(today));
 const failure=useRef<unknown>(null),read=usePmLoad(async()=>{try{return await money.monthClose(period);}catch(reason){failure.current=reason;throw reason;}},[period]);
 const month=read.data,stage=month?monthCloseStage(month):0,unbooked=(month?.unbooked??{}) as Row,booked=(month?.booked??{}) as Row,reconcile=(month?.reconcile??{}) as Row;
 const [done,setDone]=useState<Done>(''),[message,setMessage]=useState(''),[reopening,setReopening]=useState(false),[reason,setReason]=useState('');
 const lost=(reason:unknown)=>{if(pmFinanceReadLost(reason))(retire??onClose)();};
 useEffect(()=>{if(read.error&&pmFinanceReadLost(failure.current))(retire??onClose)();},[read.error]);
 const after=(what:Exclude<Done,''>)=>async(value:Outcome)=>{
  if(!value.ok){setMessage(t('لم يُسجَّل الإجراء السابق. لم يتغير شيء؛ يمكنك المحاولة مجدداً.','The earlier action is not on record. Nothing changed; you can try again.'));await read.reload();return;}
  // Read the month again first, so the saved line and the progress strip change together.
  setMessage('');setReopening(false);setReason('');onChanged?.();await read.reload();setDone(what);
 };
 const book=usePmReceipt<Outcome>('pm-month-close:book:'+period,()=>true,after('book'),lost,value=>read.setData(value as Row));
 const close=usePmReceipt<Outcome>('pm-month-close:close:'+period,()=>true,after('close'),lost,value=>read.setData(value as Row));
 const reopen=usePmReceipt<Outcome>('pm-month-close:reopen:'+period,()=>true,after('reopen'),lost,value=>read.setData(value as Row));
 const busy=book.busy||close.busy||reopen.busy,uncertain=book.uncertain||close.uncertain||reopen.uncertain;
 const leave=()=>{if(!busy)onClose();};
 const choose=(value:string)=>{if(busy||uncertain)return;setPeriod(value);setDone('');setMessage('');};

 const runBook=async()=>{
  if(!month||busy)return;if(book.uncertain){await book.retry().catch(()=>undefined);return;}
  const blocked=bookBlocked(month);if(blocked){setMessage(t(...blocked));return;}
  const until=bookUntil(month);
  await book.run(async()=>{const value=await api.financeAction('accrue_dues',{until});if(!value?.ok)throw new Error('Unconfirmed property-finance reply');return {ok:true};},async report=>{
   const value=await money.monthClose(period);report?.(value);
   // Booking posts each due once, so whatever is still out of the books can be booked again safely.
   return Number((value.unbooked as Row|null)?.count??0)===0?{ok:true}:{ok:false,absent:true};
  });
 };
 const runClose=async()=>{
  if(!month||busy)return;if(close.uncertain){await close.retry().catch(()=>undefined);return;}
  const blocked=closeBlocked(month);if(blocked){setMessage(t(...blocked));return;}
  await close.run(async()=>{const value=await api.financeAction('period_close',{period});if(!value?.ok)throw new Error('Unconfirmed property-finance reply');return {ok:true};},async report=>{
   const value=await money.monthClose(period);report?.(value);return value.status==='closed'?{ok:true}:{ok:false,absent:true};
  });
 };
 const runReopen=async()=>{
  if(!month||busy)return;if(reopen.uncertain){await reopen.retry().catch(()=>undefined);return;}
  const why=reason.trim();if(why.length<3){setMessage(t('اكتب سبب إعادة الفتح.','Write why the month reopens.'));return;}
  await reopen.run(async()=>{const value=await api.financeAction('period_reopen',{period,reason:why});if(!value?.ok)throw new Error('Unconfirmed property-finance reply');return {ok:true};},async report=>{
   const value=await money.monthClose(period);report?.(value);
   if(value.status==='reopened'&&String(value.reopen_reason??'')===why)return {ok:true};
   if(value.status==='closed')return {ok:false,absent:true};
   throw new UserFacingError(t('تغيرت حالة الشهر على يد شخص آخر. راجعها؛ لم نعد فتحه.','Someone else changed the month. Review it; it was not reopened.'));
  });
 };

 const bookReason=month?bookBlocked(month):undefined,closeReason=month?closeBlocked(month):undefined,reopenReason=month?reopenBlocked(month):undefined,until=month?bookUntil(month):'';
 // Every stage's action stays in its section (owner rule 3); the current one is also the page's main button, which a
 // phone keeps at the bottom within reach (design rules P1.7, L4.3).
 const bookAction={label:book.uncertain?t('التحقق من القيد السابق','Check the earlier booking'):t('قيد الإيجار المستحق','Book due rent'),busy:book.busy,disabledReason:book.uncertain?undefined:bookReason?t(...bookReason):undefined,onClick:()=>{void runBook();}};
 const checkAction={label:t('إعادة الفحص','Check again'),busy:read.loading,disabledReason:stage<1?t('بعد قيد الإيجار المستحق.','After the due rent is booked.'):undefined,onClick:()=>{void read.retry().catch(()=>undefined);}};
 const closeAction={label:close.uncertain?t('التحقق من الإقفال السابق','Check the earlier close'):t('إقفال الشهر','Close the month'),busy:close.busy,disabledReason:close.uncertain?undefined:closeReason?t(...closeReason):undefined,onClick:()=>{void runClose();}};
 const checks=((reconcile.checks??[]) as Row[]).map((row,index):Row&{id:string;label:string;count:number}=>({...row,id:String(row.check)+':'+index,label:CHECK_NAMES[String(row.check)]?.[isAr?0:1]??String(row.check),count:Array.isArray(row.exceptions)?row.exceptions.length:row.exceptions?1:0}));
 const failed=checks.filter(row=>!row.ok);
 // P13.S4.6: one stages box, each stage's own button in its row (a later one greyed with its reason, P13.S7.2); the
 // figures are the boxes above it (P13.S2: said once), so a row carries only what it waits for or when it closed.
 const stageButton=(action:typeof bookAction)=><Button tone="secondary" busy={action.busy} disabledReason={action.disabledReason} onClick={action.onClick}>{action.label}</Button>;
 const steps:StageStripStep[]=[
  {key:'book',name:t('قيد الإيجار المستحق','Book due rent'),action:stageButton(bookAction)},
  {key:'reconcile',name:t('المطابقة','Reconciliation'),action:stageButton(checkAction),waiting:stage<1?t('بعد قيد الإيجار المستحق.','After the due rent is booked.'):undefined},
  {key:'close',name:t('إقفال الشهر','Close the month'),status:month?.status==='closed'?<span>{t('أُقفل','Closed')} {pmMoment(month.closed_at,language)}</span>:undefined,action:stageButton(closeAction),waiting:stage<3&&closeReason?t(...closeReason):undefined},
 ];
 const tag=month?.status==='closed'?{key:'status',label:t('مُقفل','Closed'),tone:'success' as const}:month?.status==='reopened'?{key:'status',label:t('أُعيد فتحه','Reopened')}:month?{key:'status',label:t('مفتوح','Open'),tone:'quiet' as const}:null;
 const refreshItem={key:'refresh',label:t('تحديث','Refresh'),onClick:()=>{void read.retry().catch(()=>undefined);},disabledReason:read.loading?t('جارٍ القراءة…','Reading…'):undefined};

 return <TaskPage title={t('إقفال شهر','Close a month')} onClose={leave} closeBlocked={busy} resume={resume} primary={!month||reopening?undefined:stage===0?bookAction:stage===1?checkAction:stage===2?closeAction:undefined} tags={tag?[tag]:undefined} menu={[refreshItem]}>
  <div className="pm-standard pm-standard--board pm-owner-money">
   <Crumbs items={[{label:t('مالية الأملاك','Property finance'),href:pmLinks.finance(),onClick:leave},{label:t('إقفال شهر','Close a month')}]}/>
   <div className="pm-owner-money__tools pm-owner-money__pair">
    <MonthPicker label={t('الشهر','Month')} value={period} onChange={choose} max={today.slice(0,7)} disabled={busy||uncertain}/>
   </div>
   <PmReceiptFailure command={book} retry={()=>pmRetry(async()=>{await runBook();return true;})}/>
   <PmReceiptFailure command={close} retry={()=>pmRetry(async()=>{await runClose();return true;})}/>
   {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
   {done&&!message&&<p role="status" className="pm-owner-money__saved">{done==='book'?t('قُيّد الإيجار المستحق.','The due rent is booked.'):done==='close'?t('أُقفل الشهر. لا قيد عليه حتى يُعاد فتحه بسبب محفوظ.','The month is closed. Nothing posts to it until it is reopened with a recorded reason.'):t('أُعيد فتح الشهر.','The month is reopened.')}</p>}
   {read.error&&month&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
   <ScreenState status={!month?read.error?'failed':'loading':'ready'} loading={{variant:'record-body'}} failed={{message:read.error,onRetry:read.retry}}>{month&&<>
    <KeyFigures label={t('أرقام الشهر','Month figures')} items={[
     {key:'unbooked',label:t('خارج الدفاتر (ريال)','Not booked (SAR)'),value:number(Number(unbooked.amount??0)||0),tone:Number(unbooked.count)>0?'danger':'default',hint:<><bdi>{String(unbooked.count??0)}</bdi> {t('استحقاق','dues')}</>},
     {key:'booked',label:t('مقيد في الشهر (ريال)','Booked this month (SAR)'),value:number(Number(booked.amount??0)||0),hint:<><bdi>{String(booked.count??0)}</bdi> {t('استحقاق','dues')}</>},
     {key:'reconcile',label:t('المطابقة','Reconciliation'),value:reconcile.ok?t('متطابقة','All clear'):t('بها فروقات','Differences found'),tone:reconcile.ok?'default':'danger',hint:failed.length?<><bdi>{failed.length}</bdi> {t('من','of')} <bdi>{checks.length}</bdi> {t('فحوص','checks')}</>:undefined},
     {key:'until',label:t('يُقيد حتى','Books up to'),value:pmDay(until,language),hint:!month.over?t('الشهر لم ينته','The month has not ended'):undefined},
    ]}/>
    <StageStrip compact label={t('مراحل إقفال الشهر','Month close stages')} current={stage} steps={steps}/>
    {month.status==='reopened'&&<p role="status">{t('أُعيد فتح هذا الشهر','This month was reopened')} {pmMoment(month.reopened_at,language)}: {storedText(String(month.reopen_reason??''),isAr)}</p>}

    <PmCard size="medium" title={t('1. قيد الإيجار المستحق','1. Book due rent')} actions={<HelpButton topic={t('قيد الإيجار المستحق','Book due rent')}><p>{t('يرحّل كل استحقاق مرة واحدة وفق شروط العقد؛ لا يحصّل ولا يحوّل أموالاً.','Each due posts once under the lease terms; it collects and transfers no money.')}</p>{!month.over&&<p>{t('الشهر لم ينته؛ يُقيد ما حلّ حتى اليوم فقط.','The month has not ended; only what fell due by today is booked.')}</p>}</HelpButton>}>
     {Number(unbooked.count)>0?<p><bdi>{String(unbooked.count)}</bdi> {t('استحقاق إيجار حتى','rent dues up to')} {pmDay(until,language)} {t('لم تُقيد بعد','are not booked yet')} ({pmDay(unbooked.first_due,language)} – {pmDay(unbooked.last_due,language)})</p>
      :<p>{t('كل ما حلّ من الإيجار مقيد؛ لا شيء ينتظر القيد.','All rent that has fallen due is booked; nothing waits to be booked.')}</p>}
    </PmCard>

    <PmCard size="medium" title={t('3. إقفال الشهر','3. Close the month')} actions={<HelpButton topic={t('إقفال الشهر','Close the month')}><p>{t('يمنع الإقفال أي قيد على الشهر حتى يُعاد فتحه بسبب محفوظ.','Closing blocks any posting to the month until it is reopened with a recorded reason.')}</p></HelpButton>}>
     {month.status==='closed'?<p>{t('أقفله','Closed by')} {String((month.closer as Row|null)?.name??'—')} · {pmMoment(month.closed_at,language)}</p>
      :!closeReason&&<p>{t('الشهر جاهز للإقفال.','The month is ready to close.')}</p>}
     <Button tone="quiet" disabledReason={reopenReason?t(...reopenReason):busy?t('انتظر اكتمال الإجراء.','Wait for the action to finish.'):undefined} onClick={()=>{setMessage('');setReopening(true);}}>{t('إعادة فتح الشهر','Reopen the month')}</Button>
    </PmCard>

    <PmCard title={t('2. المطابقة','2. Reconciliation')} actions={<HelpButton topic={t('المطابقة','Reconciliation')}><p>{t('تفحص المطابقة الدفاتر كلها لا هذا الشهر وحده؛ أي فرق يمنع الإقفال حتى يُعالج.','Reconciliation checks the whole ledger, not this month alone; any difference blocks closing until it is resolved.')}</p></HelpButton>}>
     <DataList<Row&{id:string}> rows={checks} empty={{text:t('لا توجد فحوص في هذه القراءة.','There are no checks in this read.')}} columns={[{key:'label',label:t('الفحص','Check'),kind:'text',primary:true,phone:'title'},{key:'processed',label:t('فُحص','Processed'),kind:'number',phone:'fact'},{key:'count',label:t('الفروقات','Differences'),kind:'number',phone:'fact'},{key:'ok',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:row.ok?t('متطابقة','All clear'):t('بها فروقات','Differences found'),tone:row.ok?'success':'danger'})}]}/>
     {failed.map(row=><div key={row.id} className="pm-owner-money__exceptions"><h3>{String(row.label)}</h3><ReconcileIssues check={String(row.check)} exceptions={row.exceptions}/></div>)}
    </PmCard>
   </>}</ScreenState>
  </div>
  {reopening&&<Overlay open title={t('إعادة فتح الشهر','Reopen the month')} closeBlocked={reopen.busy} onClose={()=>{if(!reopen.busy&&!reopen.uncertain){setReopening(false);setReason('');}}} primary={{label:reopen.uncertain?t('التحقق من إعادة الفتح السابقة','Check the earlier reopening'):t('إعادة فتح الشهر','Reopen the month'),tone:'danger',busy:reopen.busy,onClick:runReopen}}>
   <PmReceiptFailure command={reopen} retry={()=>pmRetry(async()=>{await runReopen();return true;})}/>
   <TextField label={t('سبب إعادة الفتح','Why the month reopens')} value={reason} onChange={setReason} required textarea maxLength={500}/>
   <p className="pm-standard__note">{t('يُحفظ السبب في سجل الشهر. يعود القيد عليه ممكناً حتى يُقفل مجدداً.','The reason is kept on the month’s record. Posting to it is possible again until it is closed again.')}</p>
  </Overlay>}
 </TaskPage>;
}
