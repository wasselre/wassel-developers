/** Financial facts are the original server values; this module computes no balance, fee, tax or refund. */
import type {Row} from '@/lib/propertyManagement/api';
import {sar} from '@/lib/commerce/format';
import {METHODS,RECEIPT_STATUS,word} from '@/lib/propertyManagement/labels';
import {PmCard,pmDay,usePmText} from './standardPm';
export function RentBalanceFacts({row}:{row:Row}){
 const {t,isAr}=usePmText(),balance=(row.balance??{}) as Row;
 return <PmCard title={t('قراءة العقد الحالية','Current lease read')}><p>{String(row.number??'')} · {String(row.unit??'')} · {String(row.tenant??'')}</p><dl className="pm-standard__grid">{([['due_now',t('مستحق حتى اليوم','Due to date')],['overdue',t('متأخر','Overdue')],['credit',t('رصيد دائن','Credit')],['pending_receipts',t('بانتظار التحقق','Waiting for verification')]] as const).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{sar(balance[key],isAr)}</dd></div>)}</dl></PmCard>;
}
export function RentReceiptFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText();return <PmCard title={t('المقبوض المسجل','Recorded receipt')}><p>{sar(row.amount,isAr)} · {pmDay(row.received_on,language)}</p><p>{word(METHODS,String(row.method),isAr)} · {word(RECEIPT_STATUS,String(row.status),isAr)}</p>{!!row.reference&&<p className="pm-standard__text">{String(row.reference)}</p>}<p>{t('سجله','Recorded by')}: {String((row.recorded_by as Row|null)?.name??'—')}</p>{!!row.decided_by&&<p>{t('تحقق منه أو قرره','Verified or decided by')}: {String((row.decided_by as Row).name??'—')}</p>}{!!row.decision_reason&&<p className="pm-standard__text">{String(row.decision_reason)}</p>}<p>{t('ملفات الإثبات','Evidence files')}: <bdi>{String(row.evidence??0)}</bdi></p>{!!row.fee&&<p>{t('أتعاب مسجلة','Recorded fee')}: {sar((row.fee as Row).fee,isAr)} · <bdi>{String((row.fee as Row).percent)}%</bdi> · {t('ضريبة الأتعاب','Fee VAT')}: {sar((row.fee as Row).vat,isAr)}</p>}</PmCard>;
}
