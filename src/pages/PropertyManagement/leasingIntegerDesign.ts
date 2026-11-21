/** Receipt comparison for original pm_num(...)::integer counters. Submitted text is never rewritten. */
import {leaseDecimalKey} from './leaseDesign';
export function leasingReadInteger(raw:unknown):bigint|null|undefined{
 const key=leaseDecimalKey(raw);if(key===null||key===undefined)return key;if(key==='0')return 0n;
 const parts=/^(-?)(\d+)e(-?\d+)$/.exec(key);if(!parts)return undefined;
 const negative=parts[1]==='-',digits=parts[2]!,exponent=Number(parts[3]),places=digits.length+exponent;
 if(places>10)return undefined;
 let rounded=places<0?0n:places===0?digits[0]!>='5'?1n:0n:BigInt(digits.slice(0,places).padEnd(places,'0'))+(places<digits.length&&digits[places]!>='5'?1n:0n);
 if(negative)rounded=-rounded;return rounded< -2147483648n||rounded>2147483647n?undefined:rounded;
}
