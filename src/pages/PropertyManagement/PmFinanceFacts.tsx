/** Read-only original property-finance amounts and evidence. This view performs no ledger arithmetic. */
import type {Row} from '@/lib/propertyManagement/api';
import {pmSar as sar} from './pmRecordParts';
import {STATUS,word} from '@/lib/propertyManagement/labels';
import {PmCard,pmDay,pmMoment,usePmText} from './standardPm';
export function PmOwnerFacts({row}:{row:Row}){
 const {t,isAr}=usePmText(),position=(row.position??{}) as Row;return <PmCard title={t('موقف المالك الحالي','Current owner position')}><p>{String(row.name??'')}</p><dl className="pm-standard__grid">{([['payable',t('مستحق في الدفاتر','Owed in the books')],['uncollected',t('غير محصّل','Uncollected')],['reserve',t('محتجز','Reserve')],['available',t('يمكن دفعه الآن','Can be paid now')]] as const).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{sar(position[key],isAr)}</dd></div>)}</dl><p>{t('تسويات قيد التنفيذ','Pending settlements')}: {sar(position.settlements_pending,isAr)}</p><p className="pm-standard__note">{t('الرصيد في الدفاتر ليس نقداً متاحاً؛ تعرض القراءة ما يمكن دفعه بعد المستحقات غير المحصلة والاحتجاز والتسويات الجارية.','A book balance is not available cash; the read shows what can be paid after uncollected dues, reserves and pending settlements.')}</p></PmCard>;
}
export function PmBillFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText();return <PmCard title={t('الفاتورة','Bill')}><p className="pm-standard__text">{[String(row.number??''),String(row.description??'')].filter(Boolean).join(' · ')}</p><p>{String(row.supplier??'')} · {pmDay(row.bill_date,language)} · {word(STATUS,String(row.status),isAr)}</p><dl className="pm-standard__grid"><div><dt>{t('المبلغ','Amount')}</dt><dd>{sar(row.amount,isAr)}</dd></div><div><dt>{t('مدفوع','Paid')}</dt><dd>{sar(row.paid,isAr)}</dd></div></dl>{!!row.request_id&&<p>{t('طلب الصيانة','Repair request')}: <bdi>{String(row.request_id)}</bdi></p>}{!!row.corrected_at&&<><p>{t('صُحّحت وعُكس قيدها','Corrected, entry reversed')} · {pmMoment(row.corrected_at,language)}</p><p className="pm-standard__text">{String(row.correction_note??'')}</p></>}</PmCard>;
}
export function PmOwnerSettlementFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText();return <PmCard title={t('التسوية مع المالك','Owner settlement')}><p>{String(row.owner??'')} · {sar(row.amount,isAr)}</p><p>{word(STATUS,String(row.status),isAr)} · {pmMoment(row.proposed_at,language)}</p>{!!row.paid_on&&<p>{pmDay(row.paid_on,language)} · {String(row.reference??'')}</p>}{!!row.cancel_reason&&<p className="pm-standard__text">{String(row.cancel_reason)}</p>}<p className="pm-standard__note">{t('تُسجل الدفعة التي دفعتها الشركة من بنكها؛ لا يرسل النظام أموالاً.','Records a payment the company made from its bank; the system sends no money.')}</p></PmCard>;
}
export function PmOpeningFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText();return <PmCard title={t('الرصيد الافتتاحي','Opening balance')}><p>{word(STATUS,String(row.kind),isAr)} · {sar(row.amount,isAr)} · {pmDay(row.as_of,language)}</p><p>{word(STATUS,String(row.status),isAr)}</p><p className="pm-standard__text">{String(row.note??'')}</p>{!!row.lease_id&&<p>{t('العقد','Lease')}: <bdi>{String(row.lease_id)}</bdi></p>}{!!row.party_id&&<p>{t('المالك','Owner')}: <bdi>{String(row.party_id)}</bdi></p>}</PmCard>;
}
