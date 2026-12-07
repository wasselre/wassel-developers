/** Financial facts are the original server values; this module computes no balance, fee, tax or refund. */
import type {Row} from '@/lib/propertyManagement/api';
import {sar} from '@/lib/commerce/format';
import {METHODS,RECEIPT_STATUS,word} from '@/lib/propertyManagement/labels';
import {PmCard,pmDay,usePmText} from './standardPm';
import {LrFacts,type LrFact} from './LeasingRentKit';
/** The balance labels, in the order the lease header and the task cards show them. */
export const RENT_BALANCE_KEYS=[['due_now','مستحق حتى اليوم','Due to date'],['overdue','متأخر','Overdue'],['credit','رصيد دائن','Credit'],['pending_receipts','بانتظار التحقق','Waiting for verification']] as const;
export function RentBalanceFacts({row}:{row:Row}){
 const {t,isAr}=usePmText(),balance=(row.balance??{}) as Row;
 return <PmCard title={t('قراءة العقد الحالية','Current lease read')}><p>{String(row.number??'')} · {String(row.unit??'')} · {String(row.tenant??'')}</p><LrFacts facts={RENT_BALANCE_KEYS.map(([key,ar,en])=>[t(ar,en),sar(balance[key],isAr)] as LrFact)}/></PmCard>;
}
export function RentReceiptFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText(),fee=row.fee as Row|null,facts:LrFact[]=[[t('المبلغ','Amount'),sar(row.amount,isAr)],[t('الاستلام','Received'),pmDay(row.received_on,language)],[t('الطريقة','Method'),word(METHODS,String(row.method),isAr)],[t('الحالة','Status'),word(RECEIPT_STATUS,String(row.status),isAr)],[t('سجله','Recorded by'),String((row.recorded_by as Row|null)?.name??'—')],[t('ملفات الإثبات','Evidence files'),<bdi>{String(row.evidence??0)}</bdi>]];
 if(row.reference)facts.push([t('المرجع','Reference'),<bdi>{String(row.reference)}</bdi>]);if(row.external_key)facts.push([t('رقم التحويل','Transfer reference'),<bdi dir="ltr">{String(row.external_key)}</bdi>]);if(row.decided_by)facts.push([t('تحقق منه أو قرره','Verified or decided by'),String((row.decided_by as Row).name??'—')]);
 if(fee)facts.push([t('أتعاب مسجلة','Recorded fee'),<>{sar(fee.fee,isAr)} · <bdi>{String(fee.percent)}%</bdi></>],[t('ضريبة الأتعاب','Fee VAT'),sar(fee.vat,isAr)]);
 return <PmCard title={t('المقبوض المسجل','Recorded receipt')}><LrFacts facts={facts}/>{!!row.decision_reason&&<p className="pm-standard__text">{String(row.decision_reason)}</p>}</PmCard>;
}
