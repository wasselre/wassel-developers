/**
 * A reconciliation check's differences, each named and opening its own record so the person can correct it and come
 * back to check again (findings UI-R1-03, BW-R1-04; design rule W5: no ids on screen). The names come from the
 * server's app_private.pm_reconcile_named(); an unnamed difference says so instead of showing an id.
 */
import type {Row} from '@/lib/propertyManagement/api';
import {sar} from '@/lib/commerce/format';
import {DataList} from '@/components/ui/standard/DataList';
import {pmDay,usePmText} from '../standardPm';
import {PmLink} from '../repairs/links';
import {rentLeaseHref} from '../lease/links';

const q=(value:unknown)=>encodeURIComponent(String(value??''));
const financeRecord=(view:string,id:unknown)=>`/property-management/finance?pm-finance-view=${view}&pm-finance-x-record=${q(id)}`;

/** Where a difference opens: a lease's rent account, a receipt on it, or the bill or journal in Finance. */
export function reconcileIssueHref(issue:Row):string|null{
 if(!issue.id)return null;
 if(issue.kind==='lease')return rentLeaseHref(String(issue.id));
 if(issue.kind==='receipt'&&issue.lease_id)return rentLeaseHref(String(issue.lease_id),String(issue.id));
 if(issue.kind==='bill')return financeRecord('bills',issue.id);
 if(issue.kind==='journal')return financeRecord('journals',issue.id);
 return null;
}

export function ReconcileIssues({check,exceptions}:{check:string;exceptions:unknown}){
 const {t,isAr,language}=usePmText();
 const name=(issue:Row)=>{
  const join=(...parts:unknown[])=>parts.filter(part=>part!==null&&part!==undefined&&part!=='').map(String).join(' · ');
  if(issue.kind==='lease')return join(t('عقد','Lease')+' '+String(issue.number??''),issue.unit);
  if(issue.kind==='receipt')return join(t('مقبوض','Receipt')+' '+pmDay(issue.on,language),sar(issue.amount,isAr),issue.number?t('عقد','Lease')+' '+String(issue.number):'',issue.unit);
  if(issue.kind==='bill')return join(t('فاتورة','Bill')+' '+String(issue.number||issue.memo||''),issue.supplier,pmDay(issue.on,language));
  if(issue.kind==='journal')return join(t('قيد','Journal')+' '+pmDay(issue.on,language),issue.memo);
  return t('سجل لم تُقرأ تفاصيله','A record whose details were not read');
 };
 const rows=((Array.isArray(exceptions)?exceptions:exceptions?[exceptions]:[]) as unknown[]).map((value,index)=>{const issue=(value&&typeof value==='object'?value:{}) as Row;return {...issue,id:String(index),record:name(issue),href:reconcileIssueHref(issue)};});
 return <DataList<Row&{id:string}> rows={rows} empty={{text:t('لا استثناءات في هذه القراءة.','There are no exceptions in this read.')}} columns={[
  {key:'record',label:t('السجل الذي يخصه الفرق','Affected record'),kind:'text',primary:true,phone:'title',render:row=><PmLink href={row.href as string|null}>{String(row.record)}</PmLink>},
  ...(check==='tenant_ledger'?[{key:'ledger',label:t('رصيد الدفتر','Ledger balance'),kind:'money' as const,phone:'number' as const},{key:'dues',label:t('رصيد الاستحقاقات','Dues balance'),kind:'money' as const,phone:'fact' as const}]:[])]}/>;
}
