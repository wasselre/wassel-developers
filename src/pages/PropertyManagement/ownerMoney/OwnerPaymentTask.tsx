/**
 * Owner statement → owner payment as one task page (owner rule 13, decision of 6 Dec: sections and a progress bar).
 * 1 the issued statement, 2 the payment proposed from it with its closing balance filled in, 3 someone else approves
 * it and records the bank transfer in the same step. Every section always shows; an action that cannot run is greyed
 * with its reason (rule 3). The database enforces who may do what; this page only reads and asks.
 */
import {useContext,useEffect,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {HISTORY_ACTIONS,STATUS,storedText,word} from '@/lib/propertyManagement/labels';
import {useAppStore} from '@/stores/appStore';
import {sar} from '@/lib/commerce/format';
import {TaskPage,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {Overlay} from '@/components/ui/standard/Overlay';
import {Button} from '@/components/ui/standard/Button';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {DataList} from '@/components/ui/standard/DataList';
import {StageStrip,type StageStripStep} from '@/components/ui/standard/StageBar';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmMemoryDraft} from '../designScope';
import {riyadhToday,usePmLoad} from '../parts';
import {PmCard,pmDay,pmMoment,usePmText} from '../standardPm';
import {PmMoneyField} from '../PmMoneyField';
import {leaseMoneyWords} from '../leaseDesign';
import {pmScaled} from '../agreementDesign';
import {PmReceiptFailure,pmRetry,usePmReceipt} from '../receiptDesign';
import {PM_STATEMENT_FIELDS,pmFinanceReadLost} from '../pmFinanceDesign';
import {Crumbs} from '../repairs/Crumbs';
import {PmLink,pmLinks} from '../repairs/links';
import {ownerMoneyApi,type OwnerPaymentAction} from './ownerMoneyApi';
import {approveBlocked,cancelBlocked,liveSettlement,ownerPaymentStage,payableForThis,proposalAmountProblem,proposalStart,proposeBlocked} from './ownerMoneyStages';
import './ownerMoney.css';

export type OwnerPaymentBy={statement_id:string}|{settlement_id:string};
interface Draft{amount:string;touched:boolean;reference:string;paidOn:string;reason:string}
type Outcome={ok:true;id?:string}|{ok:false;absent:true};
const sameMoney=(a:unknown,b:string)=>{const x=pmScaled(String(a??''),2),y=pmScaled(b,2);return x!==null&&x===y;};

export function OwnerPaymentTask({by,onClose,onChanged,retire,resume,via}:{by:OwnerPaymentBy;onClose:()=>void;/** Opened from the owner's record (UI-R1-04): the path reads Property finance › owner › payment; the owner returns to the record (onClose) and Property finance to the list. */via?:{label:string;onFinance:()=>void};/** A payment was proposed, recorded or cancelled: the list behind is stale. */onChanged?:()=>void;/** The finance read is gone (rent off, access removed). */retire?:()=>void;resume?:TaskPageReturn|null}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),money=ownerMoneyApi(api),actor=useAppStore(s=>s.currentUserId),form=useStandardForm(),today=riyadhToday();
 const key='statement_id' in by?'statement:'+by.statement_id:'settlement:'+by.settlement_id;
 const failure=useRef<unknown>(null),read=usePmLoad(async()=>{try{return await money.ownerPayment(by);}catch(reason){failure.current=reason;throw reason;}},[key]);
 const flow=read.data,statement=(flow?.statement??null) as Row|null,live=flow?liveSettlement(flow):null,position=(flow?.position??{}) as Row,stage=flow?ownerPaymentStage(flow):1;
 const [f,set,clear]=usePmMemoryDraft<Draft>('pm-owner-payment:'+key,()=>({amount:'',touched:false,reference:'',paidOn:today,reason:''}));
 const start=flow?proposalStart(flow):{amount:'',capped:false},amount=f.touched?f.amount:start.amount;
 const [saved,setSaved]=useState<''|OwnerPaymentAction>(''),[message,setMessage]=useState(''),[cancelling,setCancelling]=useState(false);
 const history=usePmLoad(client=>live?.id||flow?.settlement?client.history('settlement',String((live??flow?.settlement as Row).id)):Promise.resolve([] as Row[]),[String(live?.id??(flow?.settlement as Row|null)?.id??''),saved]);
 const lost=(reason:unknown)=>{if(pmFinanceReadLost(reason))(retire??onClose)();};
 useEffect(()=>{if(read.error&&pmFinanceReadLost(failure.current))(retire??onClose)();},[read.error]);
 const after=(action:OwnerPaymentAction)=>async(value:Outcome)=>{
  if(!value.ok){setMessage(t('لم يُسجَّل الإجراء السابق. لم يتغير شيء؛ يمكنك المحاولة مجدداً.','The earlier action is not on record. Nothing changed; you can try again.'));await read.reload();return;}
  // Read the flow again first, so the saved line and the progress strip change together.
  set(old=>({...old,touched:false,amount:'',reference:'',reason:''}));setMessage('');setCancelling(false);onChanged?.();
  await read.reload();setSaved(action);
 };
 const propose=usePmReceipt<Outcome>('pm-owner-payment:propose:'+key,()=>true,after('propose'),lost,value=>read.setData(value as Row));
 const approve=usePmReceipt<Outcome>('pm-owner-payment:approve:'+key,()=>true,after('approve_record'),lost,value=>read.setData(value as Row));
 const cancel=usePmReceipt<Outcome>('pm-owner-payment:cancel:'+key,()=>true,after('cancel'),lost,value=>read.setData(value as Row));
 const busy=propose.busy||approve.busy||cancel.busy,uncertain=propose.uncertain||approve.uncertain||cancel.uncertain,frozen=busy||uncertain;
 const change=(patch:Partial<Draft>)=>{if(!frozen){set(old=>({...old,...patch}));setMessage('');}};
 const close=()=>{if(busy)return;clear();onClose();};
 const statementBy=statement?{statement_id:String(statement.id)}:null,settlementBy=live?{settlement_id:String(live.id)}:null;

 const submitPropose=async()=>{
  if(!flow||!statementBy||frozen&&!propose.uncertain)return;
  if(propose.uncertain){await propose.retry().catch(()=>undefined);return;}
  const blocked=proposeBlocked(flow);if(blocked){setMessage(t(...blocked));return;}
  if(!form.check())return;
  const typed=amount.trim(),problem=proposalAmountProblem(flow,typed);if(problem){setMessage(t(...problem));return;}
  await propose.run(async()=>{const value=await money.ownerPaymentAction('propose',{statement_id:statementBy.statement_id,amount:typed});if(!value?.ok)throw new Error('Unconfirmed owner payment reply');return {ok:true,id:String(value.id)};},async report=>{
   const value=await money.ownerPayment(statementBy);report?.(value);const now=liveSettlement(value);
   if(!now)return {ok:false,absent:true};
   if(now.proposed_by===actor&&sameMoney(now.amount,typed))return {ok:true,id:String(now.id)};
   throw new UserFacingError(t('دفعة أخرى مقترحة على هذا الكشف. لم نقترح دفعة جديدة.','Another payment is proposed on this statement. No new payment was proposed.'));
  });
 };
 const submitApprove=async()=>{
  if(!flow||!settlementBy||frozen&&!approve.uncertain)return;
  if(approve.uncertain){await approve.retry().catch(()=>undefined);return;}
  const blocked=approveBlocked(flow,actor);if(blocked){setMessage(t(...blocked));return;}
  if(!form.check())return;
  const reference=f.reference.trim(),paidOn=f.paidOn||today;
  await approve.run(async()=>{const value=await money.ownerPaymentAction('approve_record',{id:settlementBy.settlement_id,reference,paid_on:paidOn});if(!value?.ok)throw new Error('Unconfirmed owner payment reply');return {ok:true,id:settlementBy.settlement_id};},async report=>{
   const value=await money.ownerPayment(settlementBy);report?.(value);const now=value.settlement as Row|null;
   if(now?.status==='recorded'&&now.recorded_by===actor&&String(now.reference??'')===reference)return {ok:true,id:String(now.id)};
   if(now&&['proposed','approved'].includes(String(now.status)))return {ok:false,absent:true};
   throw new UserFacingError(t('تغيرت حالة الدفعة على يد شخص آخر. راجعها؛ لم نسجل شيئاً.','Someone else changed the payment. Review it; nothing was recorded.'));
  });
 };
 const submitCancel=async()=>{
  if(!flow||!settlementBy||frozen&&!cancel.uncertain)return;
  if(cancel.uncertain){await cancel.retry().catch(()=>undefined);return;}
  const reason=f.reason.trim();if(reason.length<3){setMessage(t('اكتب سبب الإلغاء.','Write why it is cancelled.'));return;}
  await cancel.run(async()=>{const value=await money.ownerPaymentAction('cancel',{id:settlementBy.settlement_id,reason});if(!value?.ok)throw new Error('Unconfirmed owner payment reply');return {ok:true};},async report=>{
   const value=await money.ownerPayment(settlementBy);report?.(value);const now=value.settlement as Row|null;
   if(now?.status==='cancelled')return {ok:true};if(now&&['proposed','approved'].includes(String(now.status)))return {ok:false,absent:true};
   throw new UserFacingError(t('سُجّلت الدفعة قبل الإلغاء. لم نلغِ شيئاً.','The payment was recorded before the cancellation. Nothing was cancelled.'));
  });
 };

 const proposeReason=flow?proposeBlocked(flow):undefined,approveReason=flow?approveBlocked(flow,actor):undefined,cancelReason=flow?cancelBlocked(flow):undefined,payable=flow?payableForThis(flow):null;
 // Every stage's action stays in its section (owner rule 3); the current one is also the page's main button, which a
 // phone keeps at the bottom within reach (design rules P1.7, L4.3).
 const proposeAction={label:propose.uncertain?t('التحقق من الاقتراح السابق','Check the earlier proposal'):t('اقتراح الدفعة','Propose the payment'),busy:propose.busy,disabledReason:propose.uncertain?undefined:stage!==1?t('اقتُرحت الدفعة.','The payment is proposed.'):proposeReason?t(...proposeReason):read.loading?t('انتظر تحديث القراءة.','Wait for the read to refresh.'):undefined,onClick:()=>{void submitPropose();}};
 const proposeButton=<Button tone="secondary" busy={proposeAction.busy} disabledReason={proposeAction.disabledReason} onClick={proposeAction.onClick}>{proposeAction.label}</Button>;
 const approveAction={label:approve.uncertain?t('التحقق من الاعتماد السابق','Check the earlier approval'):t('اعتماد وتسجيل التحويل','Approve and record the transfer'),busy:approve.busy,disabledReason:approve.uncertain?undefined:stage===3?t('سُجّل التحويل.','The transfer is recorded.'):approveReason?t(...approveReason):cancelling?t('أغلق نافذة الإلغاء أولاً.','Close the cancellation window first.'):read.loading?t('انتظر تحديث القراءة.','Wait for the read to refresh.'):undefined,onClick:()=>{void submitApprove();}};
 const approveButton=<Button tone="secondary" busy={approveAction.busy} disabledReason={approveAction.disabledReason} onClick={approveAction.onClick}>{approveAction.label}</Button>;
 const who=(value:unknown)=>String((value as Row|null)?.name??t('شخص من الفريق','A team member'));
 const steps:StageStripStep[]=[
  {key:'statement',name:t('كشف الحساب','Statement'),status:statement?<span>{t('النسخة','Version')} <bdi>{String(statement.version_no)}</bdi> · {pmDay(statement.issued_at,language)} · {t('الرصيد الختامي','Closing')} <bdi>{sar(statement.closing,isAr)}</bdi></span>:<span>{t('اقتُرحت دون كشف','Proposed without a statement')}</span>},
  {key:'propose',name:t('اقتراح الدفعة','Payment proposal'),status:live?<span><bdi>{sar(live.amount,isAr)}</bdi> · {who(live.proposer)} · {pmDay(live.proposed_at,language)}</span>:undefined,waiting:stage===1&&proposeReason?t(...proposeReason):undefined},
  {key:'approve',name:t('الاعتماد والتحويل','Approval and transfer'),status:live?.status==='recorded'?<span>{who(live.recorder)} · {t('المرجع','Reference')} <bdi>{String(live.reference??'')}</bdi> · {pmDay(live.paid_on,language)}</span>:undefined,waiting:stage<2?t('ينتظر اقتراح الدفعة.','Waits for the payment to be proposed.'):stage===2&&approveReason?t(...approveReason):undefined},
 ];
 const values=(statement?.values??{}) as Row,earlier=((flow?.earlier??[]) as Row[]).filter(row=>row.id!==live?.id).map(row=>({...row,id:String(row.id)}));
 const ownerId=String((flow?.owner as Row|null)?.id??''),ownerName=String((flow?.owner as Row|null)?.name??'');
 const events=(history.data??[]).map(event=>({...event,id:String(event.id)}));

 return <TaskPage title={t('دفعة المالك','Owner payment')} onClose={close} closeBlocked={busy} resume={resume} primary={!flow||cancelling?undefined:stage===1?proposeAction:stage===2?approveAction:undefined}>
  <StandardForm form={form} className="pm-standard pm-owner-money" onSubmit={()=>{void (stage===1?submitPropose():stage===2?submitApprove():Promise.resolve());}}>
   <Crumbs items={[{label:t('مالية الأملاك','Property finance'),href:pmLinks.finance(),onClick:via?()=>{if(busy)return;clear();via.onFinance();}:close},...(via?[{label:via.label,onClick:close}]:[]),{label:ownerName?t('دفعة','Payment')+' · '+ownerName:t('دفعة المالك','Owner payment')}]}/>
   <div className="pm-owner-money__tools"><Button tone="quiet" busy={read.loading} onClick={()=>{void read.retry().catch(()=>undefined);}}>{t('تحديث','Refresh')}</Button></div>
   <PmReceiptFailure command={propose} retry={()=>pmRetry(async()=>{await submitPropose();return true;})}/>
   <PmReceiptFailure command={approve} retry={()=>pmRetry(async()=>{await submitApprove();return true;})}/>
   {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
   {saved&&!message&&<p role="status" className="pm-owner-money__saved">{saved==='propose'?t('اقتُرحت الدفعة. يعتمدها شخص آخر ويسجل التحويل.','The payment is proposed. Someone else approves it and records the transfer.'):saved==='approve_record'?t('اعتُمدت الدفعة وسُجّل التحويل.','The payment is approved and the transfer recorded.'):t('أُلغي الاقتراح. يمكن اقتراح دفعة جديدة من الكشف.','The proposal is cancelled. A new payment can be proposed from the statement.')}</p>}
   {read.error&&flow&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
   <ScreenState status={!flow?read.error?'failed':'loading':'ready'} loading={{variant:'record-body'}} failed={{message:read.error,onRetry:read.retry}}>{flow&&<>
    <StageStrip label={t('مراحل دفعة المالك','Owner payment stages')} current={stage} steps={steps}/>
    {flow.settlement&&(flow.settlement as Row).status==='cancelled'&&!statement&&<p role="status">{t('أُلغيت هذه الدفعة','This payment was cancelled')}: {storedText(String((flow.settlement as Row).cancel_reason??''),isAr)}</p>}

    <PmCard title={t('1. كشف الحساب','1. Statement')}>
     {statement?<>
      <p>{/* RV-QC2-05: no empty first part when the owner's name is not in the read */}{!!String(ownerName??'').trim()&&<>{ownerId?<PmLink href={pmLinks.person(ownerId)}>{ownerName}</PmLink>:ownerName} · </>}{pmDay(statement.from,language)} – {pmDay(statement.to,language)} · {t('النسخة','Version')} <bdi>{String(statement.version_no)}</bdi>{t('، أصدرها',', issued by')} {who(statement.issuer)} {pmMoment(statement.issued_at,language)}</p>
      <dl className="pm-owner-money__values">{PM_STATEMENT_FIELDS.map(([field,ar,en])=><div key={field} className={field==='closing'?'pm-owner-money__closing':undefined}><dt>{t(ar,en)}</dt><dd><bdi>{sar(values[field],isAr)}</bdi></dd></div>)}</dl>
      <p className="pm-standard__note">{t('هذه أرقام النسخة الصادرة كما حُفظت؛ لا تتغير بعد إصدارها.','These are the issued version’s saved values; they do not change after issue.')}</p>
     </>:<p>{t('اقتُرحت هذه الدفعة مباشرة دون كشف حساب.','This payment was proposed directly, without a statement.')}</p>}
    </PmCard>

    <PmCard title={t('2. اقتراح الدفعة','2. Payment proposal')} actions={proposeButton}>
     {stage===1?<>
      <fieldset className="pm-standard__form" disabled={frozen||!!proposeReason}>
       <PmMoneyField label={t('المبلغ','Amount')} value={amount} onChange={value=>change({amount:value,touched:true})} required inputMode="decimal" hint={leaseMoneyWords(amount,language)} validate={value=>{const problem=proposalAmountProblem(flow,value);return problem?t(...problem):undefined;}}/>
      </fieldset>
      <p className="pm-standard__note">{t('يمكن دفعه الآن','Can be paid now')}: <bdi>{sar(position.available,isAr)}</bdi> · {t('مستحق في الدفاتر','Owed in the books')} <bdi>{sar(position.payable,isAr)}</bdi> · {t('غير محصّل','Not collected yet')} <bdi>{sar(position.uncollected,isAr)}</bdi> · {t('احتياطي','Reserve')} <bdi>{sar(position.reserve,isAr)}</bdi> · {t('دفعات تنتظر','Payments waiting')} <bdi>{sar(position.settlements_pending,isAr)}</bdi></p>
      {start.capped&&<p className="pm-standard__note">{t('المبلغ المقترح أقل من الرصيد الختامي لأن جزءاً منه لم يُحصّل بعد أو محتجز.','The amount filled in is less than the closing balance because part of it is not collected yet or is held.')}</p>}
      <p className="pm-standard__note">{t('الاقتراح لا يحول أموالاً. يعتمده شخص آخر ويسجل التحويل البنكي.','A proposal transfers no money. Someone else approves it and records the bank transfer.')}</p>
     </>:live?<dl className="pm-owner-money__values">
      <div><dt>{t('المبلغ','Amount')}</dt><dd><bdi>{sar(live.amount,isAr)}</bdi></dd></div>
      <div><dt>{t('اقترحها','Proposed by')}</dt><dd>{who(live.proposer)} · {pmMoment(live.proposed_at,language)}</dd></div>
      <div><dt>{t('الحالة','Status')}</dt><dd>{word(STATUS,String(live.status),isAr)}</dd></div>
     </dl>:null}
    </PmCard>

    <PmCard title={t('3. الاعتماد والتحويل','3. Approval and transfer')} actions={approveButton}>
     {stage===2?<>
      {cancelling?<p role="status">{t('اكتب سبب إلغاء الاقتراح في النافذة المفتوحة.','Write why the proposal is cancelled in the open window.')}</p>:<fieldset className="pm-standard__form pm-owner-money__pair" disabled={frozen||!!approveReason}>
       <TextField label={t('مرجع التحويل البنكي','Bank transfer reference')} value={f.reference} onChange={reference=>change({reference})} required maxLength={120}/>
       <DatePicker label={t('تاريخ الدفع','Paid on')} value={f.paidOn||today} onChange={paidOn=>change({paidOn})} allowPast max={today}/>
      </fieldset>}
      <p className="pm-standard__note">{t('يسجل تحويلاً تم بالفعل من حساب المكتب إلى المالك، ويرحّل قيده. لا يرسل أموالاً.','Records a transfer already made from the office account to the owner and posts its entry. It sends no money.')}</p>
      {payable!==null&&<p className="pm-standard__note">{t('يمكن دفعه للمالك الآن لهذه الدفعة','Can be paid to the owner now for this payment')}: <bdi>{sar(payable,isAr)}</bdi> · {t('مستحق في الدفاتر','Owed in the books')} <bdi>{sar(position.payable,isAr)}</bdi> · {t('غير محصّل','Not collected yet')} <bdi>{sar(position.uncollected,isAr)}</bdi> · {t('احتياطي','Reserve')} <bdi>{sar(position.reserve,isAr)}</bdi></p>}
     </>:live?.status==='recorded'?<dl className="pm-owner-money__values">
      <div><dt>{t('اعتمدها','Approved by')}</dt><dd>{who(live.approver)} · {pmMoment(live.approved_at,language)}</dd></div>
      <div><dt>{t('مرجع التحويل','Transfer reference')}</dt><dd><bdi>{String(live.reference??'')}</bdi></dd></div>
      <div><dt>{t('تاريخ الدفع','Paid on')}</dt><dd>{pmDay(live.paid_on,language)}</dd></div>
     </dl>:null}
     <Button tone="quiet" disabledReason={cancelReason?t(...cancelReason):cancelling?t('نافذة الإلغاء مفتوحة.','The cancellation window is open.'):frozen?t('انتظر تأكيد الإجراء السابق.','Wait for the earlier action to be confirmed.'):undefined} onClick={()=>{setMessage('');setCancelling(true);}}>{t('إلغاء الاقتراح','Cancel the proposal')}</Button>
    </PmCard>

    {earlier.length>0&&<PmCard title={t('اقتراحات أُلغيت على هذا الكشف','Cancelled proposals on this statement')}><DataList<Row&{id:string}> rows={earlier} empty={{text:''}} columns={[{key:'amount',label:t('المبلغ','Amount'),kind:'money',primary:true,phone:'title'},{key:'cancel_reason',label:t('سبب الإلغاء','Why cancelled'),kind:'text',phone:'fact',render:row=>storedText(String(row.cancel_reason??''),isAr)},{key:'proposed_at',label:t('اقتُرحت','Proposed'),kind:'date',phone:'fact',render:row=>pmMoment(row.proposed_at,language)}]}/></PmCard>}

    {(live||flow.settlement)&&<PmCard title={t('سجل التغييرات','Change history')}>{history.error&&history.data&&<RevealedFailureBanner placement="in-place" message={history.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={history.retry}/>}<ScreenState status={!history.data?history.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:history.error,onRetry:history.retry}}><DataList<Row&{id:string}> rows={events} empty={{text:t('لا تغييرات في هذه القراءة.','There are no changes in this read.')}} columns={[{key:'action',label:t('التغيير','Change'),kind:'text',primary:true,phone:'title',render:event=>word(HISTORY_ACTIONS,String(event.action),isAr)},{key:'at',label:t('متى','When'),kind:'date',phone:'fact',render:event=>pmMoment(event.at,language)},{key:'actor',label:t('بواسطة','By'),kind:'text',phone:'fact',value:event=>(event.actor as Row|null)?.name},{key:'reason',label:t('السبب','Reason'),kind:'text',phone:'fact'}]}/></ScreenState></PmCard>}
   </>}</ScreenState>
  </StandardForm>
  {cancelling&&<Overlay open title={t('إلغاء اقتراح الدفعة','Cancel the payment proposal')} closeBlocked={cancel.busy} onClose={()=>{if(!cancel.busy&&!cancel.uncertain){setCancelling(false);change({reason:''});}}} primary={{label:cancel.uncertain?t('التحقق من الإلغاء السابق','Check the earlier cancellation'):t('إلغاء الاقتراح','Cancel the proposal'),tone:'danger',busy:cancel.busy,onClick:submitCancel}}>
   <PmReceiptFailure command={cancel} retry={()=>pmRetry(async()=>{await submitCancel();return true;})}/>
   <p>{live?<><bdi>{sar(live.amount,isAr)}</bdi> · {who(live.proposer)}</>:null}</p>
   <TextField label={t('سبب الإلغاء','Why it is cancelled')} value={f.reason} onChange={reason=>change({reason})} required textarea maxLength={500}/>
   <p className="pm-standard__note">{t('لا يُحذف الاقتراح؛ يبقى في سجل الكشف ملغى بسببه.','The proposal is not deleted; it stays on the statement, cancelled with its reason.')}</p>
  </Overlay>}
 </TaskPage>;
}

/** The same three stages on the statement page, before a version is issued: the statement is the flow's first section. */
export function OwnerPaymentStagesBefore(){
 const {t}=usePmText();
 return <StageStrip label={t('مراحل دفعة المالك','Owner payment stages')} current={0} steps={[
  {key:'statement',name:t('كشف الحساب','Statement'),status:<span>{t('أصدر نسخة لتقترح دفعة المالك منها.','Issue a version to propose the owner payment from it.')}</span>},
  {key:'propose',name:t('اقتراح الدفعة','Payment proposal'),waiting:t('بعد إصدار الكشف.','After the statement is issued.')},
  {key:'approve',name:t('الاعتماد والتحويل','Approval and transfer'),waiting:t('ينتظر اقتراح الدفعة.','Waits for the payment to be proposed.')},
 ]}/>;
}
