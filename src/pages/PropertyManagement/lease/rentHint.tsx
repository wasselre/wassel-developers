/** The yearly-rent field's hint with the rent rule's line inside it, so the line sits under the rent and is read with that
 * field (UI-RC-3); the amount in words otherwise, as before. */
import {useContext,type ReactNode} from 'react';
import {leaseMoneyWords} from '../leaseDesign';
import {rentCeilingNote,startingRentHint} from './startingRent';
import {LeasePagesApiContext} from './leasePagesApi';
import {usePmLoad} from '../parts';
import {usePmText} from '../standardPm';
import './lease.css';

type Unit=Record<string,unknown>|null|undefined;
export function rentHint(unit:Unit,value:string,language:'ar'|'en'):ReactNode{
 const note=rentCeilingNote(unit,value,language),base=startingRentHint(unit,value,language);
 if(!note)return base??leaseMoneyWords(value,language);
 const refuse=(unit?.rent_ceiling as Record<string,unknown>|null|undefined)?.refuses===true;
 return <>{base&&<span className="pm-lease-hint">{base}</span>}<span className={'pm-lease-ceiling'+(refuse?' pm-lease-ceiling--refuse':'')} data-rent-rule="">{note}</span></>;
}

/** The rent rule for a lease's waiting version or a new amendment, read once for the approver and the version editor (BW-RC-2).
 * Null while it loads or when it cannot be read: approval itself still applies the rule on the server. */
export function useLeaseRentRule(lease:string):Record<string,unknown>|null{
 const pages=useContext(LeasePagesApiContext),read=usePmLoad(()=>pages.leaseRentCeiling(lease),[lease]);
 return read.data??null;
}

/** The approver's line: the waiting version's rent against the rule, as the lease forms say it (BW-RC-2). */
export function LeaseRentRuleLine({lease}:{lease:string}){
 const {language}=usePmText(),rule=useLeaseRentRule(lease);
 const note=rule?rentCeilingNote({rent_ceiling:rule},String(rule.annual_rent??''),language):undefined;
 return note?<p className={'pm-standard__note pm-lease-ceiling'+(rule?.refuses===true?' pm-lease-ceiling--refuse':'')} data-rent-rule="">{note}</p>:null;
}
