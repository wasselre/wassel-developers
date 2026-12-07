import {TextField} from '@/components/ui/standard/Field';
import {DecimalMoneyField} from '@/components/ui/standard/DecimalMoneyField';
import {MultiPicker} from '@/components/ui/standard/MultiPicker';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {FEE_BASIS,word} from '@/lib/propertyManagement/labels';
import {pmNumberText,pmValidNumber,type AgreementTerms} from './agreementDesign';
import {usePmText} from './standardPm';
import './ContractRequestEditor.css';

/** What the office may do for the owner (الاعتمادات): one list, saved as the agreement's three switches. */
const DUTIES=[{key:'can_collect_rent',label:['تحصيل الإيجار','Collects rent']},{key:'can_sign_leases',label:['توقيع عقود الإيجار','Signs leases']},{key:'can_market',label:['تسويق الوحدات','Markets the units']}] as const;

/**
 * An agreement's fee and duties, as short boxes a few to a row (owner decision 6 Dec 2026): the fee basis is picked from
 * a list, the office's duties are one multi-choice box. What is saved is unchanged: fee_basis, fee_percent / fee_fixed,
 * vat_percent, repair_limit, reserve_amount and the three can_* switches.
 */
export function AgreementTermsFields({value,onChange,ids={},askAtSave=false}:{value:AgreementTerms;onChange:(patch:Partial<AgreementTerms>)=>void;ids?:{fee_percent?:string;fee_fixed?:string};/** The form lists an empty fee in its missing-fields pop-up instead of marking the box (no asterisk). */askAtSave?:boolean}){
 const {t,isAr}=usePmText(),moneyError=t('أدخل مبلغاً غير سالب حتى 999,999,999,999.99 ريال، بمنزلتين عشريتين كحد أقصى.','Enter a nonnegative amount up to SAR 999,999,999,999.99 with at most two decimal places.');
 const amount=(key:'fee_fixed'|'repair_limit'|'reserve_amount',label:string,required=false)=><DecimalMoneyField key={key} label={label} value={value[key]} onChange={next=>onChange({[key]:next})} required={required&&!askAtSave} policy={{normalize:pmNumberText,validate:raw=>pmValidNumber(raw,2,99999999999999n,!required||askAtSave)?undefined:moneyError}}/>;
 const duties=DUTIES.filter(duty=>value[duty.key]).map(duty=>duty.key);
 return <div className="cr-grid">
  <div className="cr-cell" data-span="4" data-field-holder data-required={askAtSave||undefined}><SearchPicker noRecent label={t('طريقة الأتعاب','Fee basis')} value={value.fee_basis} options={Object.keys(FEE_BASIS).map(key=>({value:key,label:word(FEE_BASIS,key,isAr)}))} onChange={fee_basis=>onChange({fee_basis})}/></div>
  {value.fee_basis==='percent_of_collected'&&<div className="cr-cell" data-span="4" data-field-holder data-required={askAtSave||undefined} id={ids.fee_percent?ids.fee_percent+'-cell':undefined}><TextField id={ids.fee_percent} label={t('نسبة الأتعاب ٪','Fee percent')} inputMode="decimal" dir="ltr" value={value.fee_percent} onChange={fee_percent=>onChange({fee_percent:pmNumberText(fee_percent)})} required={!askAtSave} validate={raw=>askAtSave&&!pmNumberText(raw)||pmValidNumber(raw,3,100000n)?undefined:t('أدخل نسبة من 0 إلى 100، بثلاث منازل عشرية كحد أقصى.','Enter 0 to 100 percent with at most three decimal places.')}/></div>}
  {value.fee_basis==='fixed_monthly'&&<div className="cr-cell" data-span="4" data-field-holder data-required={askAtSave||undefined} id={ids.fee_fixed}>{amount('fee_fixed',t('المبلغ الشهري','Monthly amount'),true)}</div>}
  <div className="cr-cell" data-span="4" data-field-holder><TextField label={t('ضريبة الأتعاب ٪','VAT on the fee %')} hint={t('يحددها المحاسب','The accountant sets it')} inputMode="decimal" dir="ltr" value={value.vat_percent} onChange={vat_percent=>onChange({vat_percent:pmNumberText(vat_percent)})} validate={raw=>pmValidNumber(raw,2,10000n,true)?undefined:t('أدخل نسبة من 0 إلى 100، بمنزلتين عشريتين كحد أقصى.','Enter 0 to 100 percent with at most two decimal places.')}/></div>
  <div className="cr-cell" data-span="4" data-field-holder>{amount('repair_limit',t('حد اعتماد الصيانة للمكتب','Office repair limit'))}</div>
  <div className="cr-cell" data-span="4" data-field-holder>{amount('reserve_amount',t('مبلغ محتجز','Reserve kept back'))}</div>
  <div className="cr-cell" data-span="4" data-field-holder><MultiPicker label={t('ما يتولاه المكتب','Office duties')} value={duties} options={DUTIES.map(duty=>({value:duty.key,label:t(duty.label[0],duty.label[1])}))} placeholder={t('لا شيء','None')}
   onChange={keys=>onChange({can_collect_rent:keys.includes('can_collect_rent'),can_sign_leases:keys.includes('can_sign_leases'),can_market:keys.includes('can_market')})}/></div>
 </div>;
}
