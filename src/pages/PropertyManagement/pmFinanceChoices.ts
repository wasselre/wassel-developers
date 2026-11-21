/** Original 200-row people API, exhausted within its existing role/scope and current authority lifetime. */
import type {PmApi,Row} from '@/lib/propertyManagement/api';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmAuthoritySnapshot} from './designScope';
export async function pmFinanceParties(api:PmApi,role:'contractor'|'owner'){
 const scope=pmAuthoritySnapshot(),values=new Map<string,Row>();let offset=0;
 for(;;){if(scope!==pmAuthoritySnapshot())throw new UserFacingError('');const page=await api.parties({role},offset);if(scope!==pmAuthoritySnapshot())throw new UserFacingError('');for(const row of page.parties)values.set(String(row.id),row);offset+=page.parties.length;if(!page.parties.length||offset>=page.total)return [...values.values()];}
}
