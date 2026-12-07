import {AgreementTermFacts} from './AgreementTermFacts';
import {AgreementSnapshot} from './AgreementSnapshot';
/** Confirm the exact reviewed agreement/terms before a new command; unknown results use pure readers only. */
import {useContext,useRef,useState} from 'react';
import {PmApiContext,type AgreementReview,type Row} from '@/lib/propertyManagement/api';
import {useAppStore} from '@/stores/appStore';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {MissingFields,type MissingField} from '@/components/ui/standard/MissingFields';
import {Button} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {agreementSource} from './agreementDesign';
import {usePmReceipt,PmReceiptFailure,pmRetry} from './receiptDesign';
import {useAct} from './parts';
import {PmCard,usePmText} from './standardPm';
import './ContractRequestEditor.css';
import './Agreements.css';
export type AgreementAction='activate'|'end'|'cancel'|'terms_approve'|'terms_reject'|'send'|'withdraw';
export function agreementActionAvailable(action:AgreementAction,row:Row,review:AgreementReview,target?:string){const can=row.can as Record<string,boolean>;
 if(action==='send')return review.can.send&&['draft','active'].includes(String(row.status))&&!review.current;
 if(action==='withdraw')return review.can.send&&review.handoffs.some(h=>h.id===target&&['open','accepted'].includes(h.status));
 if(action==='terms_approve'||action==='terms_reject')return !!can.approve&&(row.terms as Row[]).some(t=>t.id===target&&t.status==='draft');
 return action==='activate'?!!can.approve&&row.status==='draft'&&!review.hold:action==='end'?!!can.approve&&row.status==='active':!!can.manage&&row.status==='draft';
}
export function AgreementDecision({agreement,review,action,target,label,onClose,onSaved,onUnavailable,onReadCurrent}:{onUnavailable?:()=>void;onReadCurrent?:(row:Row,review?:AgreementReview)=>void;agreement:Row;review:AgreementReview;action:AgreementAction;target?:string;label:string;onClose:()=>void;onSaved:()=>void}){
 const [missing,setMissing]=useState<MissingField[]>([]);
 const {t}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),[f,set,clear]=usePmMemoryDraft('agreement-action:'+agreement.id+':'+action+':'+(target??''),()=>({source:structuredClone(agreement),review:structuredClone(review),reason:'',receipt:false})),inspect=useAct(),once=useRef(false),[observed,setObserved]=useState<{row:Row;review:AgreementReview}|null>(null),[message,setMessage]=useState(''),completed=useRef(false),reasonRequired=['end','cancel','terms_reject','withdraw'].includes(action);
 const command=usePmReceipt<Row>('agreement-action:'+agreement.id+':'+action+':'+(target??''),()=>true,()=>set(old=>({...old,receipt:true})),reason=>{if(pmRecordReadLost(reason))onUnavailable?.();},value=>{const current=value as {row:Row;review?:AgreementReview};onReadCurrent?.(current.row,current.review);}),busy=command.busy||inspect.busy;
 // No asterisk (owner decision 6 Dec 2026): an empty reason is listed in the missing-fields pop-up at the action.
 const submit=async()=>{if(once.current||f.receipt||!command.isCurrent())return false;if(!command.uncertain&&reasonRequired&&!f.reason.trim()){setMissing([{id:'agr-decision-reason',label:t('السبب','Reason')}]);return false;}if(!command.uncertain&&!form.check())return false;once.current=true;setMessage('');
 try{
  if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
  let fresh:{row:Row;review:AgreementReview}|null=null;
  if(!await inspect.act(async()=>{try{const [row,review]=await Promise.all([api.agreement(String(agreement.id)),api.agreementReview(String(agreement.id))]);return {row,review};}catch(reason){if(command.isCurrent()&&pmRecordReadLost(reason))onUnavailable?.();throw reason;}},value=>{fresh=value as typeof fresh;}))return false;
  if(!fresh||!command.isCurrent())return false;const current=fresh as {row:Row;review:AgreementReview};onReadCurrent?.(current.row,current.review);
  if(agreementSource(current.row,current.review)!==agreementSource(f.source,f.review)){setObserved(current);setMessage(t('تغيّرت الاتفاقية أو شروطها أو مراجعتها. راجعها قبل التأكيد.','The agreement, its terms or its review changed. Review it before confirming.'));return false;}
  if(!agreementActionAvailable(action,current.row,current.review,target))throw new UserFacingError(t('لم يعد هذا الإجراء متاحاً في القراءة الحالية.','This action is no longer available in the current read.'));
  const actor=useAppStore.getState().currentUserId,ids=new Set(current.review.handoffs.map(h=>h.id)),body:Row={id:agreement.id,...(target?{[action==='withdraw'?'handoff_id':'terms_id']:target}:{}),...(reasonRequired?{reason:f.reason}:{})};
  let before:Row[]|null=null;if(action==='withdraw'){try{before=await api.history('agreement',String(agreement.id));}catch{/* History may have a separate grant. The original command remains available. */}if(!command.isCurrent())return false;}
  return await command.run(()=>action==='send'||action==='withdraw'?api.agreementReviewAction(action,body):api.agreementAction(action,body),async report=>{
   const row=await api.agreement(String(agreement.id));report?.({row});let confirmed=false;
   if(action==='activate')confirmed=row.status==='active'&&Number(row.version)>Number(f.source.version)&&row.approved_by===actor;
   if(action==='end'||action==='cancel')confirmed=row.status===(action==='end'?'ended':'cancelled')&&Number(row.version)>Number(f.source.version)&&row.ended_by===actor&&row.end_reason===f.reason.trim();
   if(action==='terms_approve'||action==='terms_reject'){const term=(row.terms as Row[]).find(term=>term.id===target);confirmed=!!term&&term.status===(action==='terms_approve'?'approved':'rejected')&&term.approved_by===actor;if(action==='terms_reject'){const history=await api.history('agreement',String(agreement.id));confirmed=confirmed&&history.some(event=>(event.actor as Row)?.id===actor&&event.action==='terms_rejected'&&(event.details as Row)?.terms_id===target&&event.reason===f.reason.trim());}}
   if(action==='send'){const r=await api.agreementReview(String(agreement.id));report?.({row,review:r});confirmed=r.handoffs.some(h=>!ids.has(h.id)&&h.opened_by?.id===actor&&h.agreement_version===Number(f.source.version));}
   if(action==='withdraw'&&before){const history=await api.history('agreement',String(agreement.id)),prior=new Set(before.map(row=>row.id));confirmed=history.some(event=>!prior.has(event.id)&&(event.actor as Row)?.id===actor&&event.action==='legal_review_withdrawn'&&(event.details as Row)?.handoff_id===target&&event.reason===f.reason.trim());}
   if(!confirmed)throw new UserFacingError(t('لم تؤكد القراءة الإجراء السابق. إعادة المحاولة تقرأ فقط ولا تكرره.','This read has not confirmed the earlier action. Retry reads only and does not repeat it.'));return {ok:true};
  });
 }catch(reason){if(command.isCurrent())setMessage(reason instanceof UserFacingError?reason.message:t('لم يكتمل التحقق. أعد المحاولة.','The check did not finish. Try again.'));return false;}finally{once.current=false;}};
 const finish=()=>{if(completed.current||!f.receipt||!command.isCurrent())return;completed.current=true;clear();onSaved();};
 return <TaskPage title={label} onClose={()=>{if(!busy){if(f.receipt)finish();else onClose();}}} closeBlocked={busy} primary={{label:command.uncertain?t('التحقق من الإجراء السابق','Check the earlier action'):label,tone:action==='end'||action==='cancel'?'danger':undefined,disabledReason:!command.uncertain&&!agreementActionAvailable(action,agreement,review,target)?t('لم يعد هذا الإجراء متاحاً.','This action is no longer available.'):undefined,busy,result:f.receipt?'saved':undefined,onResultEnd:finish,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="cr-form agr-decision" onSubmit={()=>{void submit();}}><PmReceiptFailure command={command} retry={()=>pmRetry(submit)}/>{inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={()=>pmRetry(submit)}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 {observed&&<PmCard title={t('القراءة الحالية','Current read')}><AgreementSnapshot row={observed.row} review={observed.review}/><Button tone="secondary" disabled={busy||command.uncertain} onClick={()=>{set(old=>({...old,source:observed.row,review:observed.review}));setObserved(null);setMessage('');}}>{t('استخدام القراءة الحالية','Use the current read')}</Button></PmCard>}
 <p className="cr-lead"><bdi>{String(f.source.number)}</bdi></p>{target&&['terms_approve','terms_reject'].includes(action)&&(f.source.terms as Row[]).filter(term=>term.id===target).map(term=><AgreementTermFacts key={String(term.id)} term={term}/>)}<p className="pm-standard__note">{action==='end'?t('تُنهي الاتفاقية وتُسحب وحداتها من التسويق. تبقى السجلات المالية السابقة.','Ends the agreement and withdraws its units from marketing. Existing financial records remain.'):action==='cancel'?t('تُلغى مسودة الاتفاقية.','Cancels the draft agreement.'):action==='send'?t('ترسل النسخة الحالية وشروطها إلى الشؤون القانونية. ينتظر التفعيل ردّها على هذه النسخة.','Sends the current version and its terms to Legal. Activation waits for its answer on this version.'):action==='withdraw'?t('تُسحب الإحالة قبل إجابة الجهة المستلمة؛ يُحفظ السبب في السجل.','Withdraws the handoff before the receiving team answers. The reason is recorded.'):action==='terms_approve'?t('تعتمد هذه الشروط المؤرخة؛ تبقى الأتعاب المسجلة على شروطها الأصلية.','Approves these dated terms. Recorded fees keep their original terms.'):action==='terms_reject'?t('تُرفض هذه الشروط مع السبب.','Rejects these terms with the reason.'):t('تُفعّل الاتفاقية بعد تحقق النظام من الملاك والشروط والتداخلات ومراجعة الشؤون القانونية.','Activates the agreement after the system checks owners, terms, overlapping agreements and Legal review.')}</p>
 {reasonRequired&&<TextField id="agr-decision-reason" label={t('السبب','Reason')} value={f.reason} onChange={reason=>{if(!busy&&!command.uncertain)set(old=>({...old,reason}));}} textarea rows={3} maxLength={500} disabled={busy||command.uncertain||f.receipt}/>} {f.receipt&&<p role="status">{t('تأكد الإجراء.','The action is confirmed.')}</p>}
 </StandardForm><MissingFields items={missing} onClose={()=>setMissing([])}/></TaskPage>;
}
