/** Property-finance view snapshots only. Ledger, ownership splits and issued statements remain original RPC values. */
import type {Row} from '@/lib/propertyManagement/api';
import {pmRecordReadLost} from './designScope';
export const pmFinanceReadLost=(reason:unknown)=>pmRecordReadLost(reason)||/\brent_off\b/.test(String(reason));
export function pmFinanceRow(data:Row,group:'owners'|'bills'|'settlements'|'openings'|'periods',id:string){return ((data[group]??[]) as Row[]).find(row=>String(group==='periods'?row.period:row.id)===id)??null;}
export function pmFinanceSnapshot(data:Row){return JSON.stringify([data.balances,data.owners,data.bills,data.settlements,data.openings,data.periods,data.can]);}
export function pmFinanceTargetSnapshot(data:Row,group:'owners'|'bills'|'settlements'|'openings'|'periods',id:string){return JSON.stringify([pmFinanceRow(data,group,id),data.can]);}
/** The bill reader has a 90-day window for closed bills: absence never confirms a command. */
export function pmFinanceHistoryNew(events:Row[],before:Set<unknown>|null,actor:string,action:string){return before?events.filter(event=>!before.has(event.id)&&(event.actor as Row|null)?.id===actor&&event.action===action):[];}
/** Owner-statement totals and lines are a server snapshot. Do not recompute or round them in the view. */
export const PM_STATEMENT_FIELDS=[['opening','الرصيد الافتتاحي','Opening'],['rent_accrued','إيجار مستحق','Rent due'],['collected_direct_by_owner','استلمه المالك مباشرة','Received by the owner'],['fees','الأتعاب','Fees'],['expenses','المصروفات','Expenses'],['deposit_deductions','خصومات التأمين','Deposit deductions'],['settlements','المدفوع للمالك','Paid to the owner'],['other','أخرى','Other'],['closing','الرصيد الختامي','Closing']] as const;
