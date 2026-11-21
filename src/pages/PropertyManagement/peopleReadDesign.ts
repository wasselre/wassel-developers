/** Restore the already-loaded list window through the original 200-row/offset reader. */
import type {PmApi,Row} from '@/lib/propertyManagement/api';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
export {pmRecordReadLost as partyReadLost} from './designScope';
export async function readPeopleWindow(api:PmApi,filters:Row,loaded:number,current:()=>boolean){
 if(!current())throw new UserFacingError('');let result=await api.parties(filters),offset=result.parties.length;
 while(offset<loaded&&offset<result.total){if(!current())throw new UserFacingError('');const next=await api.parties(filters,offset);if(!current())throw new UserFacingError('');if(!next.parties.length)break;result={...next,parties:[...result.parties,...next.parties]};offset+=next.parties.length;}
 return result;
}
