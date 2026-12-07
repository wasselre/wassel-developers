/** Read only summaries keep handoff visibility and manual-evidence authority with their original readers. */
import type {AgreementReview,PmHandoff,Row} from '@/lib/propertyManagement/api';
import type {Handoff} from '@/lib/handoffs/api';
import {HANDOFF_STATUS_WORDS,HANDOFF_MODE_WORDS,HANDOFF_EVENT_WORDS,RECEIVER_OFF_WORDS,EVIDENCE_BY_COLLEAGUE_WORDS} from '@/lib/handoffs/api';
import {LEGAL_OUTCOME,word,storedText} from '@/lib/propertyManagement/labels';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip} from '@/components/ui/standard/Chips';
import {DataList} from '@/components/ui/standard/DataList';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {usePmLoad} from './parts';
import {usePmMemoryDraft,pmPendingDraftKeys} from './designScope';
import {useState} from 'react';
import {pmDay,pmMoment,usePmText} from './standardPm';
import './Agreements.css';
/**
 * Legal's reviews of an agreement, slimmed (owner decision 6 Dec 2026): the latest review is one compact block; older
 * versions sit under «Earlier reviews (n)» and each review's event log under «Show the history», one tap away (L2.5).
 * Nothing is dropped: the same facts, actions and log as before, only folded.
 */
export function AgreementLegalReviews({review,onEvidence}:{review:AgreementReview;onEvidence:(handoff:Handoff)=>void}){
 const {t}=usePmText(),[earlier,setEarlier]=useState(false),[latest,...older]=review.handoffs;
 if(!latest)return null;
 return <div className="agr-reviews">
  <LegalReview h={latest} receiverOn={review.receiver_on} onEvidence={onEvidence}/>
  {older.length>0&&<div className="pm-standard__actions"><Button tone="quiet" aria-expanded={earlier} onClick={()=>setEarlier(open=>!open)}>{earlier?t('إخفاء المراجعات السابقة','Hide earlier reviews'):t('المراجعات السابقة','Earlier reviews')+' ('+older.length+')'}</Button></div>}
  {earlier&&older.map(h=><LegalReview key={h.id} h={h} receiverOn={review.receiver_on} onEvidence={onEvidence}/>)}
 </div>;
}
function LegalReview({h,receiverOn,onEvidence}:{h:PmHandoff;receiverOn:boolean;onEvidence:(handoff:Handoff)=>void}){
 const {t,isAr,language}=usePmText(),detail=usePmLoad(api=>h.visible?api.handoff(h.id):Promise.resolve(null),[h.id,h.status,h.visible]),live=['open','accepted'].includes(h.status),current=detail.data,answer=h.visible?current?.answer??{}:{},receiverLive=current?.receiver_on??receiverOn,[draft]=usePmMemoryDraft<{source?:Handoff}>('handoff-evidence:'+h.id,()=>({})),resume=pmPendingDraftKeys('receipt:handoff-evidence:'+h.id).length>0;
 const [log,setLog]=useState(false);
 return <div className="agr-review" role="group" aria-label={t('النسخة','Version')+' '+String(h.agreement_version??h.source_version)}><p className="agr-review__head"><strong>{t('النسخة','Version')+' '+String(h.agreement_version??h.source_version)}</strong><StatusChip tone={h.status==='answered'?'success':h.status==='open'||h.status==='accepted'?'sand':'quiet'}>{HANDOFF_STATUS_WORDS[h.status][isAr?0:1]}</StatusChip>{h.outcome&&<span className="agr-review__outcome">{word(LEGAL_OUTCOME,h.outcome,isAr)}</span>}</p><p className="agr-review__meta">{t('أُرسلت','Sent')}: {pmMoment(h.opened_at,language)}{h.opened_by?' · '+(isAr?h.opened_by.name:h.opened_by.name_en??h.opened_by.name):''}</p>
 {!!answer.conditions&&<p className="agr-review__text">{t('الشروط','Conditions')}: {String(answer.conditions)}</p>}{!!answer.notes&&<p className="agr-review__text">{t('التعديلات المطلوبة','Changes asked for')}: {String(answer.notes)}</p>}
 {h.status==='answered'&&h.answered_mode&&<p className="agr-review__meta">{HANDOFF_MODE_WORDS[h.answered_mode][isAr?0:1]}{h.evidence_by?' · '+(isAr?h.evidence_by.name:h.evidence_by.name_en??h.evidence_by.name):''}{h.evidence_date?' · '+pmDay(h.evidence_date,language):''}</p>}
 {h.reason&&['withdrawn','refused'].includes(h.status)&&<p className="agr-review__text">{t('السبب','Reason')}: {storedText(h.reason,isAr)}</p>}
 {live&&!receiverLive&&<p className="pm-standard__note">{RECEIVER_OFF_WORDS[isAr?0:1]}{h.visible&&current&&!current.can.record_evidence?' '+EVIDENCE_BY_COLLEAGUE_WORDS[isAr?0:1]:''}</p>}
 {detail.error&&<RevealedFailureBanner placement="in-place" message={detail.error} attempt={1} onRetry={detail.retry}/>}
 {current&&(resume||live&&!receiverLive&&current.can.record_evidence)&&<Button tone="secondary" onClick={()=>onEvidence(resume&&draft.source?draft.source:current)}>{t('سجّل ما تم خارج التطبيق','Record what happened outside the app')}</Button>}
 {current&&current.events.length>0&&<div className="pm-standard__actions"><Button tone="quiet" aria-expanded={log} onClick={()=>setLog(open=>!open)}>{log?t('إخفاء السجل','Hide the history'):t('عرض السجل','Show the history')+' ('+current.events.length+')'}</Button></div>}
 {log&&current&&current.events.length>0&&<DataList<Row & {id:string}> rows={current.events.map((row,index)=>({...row,id:String(index)}))} columns={[{key:'at',label:t('الوقت','Time'),kind:'date',primary:true,phone:'title',render:row=>pmMoment(row.at,language)},{key:'action',label:t('التغيير','Change'),kind:'text',phone:'fact',value:row=>HANDOFF_EVENT_WORDS[String(row.action)]?.[isAr?0:1]??t('تغيير مسجّل','Recorded change')},{key:'by',label:t('بواسطة','By'),kind:'text',phone:'fact',value:row=>(row.by as Row)?.name??'—'}]}/>}
 </div>;
}
