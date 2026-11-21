/** UI snapshots and public receipt comparisons only. Original ledger/fee/VAT/schedule calculations stay in the RPCs. */
import type {Row} from '@/lib/propertyManagement/api';
import {pmScaled} from './agreementDesign';
import {pmRecordReadLost} from './designScope';
export const rentReadLost=(reason:unknown)=>pmRecordReadLost(reason)||/\brent_off\b/.test(String(reason));
export function rentLease(data:Row,lease:string){return ((data.leases??[]) as Row[]).find(row=>row.id===lease)??null;}
export function rentSource(data:Row,lease:string){return JSON.stringify([rentLease(data,lease),data.dues,data.receipts,data.promises,data.disputes,data.can]);}
export function rentReceiptSource(row:Row){return JSON.stringify([row.id,row.amount,row.received_on,row.method,row.reference,row.status,row.recorded_by,row.decided_by,row.fee,row.evidence,row.decision_reason]);}
/** This cannot prove the opaque request_id/external_key: those fields are deliberately absent from the original public DTO. */
export function matchingPublicReceipt(row:Row,body:Row,actor:string){
 return (row.recorded_by as Row|null)?.id===actor&&pmScaled(String(row.amount??''),2)===pmScaled(String(body.amount??''),2)&&String(row.received_on).slice(0,10)===body.received_on&&row.method===body.method&&String(row.reference??'')===String(body.reference??'').trim()&&row.source==='manual'&&Number(row.evidence)===((body.evidence??[]) as string[]).length;
}
export function depositSource(row:Row){return JSON.stringify([row.id,row.lease_id,row.held,row.refund,row.deductions,row.status,row.proposed_by,row.approved_by,row.approved_at,row.dispute_reason,row.cancel_reason,row.settled_by,row.settled_on,row.reference]);}
