import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {TextField,Tick} from '@/components/ui/standard/Field';
import {DecimalMoneyField} from '@/components/ui/standard/DecimalMoneyField';
import {FEE_BASIS,word} from '@/lib/propertyManagement/labels';
import {pmNumberText,pmValidNumber,type AgreementTerms} from './agreementDesign';
import {usePmText} from './standardPm';
export function AgreementTermsFields({value,onChange}:{value:AgreementTerms;onChange:(patch:Partial<AgreementTerms>)=>void}){
 const {t,isAr}=usePmText(),moneyError=t('أدخل مبلغاً غير سالب حتى 999,999,999,999.99\u00a0ر.س\u061c، بمنزلتين عشريتين كحد أقصى.','Enter a nonnegative amount up to SAR\u00a0999,999,999,999.99 with at most two decimal places.');
 const amount=(key:'fee_fixed'|'repair_limit'|'reserve_amount',label:string,required=false)=><DecimalMoneyField key={key} label={label} value={value[key]} onChange={next=>onChange({[key]:next})} required={required} policy={{normalize:pmNumberText,validate:raw=>pmValidNumber(raw,2,99999999999999n,!required)?undefined:moneyError}}/>;
 return <><ChoiceButtons label={t('طريقة الأتعاب','Fee basis')} value={value.fee_basis} onChange={fee_basis=>onChange({fee_basis})} options={Object.keys(FEE_BASIS).map(value=>({value,label:word(FEE_BASIS,value,isAr)}))}/>
 {value.fee_basis==='percent_of_collected'&&<TextField label={t('نسبة الأتعاب ٪','Fee percent')} inputMode="decimal" dir="ltr" value={value.fee_percent} onChange={fee_percent=>onChange({fee_percent:pmNumberText(fee_percent)})} required validate={raw=>pmValidNumber(raw,3,100000n)?undefined:t('أدخل نسبة من 0 إلى 100، بثلاث منازل عشرية كحد أقصى.','Enter 0 to 100 percent with at most three decimal places.')}/>}
 {value.fee_basis==='fixed_monthly'&&amount('fee_fixed',t('المبلغ الشهري','Monthly amount'),true)}
 <TextField label={t('ضريبة الأتعاب ٪ (يحددها المحاسب)','VAT on the fee % (the accountant sets it)')} inputMode="decimal" dir="ltr" value={value.vat_percent} onChange={vat_percent=>onChange({vat_percent:pmNumberText(vat_percent)})} validate={raw=>pmValidNumber(raw,2,10000n,true)?undefined:t('أدخل نسبة من 0 إلى 100، بمنزلتين عشريتين كحد أقصى.','Enter 0 to 100 percent with at most two decimal places.')}/>
 {amount('repair_limit',t('حد اعتماد الصيانة للمكتب','Office repair limit'))}{amount('reserve_amount',t('مبلغ محتجز','Reserve kept back'))}
 <Tick label={t('يحصّل المكتب الإيجار','The office collects rent')} checked={value.can_collect_rent} onChange={can_collect_rent=>onChange({can_collect_rent})}/>
 <Tick label={t('يوقّع المكتب العقود','The office signs leases')} checked={value.can_sign_leases} onChange={can_sign_leases=>onChange({can_sign_leases})}/>
 <Tick label={t('يسوّق المكتب الوحدات','The office markets the units')} checked={value.can_market} onChange={can_market=>onChange({can_market})}/></>;
}
