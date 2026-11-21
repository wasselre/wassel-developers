/** Shared cents-capable input, retaining the original PM raw text, exact validator and amount explanation. */
import type {ComponentProps} from 'react';
import {DecimalMoneyField} from '@/components/ui/standard/DecimalMoneyField';
import {useStandardLanguage} from '@/components/ui/standard/language';
import {leaseMoneyValid,leaseMoneyWords} from './leaseDesign';
type Props=Omit<ComponentProps<typeof DecimalMoneyField>,'policy'>&{inputMode?:'decimal'};
export function PmMoneyField({inputMode:_legacyInputMode,hint,value,...rest}:Props){
 const language=useStandardLanguage(),words=leaseMoneyWords(value,language);
 return <DecimalMoneyField {...rest} value={value} hint={hint===words?undefined:hint} policy={{normalize:raw=>raw,validate:raw=>leaseMoneyValid(raw)?undefined:language==='ar'?'أدخل مبلغاً غير سالب بمنزلتين عشريتين كحد أقصى.':'Enter a non-negative amount with at most two decimal places.',explain:leaseMoneyWords}}/>;
}
