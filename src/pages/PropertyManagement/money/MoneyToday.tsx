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
import {leaseOverdue as leaseOverdueAmount} from './rentViews';
import {PmLink,leaseRentHref,rentStatusHref,settlementHref,settlementsHref,tenantHref,useUnitBuildingLinks} from './links';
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
 const {t,language}=usePmText(),places=useUnitBuildingLinks(),rows=(part.rows??[]) as Row[],count=amount(part.count),canRecord=useHas('property','pm.rent.record');
 // The button names the step only for someone who can take it; anyone else opens the same list (BW-R1-03).
 return <PmCard title={t('إيجار متأخر','Late rent')} actions={<span className="pm-standard__top-tools"><Count value={count}/><CardButton to={rentStatusHref('late')} label={canRecord?t('حصّل الآن','Collect now'):t('افتح التحصيل','Open Collections')}/></span>}>
  {count?<ul className="pm-money__lines">{rows.map(row=>{const tenant=row.tenant as Row|null,unit=row.unit as Row|null;return <li key={String(row.lease_id)} className="pm-money__line">
   <PmLink to={tenant?.id?tenantHref(String(tenant.id)):null}>{String(tenant?.name??'—')}</PmLink><span aria-hidden="true">·</span>
   <PmLink to={places.unit(unit?.id)}>{String(unit?.label??'—')}</PmLink><span aria-hidden="true">·</span>
   <PmLink to={leaseRentHref(String(row.lease_id))}><span className="pm-money__late"><Num>{money(amount(row.overdue),language)}</Num></span></PmLink>
   <span>{t('منذ','since')} {pmDay(row.since,language)}</span>{row.partial?<StatusChip tone="sand">{t('مدفوع جزئياً','Partly paid')}</StatusChip>:null}
  </li>;})}{count>rows.length&&<li className="pm-standard__note">{t('وغيرها في التحصيل.','More in Collections.')}</li>}</ul>:<Nothing/>}
 </PmCard>;
}

export function ReceiptsCard({part}:{part:Row}){
 const {t,language}=usePmText(),count=amount(part.count),canVerify=useHas('property','pm.rent.verify');
 return <PmCard title={t('مقبوضات بانتظار التحقق','Payments awaiting verification')} actions={<span className="pm-standard__top-tools"><Count value={count}/><CardButton to={rentStatusHref('pending')} label={canVerify?t('تحقّق الآن','Verify now'):t('افتح التحصيل','Open Collections')}/></span>}>
  {count?<p className="pm-money__line"><span>{t('دفعات','Payments')}: <Num>{count}</Num></span><span aria-hidden="true">·</span><Num>{money(amount(part.total),language)}</Num><span aria-hidden="true">·</span><span>{t('أقدمها سُجّل','Oldest recorded')} {pmMoment(part.oldest_recorded_at,language)}</span></p>:<Nothing/>}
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
 if(!d)return <><ScreenState status={read.error?'failed':'loading'} loading={{variant:'list'}} failed={{message:t('تعذّرت قراءة أرقام المال. بقية اليوم تعمل.','The money figures could not be read. The rest of Today still works.')+(read.error?' '+read.error:''),onRetry:read.retry}}>{null}</ScreenState>{repairs}</>;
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

/**
 * The figures at the top of Collections (BW-R1-07, the prototype's header): late, due this month with what was
 * collected, payments awaiting verification and promises due by today. Sums of the visible leases' server values only.
 */
export function CollectionsFigures({leases,accounts,today}:{leases:Row[];accounts:Map<string,Row>;today:string}){
 const {t,language}=usePmText();let late=0,lateLeases=0,due=0,paid=0,pending=0,promises=0;
 for(const lease of leases){
  const account=accounts.get(String(lease.id))??null,overdue=leaseOverdueAmount(lease);
  if(overdue>0){late+=overdue;lateLeases++;}
  due+=amount(account?.month_due);paid+=amount(account?.month_paid);pending+=amount(account?.pending_count);
  const promise=(account?.promise??null) as Row|null;if(promise&&today&&String(promise.promised_on??'').slice(0,10)<=today)promises++;
 }
 const percent=due>0?Math.round(paid/due*100):null;
 return <dl className="pm-money__figures" aria-label={t('أرقام التحصيل','Collections figures')}>
  <div className="pm-money__figure"><dt>{t('متأخر','Late')}</dt><dd className={late?'pm-money__late':undefined}><Num>{money(late,language)}</Num></dd><p className="pm-money__figure-note">{t('عقود متأخرة','Leases late')}: <Num>{lateLeases}</Num></p></div>
  <div className="pm-money__figure"><dt>{t('مستحق هذا الشهر','Due this month')}</dt><dd><Num>{money(due,language)}</Num></dd>{percent!==null&&<p className="pm-money__figure-note">{t('سُدّد منه','Paid of it')}: <Num>{percent+'%'}</Num></p>}</div>
  <div className="pm-money__figure"><dt>{t('بانتظار التحقق','Awaiting verification')}</dt><dd><Num>{pending}</Num></dd><p className="pm-money__figure-note">{t('دفعات','payments')}</p></div>
  <div className="pm-money__figure"><dt>{t('وعود حلّ موعدها','Promises due')}</dt><dd><Num>{promises}</Num></dd><p className="pm-money__figure-note">{t('حتى اليوم','by today')}</p></div>
 </dl>;
}
