/** Original PM numeric policy for lease inputs; validation/display only, never rent or VAT calculations. */
import type {Row} from '@/lib/propertyManagement/api';
import {decimalMoneyWords} from '@/components/ui/standard/DecimalMoneyField';
import {pmNumberText,pmScaled,pmValidNumber} from './agreementDesign';
export const leaseMoneyValid=(raw:string,required=false)=>pmValidNumber(raw,2,99999999999999n,!required)&&(!required||(pmScaled(raw,2)??0n)>0n);
/** pm_version_check accepts any numeric VAT precision within 0..100, unlike management terms. */
export function leaseVatValid(raw:string){
 const text=pmNumberText(raw);if(!text)return true;
 const match=/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(text);if(!match)return false;
 const fraction=match[3]??match[4]??'',digits=((match[2]??'')+fraction).replace(/^0+/,'');if(!digits)return true;
 if(match[1]==='-')return false;const exponent=Number(match[5]??0);if(!Number.isSafeInteger(exponent))return false;
 const magnitude=digits.length+exponent-fraction.length;if(magnitude<3)return true;if(magnitude>3)return false;
 return digits.slice(0,3).padEnd(3,'0')==='100'&&!/[1-9]/.test(digits.slice(3));
}
export function leaseMoneyWords(raw:string,language:'ar'|'en'){
 if(!leaseMoneyValid(raw))return undefined;const cents=pmScaled(raw,2);if(cents===null)return undefined;
 return decimalMoneyWords((cents/100n).toString()+'.'+(cents%100n).toString().padStart(2,'0'),language);
}
/** Draft edits/submissions do not increment lease.version, so every original version fact matters. */
export function leaseSource(row:Row){return JSON.stringify([row.id,row.version,row.status,row.current,row.versions,row.inspections,row.unit_states,row.ejar,row.moved_in_at,row.moved_out_at,row.keys_returned,row.ended_on,row.end_reason,row.tenants]);}
/** Decimal identity only: no rounding and no rent/tax arithmetic. PostgreSQL numeric may use exponent notation. */
export function leaseDecimalKey(raw:unknown){
 const value=pmNumberText(String(raw??''));if(!value)return null;
 const m=/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(value);if(!m)return undefined;
 let digits=((m[2]??'')+(m[3]??m[4]??'')).replace(/^0+/,'');if(!digits)return '0';let exponent=Number(m[5]??0)-(m[3]??m[4]??'').length;if(!Number.isSafeInteger(exponent))return undefined;
 const trailing=digits.length-digits.replace(/0+$/,'').length;digits=digits.slice(0,digits.length-trailing);exponent+=trailing;return (m[1]==='-'?'-':'')+digits+'e'+exponent;
}
export function leaseTermsMatch(row:Row,body:Row){
 return String(row.starts_on).slice(0,10)===body.starts_on&&String(row.ends_on).slice(0,10)===body.ends_on&&row.payment_cycle===body.payment_cycle&&String(row.terms_note??'')===String(body.terms_note??'').trim()&&['annual_rent','deposit','service_charge'].every(key=>leaseDecimalKey(row[key]??'0')===leaseDecimalKey(body[key]||'0'))&&leaseDecimalKey(row.vat_percent)===leaseDecimalKey(body.vat_percent);
}
