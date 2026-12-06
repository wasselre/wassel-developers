/**
 * Where an owner payment and a month close stand, from the server's reads only. These decide which section is current
 * and why an action is greyed (owner rule 3, P1.5); the database refuses the same things on its own.
 */
import type {Row} from '@/lib/propertyManagement/api';
import {pmScaled} from '../agreementDesign';

type Pair=[string,string];
const halalas=(value:unknown)=>value===null||value===undefined||value===''?null:pmScaled(String(value),2);
const text=(value:bigint)=>{const sign=value<0n?'-':'',abs=value<0n?-value:value;return sign+String(abs/100n)+'.'+String(abs%100n).padStart(2,'0');};

/** 0 statement, 1 propose, 2 approve and record, 3 done. A cancelled payment leaves the statement open for a new one. */
export function ownerPaymentStage(flow:Row):number{
 const live=liveSettlement(flow);
 if(!live)return 1;
 return live.status==='recorded'?3:2;
}
export function liveSettlement(flow:Row):Row|null{const s=flow.settlement as Row|null;return s&&s.status!=='cancelled'?s:null;}

/**
 * What the proposal starts with: the issued statement's closing balance, lowered to what can be paid now when that is
 * less (rent not collected yet, the agreement's reserve, payments already waiting), with the reason shown.
 */
export function proposalStart(flow:Row):{amount:string;capped:boolean}{
 const closing=halalas((flow.statement as Row|null)?.closing),available=halalas((flow.position as Row|null)?.available);
 if(closing===null||closing<=0n)return {amount:'',capped:false};
 if(available!==null&&available<closing)return {amount:available>0n?text(available):'',capped:true};
 return {amount:text(closing),capped:false};
}

/** Why the proposal cannot be made now; undefined when it can. */
export function proposeBlocked(flow:Row):Pair|undefined{
 const can=(flow.can??{}) as Row,statement=flow.statement as Row|null,closing=halalas(statement?.closing),available=halalas((flow.position as Row|null)?.available);
 if(!statement)return ['هذه الدفعة اقتُرحت دون كشف حساب. اقترح دفعة جديدة من كشف صادر.','This payment was proposed without a statement. Propose a new one from an issued statement.'];
 if(!can.settle)return ['يقترح الدفعة من لديه صلاحية اقتراح دفعات الملاك.','Someone with the permission to propose owner payments proposes it.'];
 if(closing===null||closing<=0n)return ['لا رصيد مستحق للمالك في هذا الكشف.','Nothing is owed to the owner on this statement.'];
 if(available===null||available<=0n)return ['لا يمكن الدفع للمالك الآن: إيجار لم يُحصّل بعد، أو احتياطي الاتفاقية، أو دفعات تنتظر.','Nothing can be paid to the owner now: rent not collected yet, the agreement reserve, or payments already waiting.'];
 return undefined;
}

/** The typed amount against the statement and what can be paid now; undefined when it is acceptable. */
export function proposalAmountProblem(flow:Row,raw:string):Pair|undefined{
 const amount=halalas(raw),closing=halalas((flow.statement as Row|null)?.closing),available=halalas((flow.position as Row|null)?.available);
 if(amount===null||amount<=0n)return ['اكتب مبلغاً موجباً بالريال بدقة هللة.','Write a positive SAR amount with halala precision.'];
 if(closing!==null&&amount>closing)return ['المبلغ أكبر من الرصيد الختامي للكشف.','The amount is more than the statement’s closing balance.'];
 if(available!==null&&amount>available)return ['المبلغ أكبر مما يمكن دفعه للمالك الآن.','The amount is more than can be paid to the owner now.'];
 return undefined;
}

/**
 * What can be paid to the owner now for this waiting payment, as approve_record checks it: the position's parts with
 * this payment taken out of the waiting total (the position's own "available" stops at 0). Null when nothing waits.
 */
export function payableForThis(flow:Row):string|null{
 const live=liveSettlement(flow),position=(flow.position??{}) as Row;
 if(!live||!['proposed','approved'].includes(String(live.status)))return null;
 const parts=[position.payable,position.uncollected,position.reserve,position.settlements_pending,live.amount].map(halalas);
 if(parts.some(value=>value===null))return null;
 const [payable,uncollected,reserve,pending,amount]=parts as [bigint,bigint,bigint,bigint,bigint];
 return text(payable-uncollected-reserve-(pending-amount));
}

/** Why this person cannot approve and record now; undefined when they can. */
export function approveBlocked(flow:Row,actor:string|null):Pair|undefined{
 const can=(flow.can??{}) as Row,live=liveSettlement(flow);
 if(!live||!['proposed','approved'].includes(String(live.status)))return ['ينتظر اقتراح الدفعة.','Waits for the payment to be proposed.'];
 if(!can.settle_approve)return ['يعتمدها ويسجل تحويلها من لديه صلاحية اعتماد دفعات الملاك.','Someone with the permission to approve owner payments approves it and records the transfer.'];
 if(live.proposed_by===actor&&!can.system_owner)return ['يعتمد شخص آخر الدفعة التي اقترحتها ويسجل تحويلها.','Someone else approves the payment you proposed and records its transfer.'];
 const payable=halalas(payableForThis(flow)),amount=halalas(live.amount);
 if(payable!==null&&amount!==null&&amount>payable)return ['المبلغ أكبر مما يمكن دفعه للمالك الآن. ألغِ الاقتراح واقترح مبلغاً أقل.','The amount is more than can be paid to the owner now. Cancel the proposal and propose a lower amount.'];
 return undefined;
}

/** Who may cancel a payment not yet recorded: the proposer's or the approver's permission. */
export function cancelAllowed(flow:Row){return !cancelBlocked(flow);}

/** Why the proposal cannot be cancelled now; undefined when it can. The button stays in view (owner rule 3). */
export function cancelBlocked(flow:Row):Pair|undefined{
 const can=(flow.can??{}) as Row,live=liveSettlement(flow);
 if(!live)return ['لا اقتراح قائم لإلغائه.','There is no proposal to cancel.'];
 if(!['proposed','approved'].includes(String(live.status)))return ['سُجّل التحويل؛ لا تُلغى دفعة مسجلة.','The transfer is recorded; a recorded payment is not cancelled.'];
 if(!can.settle&&!can.settle_approve)return ['يلغي الاقتراح من لديه صلاحية اقتراح دفعات الملاك أو اعتمادها.','Someone with the permission to propose or approve owner payments cancels it.'];
 return undefined;
}

/** 0 book due rent, 1 reconciliation, 2 close, 3 closed. */
export function monthCloseStage(month:Row):number{
 if(month.status==='closed')return 3;
 if(Number((month.unbooked as Row|null)?.count??0)>0)return 0;
 if(!(month.reconcile as Row|null)?.ok)return 1;
 return 2;
}

/** Why booking the due rent cannot run now; undefined when it can. */
export function bookBlocked(month:Row):Pair|undefined{
 if(month.status==='closed')return ['الشهر مقفل. أعد فتحه بسبب محفوظ قبل أي قيد.','The month is closed. Reopen it with a recorded reason before any posting.'];
 if(!(month.can as Row|null)?.manage)return ['يقيد الإيجار المستحق من لديه صلاحية إدارة المالية.','Someone with the permission to manage finance books the due rent.'];
 if(Number((month.unbooked as Row|null)?.count??0)===0)return ['كل ما حلّ من الإيجار مقيد؛ لا شيء ينتظر القيد.','All rent that has fallen due is booked; nothing waits to be booked.'];
 return undefined;
}

/** Why the month cannot close now, in the order period_close checks it; undefined when it can. */
export function closeBlocked(month:Row):Pair|undefined{
 if(month.status==='closed')return ['الشهر مقفل.','The month is closed.'];
 if(!(month.can as Row|null)?.manage)return ['يقفل الشهر من لديه صلاحية إدارة المالية.','Someone with the permission to manage finance closes the month.'];
 if(!month.over)return ['يُقفل الشهر بعد انتهائه.','A month closes after it ends.'];
 if(Number((month.unbooked as Row|null)?.count??0)>0)return ['قيّد الإيجار المستحق أولاً (القسم 1).','Book the due rent first (section 1).'];
 if(!(month.reconcile as Row|null)?.ok)return ['المطابقة بها فروقات. عالجها أولاً (القسم 2).','The reconciliation has differences. Resolve them first (section 2).'];
 return undefined;
}

/** Why the month cannot be reopened now; undefined when it can. The button stays in view (owner rule 3). */
export function reopenBlocked(month:Row):Pair|undefined{
 if(month.status!=='closed')return ['الشهر مفتوح.','The month is open.'];
 if(!(month.can as Row|null)?.manage)return ['يعيد فتح الشهر من لديه صلاحية إدارة المالية.','Someone with the permission to manage finance reopens the month.'];
 return undefined;
}

/** The day booking runs up to: the month's last day, or today while the month has not ended (accrue_dues refuses the future). */
export function bookUntil(month:Row):string{const to=String(month.to??''),today=String(month.today??'');return today&&to>today?today:to;}
