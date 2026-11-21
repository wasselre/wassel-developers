/** Read-only facts for an explicit changed-source review; no inferred permission or calculations. */
import type {AgreementReview,Row} from '@/lib/propertyManagement/api';
import {AGREEMENT_STATUS,FEE_BASIS,STATUS,word} from '@/lib/propertyManagement/labels';
import {sar,percent} from '@/lib/commerce/format';
import {PmCard,pmDay,usePmText} from './standardPm';
export function AgreementSnapshot({row,review}:{row:Row;review?:AgreementReview}){
 const {t,isAr,language}=usePmText();return <div className="pm-standard__form"><p>{String(row.number)} · {word(AGREEMENT_STATUS,String(row.status),isAr)} · {t('النسخة','Version')} <bdi>{String(row.version)}</bdi></p><p>{String((row.owner as Row)?.name??'—')} · {pmDay(row.starts_on,language)} → {row.ends_on?pmDay(row.ends_on,language):t('مفتوحة','Open-ended')}</p>
 {Boolean(row.notes)&&<p className="pm-standard__text">{String(row.notes)}</p>}
 <ul>{(row.units as Row[]).map(unit=><li key={String(unit.id)}>{String(unit.label)} · {(unit.owners as Row[]).map(owner=>String(owner.name)+' '+String(owner.share)+'%').join(isAr?'، ':', ')}</li>)}</ul>
 {(row.terms as Row[]).map(term=><PmCard key={String(term.id)} title={pmDay(term.effective_from,language)}><p>{word(STATUS,String(term.status),isAr)} · {word(FEE_BASIS,String(term.fee_basis),isAr)} {term.fee_basis==='percent_of_collected'?percent(term.fee_percent,isAr):term.fee_basis==='fixed_monthly'?sar(term.fee_fixed,isAr):''}</p><p>{t('الضريبة','VAT')}: {term.vat_percent===null?t('غير محددة','Not set'):percent(term.vat_percent,isAr)} · {t('حد الصيانة','Repair limit')}: {sar(term.repair_limit,isAr)} · {t('المحتجز','Reserve')}: {sar(term.reserve_amount,isAr)}</p><p>{t('تحصيل الإيجار','Collect rent')}: {term.can_collect_rent?t('نعم','Yes'):t('لا','No')} · {t('توقيع العقود','Sign leases')}: {term.can_sign_leases?t('نعم','Yes'):t('لا','No')} · {t('التسويق','Market units')}: {term.can_market?t('نعم','Yes'):t('لا','No')}</p></PmCard>)}
 {review&&<p>{t('إحالات الشؤون القانونية','Legal handoffs')}: <bdi>{review.handoffs.length}</bdi>. {review.current?t('المراجعة تغطي النسخة الحالية.','The review covers the current version.'):t('المراجعة لا تغطي النسخة الحالية.','The review does not cover the current version.')}</p>}
 </div>;
}
