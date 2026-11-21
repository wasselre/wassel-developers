import {pmNumberText} from './agreementDesign';
/** The held amount and refund are canonical settlement fields, never a client-side subtraction. */
import type {Row} from '@/lib/propertyManagement/api';
import {sar} from '@/lib/commerce/format';
import {STATUS,word} from '@/lib/propertyManagement/labels';
import {PmCard,pmDay,usePmText} from './standardPm';
export function DepositFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText();
 return <PmCard title={t('تسوية التأمين','Deposit settlement')}><p>{String(row.lease??'')} · {String(row.unit??'')}</p><p>{word(STATUS,String(row.status),isAr)}</p><dl className="pm-standard__grid"><div><dt>{t('المحتجز','Held')}</dt><dd>{sar(row.held,isAr)}</dd></div><div><dt>{t('يُرد','Refund')}</dt><dd>{sar(row.refund,isAr)}</dd></div></dl><ul>{((row.deductions??[]) as Row[]).map((deduction,index)=><li key={index}><p>{sar(pmNumberText(String(deduction.amount??'')),isAr)} · <span className="pm-standard__text">{String(deduction.reason??'')}</span></p><p className="pm-standard__note">{t('ملفات الإثبات','Evidence files')}: <bdi>{((deduction.evidence??[]) as string[]).length}</bdi>{deduction.request_id?' · '+t('مرجع طلب صيانة مسجل','Maintenance request reference recorded'):''}</p></li>)}</ul>{!!row.dispute_reason&&<p className="pm-standard__text">{t('اعتراض المستأجر','Tenant dispute')}: {String(row.dispute_reason)}</p>}{!!row.cancel_reason&&<p className="pm-standard__text">{t('سبب الإلغاء','Cancellation reason')}: {String(row.cancel_reason)}</p>}{!!row.settled_on&&<p>{t('سُويت في','Settled on')}: {pmDay(row.settled_on,language)}</p>}{!!row.reference&&<p className="pm-standard__text">{t('مرجع التحويل','Transfer reference')}: {String(row.reference)}</p>}</PmCard>;
}
