/**
 * Every original version fact remains reviewable without changing the stored rent or date calculations. P13.S4.3: the
 * facts are label–value pairs side by side; `rentInBox` leaves out the yearly rent where the lease page's key-figure box
 * already shows it (P13.S2.2), and only there.
 */
import type {ReactNode} from 'react';
import type {Row} from '@/lib/propertyManagement/api';
import {sar} from '@/lib/commerce/format';
import {CYCLES,VERSION_STATUS,word} from '@/lib/propertyManagement/labels';
import {PmCard,pmDay,usePmText} from './standardPm';
export function LeaseTermsFacts({row,title,rentInBox=false}:{row:Row;title?:string;rentInBox?:boolean}){
 const {t,isAr,language}=usePmText();
 const facts:[string,ReactNode][]=[
  [t('النسخة','Version'),<><bdi>{String(row.version_no??'—')}</bdi> · {word(VERSION_STATUS,String(row.status??''),isAr)}</>],
  [t('يبدأ','Starts'),pmDay(row.starts_on,language)],
  [t('ينتهي','Ends'),pmDay(row.ends_on,language)],
  ...(rentInBox?[]:[[t('الإيجار السنوي','Yearly rent'),sar(row.annual_rent,isAr)] as [string,ReactNode]]),
  [t('الدفع','Payments'),word(CYCLES,String(row.payment_cycle),isAr)],
  [t('التأمين','Deposit'),sar(row.deposit,isAr)],
  [t('الخدمات سنوياً','Service charge a year'),sar(row.service_charge,isAr)],
  [t('ضريبة الإيجار','VAT on rent'),<bdi>{row.vat_percent===null||row.vat_percent===undefined?'—':String(row.vat_percent)+'%'}</bdi>],
 ];
 return <PmCard title={title??t('شروط النسخة','Version terms')}>
  <dl className="pm-standard__grid pm-lease__facts">{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  {!!row.terms_note&&<p className="pm-standard__text">{String(row.terms_note)}</p>}
  {!!row.reason&&<p className="pm-standard__text">{String(row.reason)}</p>}
  {!!row.decision_reason&&<p className="pm-standard__text">{String(row.decision_reason)}</p>}
 </PmCard>;
}
