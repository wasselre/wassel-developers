import type {Row} from '@/lib/propertyManagement/api';
import {FEE_BASIS,STATUS,word} from '@/lib/propertyManagement/labels';
import {sar,percent} from '@/lib/commerce/format';
import {PmCard,pmDay,usePmText} from './standardPm';
import './Agreements.css';
/** The exact selected row stays visible while its approval or rejection is confirmed. */
export function AgreementTermFacts({term}:{term:Row}){
 const {t,isAr,language}=usePmText();return <div data-pm-selected-terms={String(term.id)}><PmCard title={t('الشروط التي تراجعها لهذا الإجراء','Terms reviewed for this action')}><dl className="agr-facts">{[
 [t('تبدأ من','Starting'),pmDay(term.effective_from,language)],
 [t('طريقة الأتعاب','Fee basis'),word(FEE_BASIS,String(term.fee_basis),isAr)],
 [t('الأتعاب','Fee'),term.fee_basis==='percent_of_collected'?percent(term.fee_percent,isAr):term.fee_basis==='fixed_monthly'?sar(term.fee_fixed,isAr):word(FEE_BASIS,'none',isAr)],
 [t('الضريبة','VAT'),term.vat_percent===null?t('غير محددة','Not set'):percent(term.vat_percent,isAr)],
 [t('حد الصيانة','Repair limit'),sar(term.repair_limit,isAr)],[t('المحتجز','Reserve'),sar(term.reserve_amount,isAr)],
 [t('تحصيل الإيجار','Collect rent'),term.can_collect_rent?t('نعم','Yes'):t('لا','No')],
 [t('توقيع العقود','Sign leases'),term.can_sign_leases?t('نعم','Yes'):t('لا','No')],
 [t('التسويق','Market units'),term.can_market?t('نعم','Yes'):t('لا','No')],
 [t('الحالة','Status'),word(STATUS,String(term.status),isAr)]
 ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></PmCard></div>;
}
