import {pmNumberText} from './agreementDesign';
/** The held amount and refund are canonical settlement fields, never a client-side subtraction. */
import type {Row} from '@/lib/propertyManagement/api';
import {sar} from '@/lib/commerce/format';
import {STATUS,word} from '@/lib/propertyManagement/labels';
import {PmCard,pmDay,usePmText} from './standardPm';
import {LrFacts,type LrFact} from './LeasingRentKit';
/** In the record the header already shows the lease, unit and amounts, so the card keeps only what it adds (inRecord). */
export function DepositFacts({row,inRecord}:{row:Row;inRecord?:boolean}){
 const {t,isAr,language}=usePmText(),facts:LrFact[]=inRecord?[]:[[t('العقد','Lease'),<bdi>{String(row.lease??'')}</bdi>],[t('الوحدة','Unit'),String(row.unit??'')],[t('الحالة','Status'),word(STATUS,String(row.status),isAr)],[t('المحتجز','Held'),sar(row.held,isAr)],[t('يُرد','Refund'),sar(row.refund,isAr)]];
 if(row.settled_on)facts.push([t('سُويت في','Settled on'),pmDay(row.settled_on,language)]);
 return <PmCard title={inRecord?t('الخصومات والإثبات','Deductions and evidence'):t('تسوية التأمين','Deposit settlement')}>{facts.length>0&&<LrFacts facts={facts}/>}{inRecord&&!((row.deductions??[]) as Row[]).length&&<p className="pm-standard__note">{t('لا خصومات مسجلة.','No deductions are recorded.')}</p>}{((row.deductions??[]) as Row[]).length>0&&<ul className="lr-deductions">{((row.deductions??[]) as Row[]).map((deduction,index)=><li key={index}><p><strong>{sar(pmNumberText(String(deduction.amount??'')),isAr)}</strong> · <span className="pm-standard__text">{String(deduction.reason??'')}</span></p><p className="pm-standard__note">{t('ملفات الإثبات','Evidence files')}: <bdi>{((deduction.evidence??[]) as string[]).length}</bdi>{deduction.request_id?' · '+t('مرجع طلب صيانة مسجل','Maintenance request reference recorded'):''}</p></li>)}</ul>}{!!row.dispute_reason&&<p className="pm-standard__text">{t('اعتراض المستأجر','Tenant dispute')}: {String(row.dispute_reason)}</p>}{!!row.cancel_reason&&<p className="pm-standard__text">{t('سبب الإلغاء','Cancellation reason')}: {String(row.cancel_reason)}</p>}{!!row.reference&&<p className="pm-standard__text">{t('مرجع التحويل','Transfer reference')}: {String(row.reference)}</p>}</PmCard>;
}
