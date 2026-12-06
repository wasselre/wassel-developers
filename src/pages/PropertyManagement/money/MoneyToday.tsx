/**
 * Daily money on Today (change 9, docs/pm-daily-money.md): four money figures, then one card per kind of money work with
 * one button each. Read only: app_pm_today_money sends and recalculates nothing; each part comes back only for its own
 * permission key (the browser only hides what the person cannot use). An empty card stays with "Nothing right now".
 */
import type {ReactNode} from 'react';
import {Link} from 'react-router-dom';
import type {Row} from '@/lib/propertyManagement/api';
import {useHas} from '@/lib/access/useAccess';
import {StatusChip} from '@/components/ui/standard/Chips';
import {Num} from '@/components/ui/standard/Num';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {ScreenState} from '@/components/ui/standard/States';
import {money} from '@/components/ui/standard/format';
import {usePmLoad} from '../parts';
import {PmCard,pmDay,pmMoment,usePmText} from '../standardPm';
import {PmLink,leaseRentHref,rentStatusHref,settlementHref,settlementsHref,tenantHref,unitHref} from './links';
import './money.css';

const amount=(value:unknown)=>Number(value??0)||0;
function CardButton({to,label}:{to:string;label:string}){return <Link className="standard-button standard-button--secondary" to={to}><span className="standard-button__content"><span>{label}</span></span></Link>;}
function Count({value}:{value:number}){return <StatusChip tone={value?'sand':'quiet'}><Num>{value}</Num></StatusChip>;}
function Nothing(){const {t}=usePmText();return <p className="pm-standard__note">{t('لا شيء الآن.','Nothing right now.')}</p>;}

export function MoneyFigures({money:m}:{money:Row}){
 const {t,language}=usePmText(),due=amount(m.due_month),collected=amount(m.collected_month),percent=due>0?Math.round(collected/due*100):null,payable=m.payable_owners;
 return <dl className="pm-money__figures" aria-label={t('أرقام المال','Money figures')}>
  <div className="pm-money__figure"><dt>{t('مستحق هذا الشهر','Due this month')}</dt><dd><Num>{money(due,language)}</Num></dd></div>
  <div className="pm-money__figure"><dt>{t('المحصّل هذا الشهر','Collected this month')}</dt><dd><Num>{money(collected,language)}</Num></dd>{percent!==null&&<p className="pm-money__figure-note"><Num>{percent+'%'}</Num></p>}</div>
  <div className="pm-money__figure"><dt>{t('متأخر','Late')}</dt><dd className={amount(m.late_total)?'pm-money__late':undefined}><Num>{money(amount(m.late_total),language)}</Num></dd><p className="pm-money__figure-note">{t('عقود متأخرة','Leases late')}: <Num>{amount(m.late_leases)}</Num></p></div>
  {payable!==null&&payable!==undefined&&<div className="pm-money__figure"><dt>{t('مستحق للملاك','Payable to owners')}</dt><dd><Num>{money(amount(payable),language)}</Num></dd></div>}
 </dl>;
}

export function LateRentCard({part}:{part:Row}){
 const {t,language}=usePmText(),rows=(part.rows??[]) as Row[],count=amount(part.count);
 return <PmCard title={t('إيجار متأخر','Late rent')} actions={<span className="pm-standard__top-tools"><Count value={count}/><CardButton to={rentStatusHref('late')} label={t('حصّل الآن','Collect now')}/></span>}>
  {count?<ul className="pm-money__lines">{rows.map(row=>{const tenant=row.tenant as Row|null,unit=row.unit as Row|null;return <li key={String(row.lease_id)} className="pm-money__line">
   <PmLink to={tenant?.id?tenantHref(String(tenant.id)):null}>{String(tenant?.name??'—')}</PmLink><span aria-hidden="true">·</span>
   <PmLink to={unit?.id?unitHref(String(unit.id)):null}>{String(unit?.label??'—')}</PmLink><span aria-hidden="true">·</span>
   <PmLink to={leaseRentHref(String(row.lease_id))}><span className="pm-money__late"><Num>{money(amount(row.overdue),language)}</Num></span></PmLink>
   <span>{t('منذ','since')} {pmDay(row.since,language)}</span>{row.partial?<StatusChip tone="sand">{t('مدفوع جزئياً','Partly paid')}</StatusChip>:null}
  </li>;})}{count>rows.length&&<li className="pm-standard__note">{t('وغيرها في التحصيل.','More in Collections.')}</li>}</ul>:<Nothing/>}
 </PmCard>;
}

export function ReceiptsCard({part}:{part:Row}){
 const {t,language}=usePmText(),count=amount(part.count);
 return <PmCard title={t('مقبوضات بانتظار التحقق','Payments awaiting verification')} actions={<span className="pm-standard__top-tools"><Count value={count}/><CardButton to={rentStatusHref('pending')} label={t('تحقّق الآن','Verify now')}/></span>}>
  {count?<p className="pm-money__line"><Num>{money(amount(part.total),language)}</Num><span aria-hidden="true">·</span><span>{t('أقدمها سُجّل','Oldest recorded')} {pmMoment(part.oldest_recorded_at,language)}</span></p>:<Nothing/>}
 </PmCard>;
}

const PAYOUT_STATUS:Record<string,[string,string]>={proposed:['مقترحة · بانتظار الاعتماد','Proposed · awaiting approval'],approved:['معتمدة · بانتظار التسجيل','Approved · awaiting recording']};
export function PayoutsCard({part}:{part:Row}){
 const {t,language}=usePmText(),rows=(part.rows??[]) as Row[],count=amount(part.count);
 return <PmCard title={t('دفعات الملاك','Owner payouts')} actions={<span className="pm-standard__top-tools"><Count value={count}/><CardButton to={settlementsHref} label={t('افتح التسويات','Open payouts')}/></span>}>
  {count?<ul className="pm-money__lines">{rows.map(row=>{const owner=row.owner as Row|null,status=PAYOUT_STATUS[String(row.status)];return <li key={String(row.id)} className="pm-money__line">
   <PmLink to={settlementHref(String(row.id))}>{String(owner?.name??'—')}</PmLink><span aria-hidden="true">·</span><Num>{money(amount(row.amount),language)}</Num><span aria-hidden="true">·</span><span>{status?t(...status):String(row.status)}</span>
  </li>;})}</ul>:<Nothing/>}
 </PmCard>;
}

/**
 * The money part of Today, before the rest of the feed. `repairs` is Today's existing repairs card, placed between the
 * money work and the owner payouts as the prototype orders them. Its own read failing never breaks the rest of Today.
 */
export function MoneyToday({repairs,reloadKey}:{repairs:ReactNode;reloadKey:number}){
 const {t}=usePmText(),seesMoney=useHas('property','pm.today.money'),seesLate=useHas('property','pm.today.late_rent'),seesReceipts=useHas('property','pm.today.receipts'),seesPayouts=useHas('property','pm.today.payouts'),any=seesMoney||seesLate||seesReceipts||seesPayouts;
 const read=usePmLoad(api=>any?api.todayMoney():Promise.resolve(null),[any,reloadKey]),d=read.data;
 if(!any)return <>{repairs}</>;
 if(!d)return <><ScreenState status={read.error?'failed':'loading'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>{null}</ScreenState>{repairs}</>;
 if(!d.rent_enabled)return <>{repairs}</>;
 const part=(key:string)=>(d[key]??null) as Row|null,m=part('money'),late=part('late_rent'),receipts=part('receipts'),payouts=part('payouts');
 return <>
  {read.error&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  {seesMoney&&m&&<MoneyFigures money={m}/>}
  {seesLate&&late&&<LateRentCard part={late}/>}
  {seesReceipts&&receipts&&<ReceiptsCard part={receipts}/>}
  {repairs}
  {seesPayouts&&payouts&&<PayoutsCard part={payouts}/>}
 </>;
}
