/** Matches pm_num/pm_money/pm_terms_check; validation only, never fee calculations. */
import type {Row,AgreementReview} from '@/lib/propertyManagement/api';
export function pmNumberText(raw:string){return raw.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776)).replace(/٫/g,'.').replace(/,/g,'').trim();}
export function pmScaled(raw:string,scale:number):bigint|null{
 const match=/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(pmNumberText(raw));if(!match)return null;
 const whole=match[2]??'',fraction=match[3]??match[4]??'',digits=(whole+fraction).replace(/^0+/,'')||'0',shift=scale+Number(match[5]??0)-fraction.length;
 if(digits==='0')return 0n;if(!Number.isSafeInteger(shift)||Math.abs(shift)>1000)return null;
 if(shift<0&&(!digits.endsWith('0'.repeat(-shift))||-shift>=digits.length))return null;
 const integer=shift>=0?digits+'0'.repeat(shift):digits.slice(0,shift);if(integer.length>18)return null;
 return BigInt(integer)*(match[1]==='-'?-1n:1n);
}
export function pmValidNumber(raw:string,scale:number,max:bigint,blank=false){if(!pmNumberText(raw))return blank;const value=pmScaled(raw,scale);return value!==null&&value>=0n&&value<=max;}
export const blankAgreementTerms=()=>({fee_basis:'percent_of_collected',fee_percent:'',fee_fixed:'',vat_percent:'',repair_limit:'0',reserve_amount:'0',can_collect_rent:true,can_sign_leases:true,can_market:true});
export type AgreementTerms=ReturnType<typeof blankAgreementTerms>;
export function termsMatch(row:Row,body:Row){
 if(row.fee_basis!==body.fee_basis)return false;
 for(const key of ['can_collect_rent','can_sign_leases','can_market'])if(row[key]!==body[key])return false;
 for(const [key,scale] of [['fee_percent',3],['fee_fixed',2],['vat_percent',2],['repair_limit',2],['reserve_amount',2]] as const){
  if(key==='fee_percent'&&body.fee_basis!=='percent_of_collected'||key==='fee_fixed'&&body.fee_basis!=='fixed_monthly')continue;
  if(key==='vat_percent'&&!String(body[key]??'').trim()){if(row[key]!==null&&row[key]!==undefined)return false;continue;}
  if(pmScaled(String(row[key]??''),scale)!==pmScaled(String(body[key]??'0')||'0',scale))return false;
 }return true;
}
/** Include terms: adding terms does not increment the agreement version. */
export function agreementSource(row:Row,review?:AgreementReview){return JSON.stringify([row.id,row.version,row.status,row.owner_party_id,row.starts_on,row.ends_on,(row.units as Row[]??[]).map(u=>[u.id,u.owners]),row.terms,review&&[review.version,review.hold,review.current,review.receiver_on,review.handoffs.map(h=>[h.id,h.status,h.source_version,h.outcome])]]);}
