/** Display snapshots and the existing maintenance UI's state rules. The original RPC remains authoritative. */
import type {RepairRouting,Row} from '@/lib/propertyManagement/api';
export type PmRepairCommand='triage'|'quote_add'|'quote_office'|'quote_owner'|'quote_emergency'|'quote_reject'|'schedule'|'photo_link'|'complete'|'close'|'reopen'|'cancel'|'bill_from_request'|'send_buying'|'send_cost'|'withdraw'|'warranty_open'|'warranty_answer'|'warranty_close'|'charge_tenant'|'finish';
export const PM_REPAIR_WORDS:Record<PmRepairCommand,[string,string]>={triage:['توزيع العمل والتكلفة','Assign work and cost'],quote_add:['عرض سعر','Quote'],quote_office:['اعتماد ضمن حد المكتب','Approve within the office’s limit'],quote_owner:['تسجيل موافقة المالك','Record the owner’s approval'],quote_emergency:['اعتماد طارئ','Emergency approval'],quote_reject:['رفض العرض','Reject the quote'],schedule:['جدولة','Schedule'],photo_link:['صورة بعد العمل','After photo'],complete:['تسجيل الإنجاز','Record completion'],close:['إغلاق الطلب','Close the repair'],reopen:['إعادة فتح','Reopen'],cancel:['إلغاء الطلب','Cancel the repair'],bill_from_request:['فاتورة المورد من العرض','Supplier bill from the quote'],send_buying:['إحالة للمشتريات','Send to Procurement'],send_cost:['إحالة التكلفة للمالية','Send the cost to Finance'],withdraw:['سحب الإحالة','Withdraw the handoff'],warranty_open:['فتح مطالبة ضمان','Open a warranty claim'],warranty_answer:['تسجيل رد الضامن','Record the warranty answer'],warranty_close:['إغلاق المطالبة بعد الإصلاح','Close the claim after repair'],charge_tenant:['تحميل المستأجر التكلفة','Charge the tenant'],finish:['إنهاء وفوترة','Finish and bill']};
export function pmRepairContext(row:Row,routing:RepairRouting|null){return JSON.stringify([row,routing]);}
/** Preserves the original MaintenancePage display arithmetic; it does not calculate or post a bill. */
export function pmRepairBills(row:Row){const bills=(row.bills??[]) as Row[],approved=((row.quotes??[]) as Row[]).find(q=>q.status==='approved'),open=bills.find(b=>b.status==='draft'||b.status==='posted'),billed=bills.filter(b=>b.status!=='cancelled').reduce((n,b)=>n+Number(b.amount??0),0);return {bills,approved,open,billed,left:approved?Number(approved.amount)-billed:0};}
export function pmRepairAvailable(kind:PmRepairCommand,row:Row,routing:RepairRouting|null,target?:string){
 const can=(row.can??{}) as Row,status=String(row.status),closed=['closed','cancelled'].includes(status),finished=['completed','closed','cancelled'].includes(status),{approved,open,left}=pmRepairBills(row),submitted=((row.quotes??[]) as Row[]).some(q=>q.status==='submitted'),pending=((row.quotes??[]) as Row[]).find(q=>q.status==='submitted'),claim=routing?.warranty.find(c=>c.id===target),claimLive=routing?.warranty.some(c=>['open','accepted'].includes(c.status));
 if(kind==='finish'){const steps=pmRepairFinishSteps(row,routing);return steps.complete||steps.close||steps.bill||steps.charge;}
 if(kind==='triage')return !!can.manage&&!closed;
 if(kind==='quote_add')return !!can.manage&&!finished;
 if(['quote_office','quote_owner','quote_emergency','quote_reject'].includes(kind))return !!can.manage&&!!can.approve&&!closed&&submitted&&(kind!=='quote_emergency'||row.urgency==='emergency')&&(kind!=='quote_office'||row.office_limit===undefined||Number(pending?.amount)<=Number(row.office_limit))&&(kind!=='quote_owner'||((row.owners??[]) as Row[]).length>0);
 if(kind==='schedule')return !!can.manage&&!finished;
 if(kind==='complete')return !!can.complete&&!finished&&!submitted;
 if(kind==='photo_link')return !!can.complete&&!finished;
 if(kind==='close')return !!can.manage&&status==='completed';
 if(kind==='reopen')return !!can.manage&&['completed','closed'].includes(status);
 if(kind==='cancel')return !!can.manage&&!finished&&!routing?.handoffs.some(h=>h.live&&(h.committed||h.status==='answered'&&h.answered_mode!=='manual'||['open','accepted'].includes(h.status)&&!routing.can.route));
 if(kind==='bill_from_request')return !!can.bill&&!!approved&&['owner','tenant'].includes(String(row.cost_bearer))&&!claimLive&&!open&&left>0&&status!=='cancelled';
 if(kind==='send_buying'||kind==='send_cost')return !!routing?.can.route&&routing.cost_bearer==='office'&&!!approved&&!closed&&!routing.handoffs.some(h=>h.live);
 if(kind==='withdraw')return !!routing?.can.route&&!!routing.handoffs.find(h=>h.id===target&&['open','accepted'].includes(h.status));
 if(kind==='warranty_open')return !!routing?.can.warranty&&routing.cost_bearer==='warranty'&&!claimLive&&!closed;
 if(kind==='warranty_answer')return !!routing?.can.warranty&&claim?.status==='open';
 if(kind==='warranty_close')return !!routing?.can.warranty&&claim?.status==='accepted';
 return !!routing?.can.charge&&routing.cost_bearer==='tenant'&&!routing.tenant_charge&&pmRepairBills(row).billed>0&&status!=='cancelled';
}
/** What "Finish and bill" can do on this repair for this reader: each part only under its own permission. */
export function pmRepairFinishSteps(row:Row,routing:RepairRouting|null){
 const can=(row.can??{}) as Row,status=String(row.status),submitted=((row.quotes??[]) as Row[]).some(q=>q.status==='submitted'),{approved,open,left,billed}=pmRepairBills(row),claimLive=!!routing?.warranty.some(c=>['open','accepted'].includes(c.status)),bearer=String(row.cost_bearer??'');
 const complete=!!can.complete&&!['completed','closed','cancelled'].includes(status)&&!submitted;
 const close=!!can.manage&&(complete||status==='completed');
 const bill=!!can.bill&&!!approved&&['owner','tenant'].includes(bearer)&&!claimLive&&!open&&left>0&&status!=='cancelled'&&(complete||['completed','closed'].includes(status));
 const charge=!!routing?.can.charge&&bearer==='tenant'&&!routing.tenant_charge&&status!=='cancelled'&&(bill||billed>0)&&(complete||['completed','closed'].includes(status));
 return {complete,close,bill,charge,left,approved,billed};
}

