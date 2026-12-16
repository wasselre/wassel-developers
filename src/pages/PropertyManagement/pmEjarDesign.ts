/** Original manual Ejar ledger actions. The browser never sends anything to Ejar. */
import type {Row} from '@/lib/propertyManagement/api';
export type PmEjarCommand='start'|'submitted'|'checked'|'unknown'|'confirmed'|'refused'|'capability';
export const PM_EJAR_WORDS:Record<PmEjarCommand,[string,string]>={start:['خطوة جديدة','New step'],submitted:['أُرسل في إيجار','Submitted on Ejar'],checked:['فحصته الآن ولم يتغير','Checked now, no change'],unknown:['النتيجة غير معروفة','Outcome unknown'],confirmed:['موثّق في إيجار','Confirmed on Ejar'],refused:['مرفوض','Refused'],capability:['تحديث ما يدعمه إيجار','Update what Ejar supports']};
export function pmEjarAvailable(kind:PmEjarCommand,data:Row,target?:string){const can=(data.can??{}) as Row;if(kind==='capability')return !!can.settings&&((data.capabilities??[]) as Row[]).some(row=>row.operation===target);if(!can.record)return false;if(kind==='start')return true;const row=((data.operations??[]) as Row[]).find(row=>row.id===target);if(!row)return false;const state=String(row.state);return kind==='submitted'?state==='requested':kind==='checked'?['awaiting_parties','unknown'].includes(state):kind==='unknown'?['requested','awaiting_parties'].includes(state):!['confirmed','refused','failed'].includes(state);}
/** The steps a person may record by hand. Renew, amend and terminate are never in Ejar's API, so they stay in every mode;
 * registering by hand is not offered in connected mode once the office is linked (send the lease instead; plan A9). */
export function pmEjarOperations(data:Row,all:string[]){return all.filter(op=>!pmEjarOperationBlocked(data,op));}
/** Registering by hand stays listed but greyed in connected mode for a linked office (owner UI rule 3), with this reason. */
export const PM_EJAR_REGISTER_BY_SEND:[string,string]=['المكتب مرتبط بإيجار: أرسل العقد من وصل.','The office is linked to Ejar: send the lease from Wassel.'];
export function pmEjarOperationBlocked(data:Row,op:string){return op==='register_contract'&&data.mode!=='manual'&&!!data.office_linked;}
/** Registering by hand a lease whose send to Ejar waits for the parties: allowed, with a warning that it may be registered twice. */
export function pmEjarSendWaiting(data:Row,lease:string,operation:string){return operation==='register_contract'&&!!lease&&((data.sends_waiting??[]) as unknown[]).includes(lease);}
export function pmEjarContext(kind:PmEjarCommand,data:Row,target?:string){return JSON.stringify([data.mode,data.can,kind==='start'?null:(((kind==='capability'?data.capabilities:data.operations)??[]) as Row[]).find((row:Row)=>kind==='capability'?row.operation===target:row.id===target)]);}
export function pmEjarEventKey(row:Row){return JSON.stringify([row.at,row.actor,row.from,row.to,row.details]);}
