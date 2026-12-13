/** Current read-only repair facts; secret approval fields are never assembled outside the original DTO. */
import { withRiyal } from '@/components/ui/standard/format';
import type {Row} from '@/lib/propertyManagement/api';
import {QUOTE_ROUTE,REQUEST_STATUS,STATUS,URGENCY,word} from '@/lib/propertyManagement/labels';
import {plainAmount as amount} from './repairs/amount';
import {DataList} from '@/components/ui/standard/DataList';
import {StatusChip} from '@/components/ui/standard/Chips';
import {EmptyLine} from '@/components/ui/standard/EmptyLine';
import {PmCard,pmMoment,usePmText} from './standardPm';
import {PmLink,pmLinks} from './repairs/links';
import {useCanAccessPage} from '@/hooks/usePermission';
import {useReturnHref} from './lease/returnTo';
/** Every fact of the repair in one card, for the tasks opened from it. */
export function PmRepairFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText(),assignee=row.assignee as Row|null,contractor=row.contractor as Row|null,canUnit=useCanAccessPage('pm_properties'),canBuilding=useCanAccessPage('pm_building'),buildingId=row.place_building_id??row.building_id;
 return <PmCard title={String(row.title??t('طلب صيانة','Repair request'))}><p>{word(REQUEST_STATUS,String(row.status),isAr)} · {word(URGENCY,String(row.urgency),isAr)}</p><p className="pm-standard__text">{row.unit||row.building?<>{!!row.unit&&<PmLink href={row.pm_unit_id?pmLinks.unit(String(row.pm_unit_id)):null} allowed={canUnit}>{String(row.unit)}</PmLink>}{!!row.unit&&!!row.building&&' · '}{!!row.building&&<PmLink href={buildingId?canBuilding?pmLinks.building(String(buildingId)):pmLinks.buildingUnits(String(buildingId)):null} allowed={canUnit}>{String(row.building)}</PmLink>}</>:'—'}</p>{!!row.description&&<p className="pm-standard__text">{String(row.description)}</p>}<dl><dt>{t('المكلّف','Assigned to')}</dt><dd>{String((isAr?assignee?.name:assignee?.name_en??assignee?.name)??'—')}</dd><dt>{t('المقاول','Contractor')}</dt><dd>{contractor?.name?<PmLink href={contractor.id?pmLinks.contractor(String(contractor.id)):null}>{String(contractor.name)}</PmLink>:'—'}</dd><dt>{t('يمنع التأجير','Blocks letting')}</dt><dd>{row.blocks_letting?t('نعم','Yes'):t('لا','No')}</dd>{!!row.scheduled_for&&<><dt>{t('موعد العمل','Work scheduled for')}</dt><dd>{pmMoment(row.scheduled_for,language)}</dd></>}{!!row.completed_at&&<><dt>{t('الإنجاز','Completion')}</dt><dd>{pmMoment(row.completed_at,language)}</dd></>}</dl>{!!row.completion_note&&<p className="pm-standard__text">{String(row.completion_note)}</p>}{!!row.cancel_reason&&<p className="pm-standard__text">{String(row.cancel_reason)}</p>}{!!row.reopened&&<p>{t('عدد مرات إعادة الفتح','Times reopened')}: <bdi>{String(row.reopened)}</bdi></p>}</PmCard>;
}
/** The repair's unit and building as links, said once in the record's head row (P13.S2). */
export function PmRepairPlace({row}:{row:Row}){
 const canUnit=useCanAccessPage('pm_properties'),canBuilding=useCanAccessPage('pm_building'),buildingId=row.place_building_id??row.building_id;
 return row.unit||row.building?<>{!!row.unit&&<PmLink href={row.pm_unit_id?pmLinks.unit(String(row.pm_unit_id)):null} allowed={canUnit}>{String(row.unit)}</PmLink>}{!!row.unit&&!!row.building&&' · '}{!!row.building&&<PmLink href={buildingId?canBuilding?pmLinks.building(String(buildingId)):pmLinks.buildingUnits(String(buildingId)):null} allowed={canUnit}>{String(row.building)}</PmLink>}</>:<>—</>;
}
/** The record's request card; its name is the page title. */
export function PmRepairRequestFacts({row}:{row:Row}){
 const {t,language}=usePmText(),assignee=row.assignee as Row|null,contractor=row.contractor as Row|null,isAr=language==='ar';
 // The record status stays (it tells completed from closed, which the stage does not); the urgency is a header tag,
 // so the card shows it only on a phone, whose header shows one tag (P13.S1.1, S2, S9).
 return <PmCard title={t('الطلب','The request')}>{!!row.description&&<p className="pm-standard__text">{String(row.description)}</p>}<dl className="pm-repair-record__facts"><div><dt>{t('حالة الطلب','Request status')}</dt><dd>{word(REQUEST_STATUS,String(row.status),isAr)}</dd></div><div className="pm-repair-record__phone-only"><dt>{t('الأولوية','Urgency')}</dt><dd>{word(URGENCY,String(row.urgency),isAr)}</dd></div><div><dt>{t('المكان','Place')}</dt><dd className="pm-repair-record__place"><PmRepairPlace row={row}/></dd></div><div><dt>{t('المكلّف','Assigned to')}</dt><dd>{String((isAr?assignee?.name:assignee?.name_en??assignee?.name)??'—')}</dd></div><div><dt>{t('المقاول','Contractor')}</dt><dd>{contractor?.name?<PmLink href={contractor.id?pmLinks.contractor(String(contractor.id)):null}>{String(contractor.name)}</PmLink>:'—'}</dd></div><div><dt>{t('يمنع التأجير','Blocks letting')}</dt><dd>{row.blocks_letting?t('نعم','Yes'):t('لا','No')}</dd></div>{!!row.scheduled_for&&<div><dt>{t('موعد العمل','Work scheduled for')}</dt><dd>{pmMoment(row.scheduled_for,language)}</dd></div>}{!!row.completed_at&&<div><dt>{t('الإنجاز','Completion')}</dt><dd>{pmMoment(row.completed_at,language)}</dd></div>}{!!row.reopened&&<div><dt>{t('عدد مرات إعادة الفتح','Times reopened')}</dt><dd><bdi>{String(row.reopened)}</bdi></dd></div>}</dl>{!!row.completion_note&&<p className="pm-standard__text">{String(row.completion_note)}</p>}{!!row.cancel_reason&&<p className="pm-standard__text">{String(row.cancel_reason)}</p>}</PmCard>;
}
/** RV-1 (P13.K1): the quote versions in the main column, under the approval they decide on: one line per version and its scope. */
export function PmRepairQuotes({row}:{row:Row}){
 const {t,isAr}=usePmText(),quotes=(row.quotes??[]) as Row[];
 return <PmCard title={t('نسخ عروض الأسعار','Quote versions')}>{quotes.length?quotes.map(q=><section className="pm-standard__form" key={String(q.id)}><h3>{t('النسخة','Version')} <bdi>{String(q.version_no)}</bdi> · <bdi>{amount(q.amount)===undefined?'—':withRiyal(amount(q.amount)!,isAr?'ar':'en')}</bdi> <StatusChip tone={q.status==='approved'?'success':q.status==='submitted'?'sand':'quiet'}>{word(STATUS,String(q.status),isAr)}</StatusChip></h3><p className="pm-standard__text">{String(q.scope??'—')}</p></section>):<EmptyLine message={t('لا عروض أسعار في القراءة الحالية.','No quotes in the current read.')}/>}</PmCard>;
}
/** RV-1: who approved each version, how and when, in the side column: one compact line per version, then any evidence or reason. */
export function PmRepairQuoteApprovals({row}:{row:Row}){
 const {t,isAr,language}=usePmText(),person=(value:unknown)=>typeof value==='string'?value:value&&typeof value==='object'?String((isAr?(value as Row).name:(value as Row).name_en??(value as Row).name)??'—'):'—';
 const quotes=((row.quotes??[]) as Row[]).filter(q=>q.approval_route||q.approver||q.owner||q.approved_at||q.approval_evidence||q.decision_reason);
 if(!quotes.length)return null;
 return <PmCard title={t('اعتماد العروض','Quote approvals')}>{quotes.map(q=><section className="pm-standard__form" key={String(q.id)}><p>{t('النسخة','Version')} <bdi>{String(q.version_no)}</bdi>{[q.approval_route?word(QUOTE_ROUTE,String(q.approval_route),isAr):'',q.approver?t('بواسطة ','by ')+person(q.approver):'',q.owner?t('المالك ','owner ')+String(q.owner):'',q.approved_at?pmMoment(q.approved_at,language):''].filter(Boolean).map((part,index)=><span key={index}> · {part}</span>)}</p>{!!q.approval_evidence&&<p className="pm-standard__text">{String(q.approval_evidence)}</p>}{!!q.decision_reason&&<p className="pm-standard__text">{String(q.decision_reason)}</p>}</section>)}</PmCard>;
}
export function PmRepairBillFacts({row}:{row:Row}){
 const {t,isAr}=usePmText(),canFinance=useCanAccessPage('pm_finance'),returnHref=useReturnHref();if(row.bills===null||row.bills===undefined)return null;
 const bills=(row.bills??[]) as Row[];
 // P13.S4.5: an empty card is one quiet line, not an empty-state block.
 if(bills.length===0)return <PmCard title={t('فواتير المورد على الطلب','Supplier bills on this repair')}><EmptyLine message={t('لا فواتير في القراءة الحالية.','No bills in the current read.')}/></PmCard>;
 return <PmCard title={t('فواتير المورد على الطلب','Supplier bills on this repair')}><DataList<Row&{id:string}> rows={((row.bills??[]) as Row[]).map(b=>({...b,id:String(b.id)}))} getHref={canFinance?b=>returnHref(pmLinks.bill(b.id)):undefined} empty={{text:t('لا فواتير في القراءة الحالية.','No bills in the current read.')}} columns={[{key:'bill_date',label:t('تاريخ الفاتورة','Bill date'),kind:'date',primary:true,phone:'title'},{key:'amount',label:t('المبلغ (ر.س)','Amount (SAR)'),kind:'money',phone:'number',render:b=><bdi>{amount(b.amount)??'—'}</bdi>},{key:'paid',label:t('مدفوع (ر.س)','Paid (SAR)'),kind:'money',phone:'fact',render:b=><bdi>{amount(b.paid)??'—'}</bdi>},{key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:b=>({label:word(STATUS,String(b.status),isAr),tone:b.status==='paid'?'success':'quiet'})}]}/></PmCard>;
}
