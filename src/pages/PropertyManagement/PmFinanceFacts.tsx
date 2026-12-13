/** Read-only original property-finance amounts and evidence. This view performs no ledger arithmetic. */
import type {Row} from '@/lib/propertyManagement/api';
import {PmLink,pmLinks} from './repairs/links';
import {sar} from '@/lib/commerce/format';
import {STATUS,word} from '@/lib/propertyManagement/labels';
import {PmCard,pmDay,pmMoment,usePmText} from './standardPm';
import {KeyFigures} from '@/components/ui/standard/KeyFigure';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {Num} from '@/components/ui/standard/Num';
import {amountOnly} from '@/components/ui/standard/format';
export function PmOwnerFacts({row}:{row:Row}){
 const {t,isAr}=usePmText(),position=(row.position??{}) as Row;return <PmCard title={t('موقف المالك الحالي','Current owner position')}><p><PmLink href={row.id?pmLinks.person(String(row.id)):null}>{String(row.name??'')}</PmLink></p><dl className="pm-standard__grid">{([['payable',t('مستحق في الدفاتر','Owed in the books')],['uncollected',t('غير محصّل','Uncollected')],['reserve',t('محتجز','Reserve')],['available',t('يمكن دفعه الآن','Can be paid now')]] as const).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{sar(position[key],isAr)}</dd></div>)}</dl><p>{t('دفعات تنتظر','Payments waiting')}: {sar(position.settlements_pending,isAr)}</p><p className="pm-standard__note">{t('الرصيد في الدفاتر ليس نقداً متاحاً؛ تعرض القراءة ما يمكن دفعه بعد المستحقات غير المحصلة والاحتجاز والتسويات الجارية.','A book balance is not available cash; the read shows what can be paid after uncollected dues, reserves and pending settlements.')}</p></PmCard>;
}
export function PmBillFacts({row,titled=false}:{row:Row;/** The page's title already is the bill's description. */titled?:boolean}){
 const {t,isAr,language}=usePmText();return <PmCard title={t('الفاتورة','Bill')}>{/* RV-P13D-2: on the bill's own page its description is the title, so the card names it only by its number, when it has one. */}{titled?(!!String(row.number??'').trim()&&<p className="pm-standard__text"><bdi>{String(row.number)}</bdi></p>):<p className="pm-standard__text">{[row.number,row.description].map(part=>String(part??'').trim()).filter(Boolean).join(' · ')}</p>}<p>{String(row.supplier??'')} · {pmDay(row.bill_date,language)} · {word(STATUS,String(row.status),isAr)}</p><dl className="pm-standard__grid"><div><dt>{t('المبلغ','Amount')}</dt><dd>{sar(row.amount,isAr)}</dd></div><div><dt>{t('مدفوع','Paid')}</dt><dd>{sar(row.paid,isAr)}</dd></div><div><dt>{t('من يتحملها','Who bears it')}</dt><dd>{row.borne_by==='office'?t('المكتب (مصروف للمكتب، لا يظهر في كشوف الملاك)','The office (an office expense, not on owner statements)'):t('الملاك (تُخصم من كشوفهم)','The owners (deducted from their statements)')}</dd></div></dl>{!!row.request_id&&<p>{t('طلب الصيانة','Repair request')}: <bdi>{String(row.request_id)}</bdi></p>}{!!row.corrected_at&&<><p>{t('صُحّحت وعُكس قيدها','Corrected, entry reversed')} · {pmMoment(row.corrected_at,language)}</p><p className="pm-standard__text">{String(row.correction_note??'')}</p></>}</PmCard>;
}
export function PmOwnerSettlementFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText();return <PmCard title={t('التسوية مع المالك','Owner settlement')}><p>{String(row.owner??'')} · {sar(row.amount,isAr)}</p><p>{word(STATUS,String(row.status),isAr)} · {pmMoment(row.proposed_at,language)}</p>{!!row.paid_on&&<p>{pmDay(row.paid_on,language)} · {String(row.reference??'')}</p>}{!!row.cancel_reason&&<p className="pm-standard__text">{String(row.cancel_reason)}</p>}<p className="pm-standard__note">{t('تُسجل الدفعة التي دفعتها الشركة من بنكها؛ لا يرسل النظام أموالاً.','Records a payment the company made from its bank; the system sends no money.')}</p></PmCard>;
}
export function PmOpeningFacts({row}:{row:Row}){
 const {t,isAr,language}=usePmText();return <PmCard title={t('الرصيد الافتتاحي','Opening balance')}><p>{word(STATUS,String(row.kind),isAr)} · {sar(row.amount,isAr)} · {pmDay(row.as_of,language)}</p><p>{word(STATUS,String(row.status),isAr)}</p><p className="pm-standard__text">{String(row.note??'')}</p>{!!row.lease_id&&<p>{t('العقد','Lease')}: <bdi>{String(row.lease_id)}</bdi></p>}{!!row.party_id&&<p>{t('المالك','Owner')}: <bdi>{String(row.party_id)}</bdi></p>}</PmCard>;
}
/**
 * P13.S3 on the owner's finance record: the four balances as boxes in the read's order, the unit in the labels
 * (P13.S3.3); «دفعات تنتظر», a fifth figure, is the hint of «يمكن دفعه الآن» since it is one of what is taken off it.
 */
export function PmOwnerFigures({row}:{row:Row}){
 const {t}=usePmText(),phone=useNarrowScreen(),position=(row.position??{}) as Row,value=(key:string)=>position[key]===null||position[key]===undefined?undefined:amountOnly(Number(position[key])||0);
 // RV-QC2-01: a phone box is 141 px wide and keeps one line per part, so its words are shorter there and its amounts come
 // first; a figure is never cut (P13.S3). «في الدفاتر» moves to the hint, so nothing is dropped.
 return <KeyFigures label={t('موقف المالك الحالي','Current owner position')} items={[
  phone?{key:'payable',label:t('مستحق (ر.س)','Owed (SAR)'),value:value('payable'),hint:t('في الدفاتر','In the books')}:{key:'payable',label:t('مستحق في الدفاتر (ر.س)','Owed in the books (SAR)'),value:value('payable')},
  {key:'uncollected',label:t('غير محصّل (ر.س)','Uncollected (SAR)'),value:value('uncollected')},
  {key:'reserve',label:t('محتجز (ر.س)','Reserve (SAR)'),value:value('reserve')},
  {key:'available',label:phone?t('يمكن دفعه (ر.س)','Can pay now (SAR)'):t('يمكن دفعه الآن (ر.س)','Can be paid now (SAR)'),value:value('available'),hint:phone?<>{t('دفعات تنتظر','Pending')} <Num>{amountOnly(Number(position.settlements_pending)||0)}</Num></>:<>{t('دفعات تنتظر (ر.س)','Payments waiting (SAR)')}: <Num>{amountOnly(Number(position.settlements_pending)||0)}</Num></>},
 ]}/>;
}
/** The side card: how to read the balances (behind ⓘ is not enough: it decides what can be paid, P13.S7.4) and the owner's profile. */
export function PmOwnerSide({row}:{row:Row}){
 const {t}=usePmText();return <PmCard size="small" title={t('كيف تُقرأ الأرصدة','How to read the balances')}><p className="pm-standard__note">{t('الرصيد في الدفاتر ليس نقداً متاحاً؛ تعرض القراءة ما يمكن دفعه بعد المستحقات غير المحصلة والاحتجاز والتسويات الجارية.','A book balance is not available cash; the read shows what can be paid after uncollected dues, reserves and pending settlements.')}</p>{!!row.id&&<p><PmLink href={pmLinks.person(String(row.id))}>{t('ملف المالك في الأشخاص','The owner in People')}</PmLink></p>}</PmCard>;
}
