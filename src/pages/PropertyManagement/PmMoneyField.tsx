/** Shared cents-capable input, retaining the original PM raw text, exact validator and amount explanation. */
import type {ComponentProps} from 'react';
import {DecimalMoneyField} from '@/components/ui/standard/DecimalMoneyField';
import {useStandardLanguage} from '@/components/ui/standard/language';
import {leaseMoneyValid,leaseMoneyWords} from './leaseDesign';
/** The field groups Latin digits as they are typed (2,500), so a fifth digit arrives as 2,5000: Latin digits with broken
 * grouping lose their commas and read 25000 (UI-ASK-2). Everything else stays exactly as typed, the original raw-text
 * contract: Arabic digits and signs («٠٫٠٠», «١,٢٣٤٫٥٠»), a well-grouped 1,234.50, and text the validator refuses. */
const plainAmount=(raw:string)=>/^[+-]?[0-9,]*(\.[0-9]*)?$/.test(raw)&&raw.includes(',')&&!/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(raw)?raw.replace(/,/g,''):raw;
type Props=Omit<ComponentProps<typeof DecimalMoneyField>,'policy'>&{inputMode?:'decimal'};
export function PmMoneyField({inputMode:_legacyInputMode,hint,value,...rest}:Props){
 const language=useStandardLanguage(),words=leaseMoneyWords(value,language);
 return <DecimalMoneyField {...rest} value={value} hint={hint===words?undefined:hint} policy={{normalize:plainAmount,validate:raw=>leaseMoneyValid(raw)?undefined:language==='ar'?'أدخل مبلغاً غير سالب بمنزلتين عشريتين كحد أقصى.':'Enter a non-negative amount with at most two decimal places.',explain:leaseMoneyWords}}/>;
}
