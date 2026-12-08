/** Shared cents-capable input, retaining the original PM raw text, exact validator and amount explanation. */
import type {ComponentProps} from 'react';
import {DecimalMoneyField} from '@/components/ui/standard/DecimalMoneyField';
import {useStandardLanguage} from '@/components/ui/standard/language';
import {leaseMoneyValid,leaseMoneyWords} from './leaseDesign';
import {latinDigits} from '@/components/ui/standard/format';
/** The field shows the amount grouped (2,500), so a comma in what is typed is only that grouping: drop it, and read Arabic
 * digits and the Arabic decimal sign, so a fifth digit makes 25000, never 2,5000 (UI-ASK-2). Anything else stays as typed
 * and the validator refuses it. */
const plainAmount=(raw:string)=>latinDigits(raw).replace(/[,\u066c\s]/g,'').replace(/\u066b/g,'.');
type Props=Omit<ComponentProps<typeof DecimalMoneyField>,'policy'>&{inputMode?:'decimal'};
export function PmMoneyField({inputMode:_legacyInputMode,hint,value,...rest}:Props){
 const language=useStandardLanguage(),words=leaseMoneyWords(value,language);
 return <DecimalMoneyField {...rest} value={value} hint={hint===words?undefined:hint} policy={{normalize:plainAmount,validate:raw=>leaseMoneyValid(raw)?undefined:language==='ar'?'أدخل مبلغاً غير سالب بمنزلتين عشريتين كحد أقصى.':'Enter a non-negative amount with at most two decimal places.',explain:leaseMoneyWords}}/>;
}
