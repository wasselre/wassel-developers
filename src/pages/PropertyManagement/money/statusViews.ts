/**
 * Status tabs with counts for a list (change 8, docs/pm-daily-money.md): every status the record type has, in its fixed
 * order, zero included, then "All". The statuses and their words are the records' own (labels.ts); the counts are of
 * the rows the person's read returned, so they follow own/team/all exactly as the list does.
 */
import type {Row} from '@/lib/propertyManagement/api';
import type {ListView} from '@/components/ui/standard/ListControls';
type Words=Record<string,[string,string]>;
export function statusViews(rows:Row[],statuses:readonly string[],words:Words,isAr:boolean):ListView[]{
 const count=(status:string)=>rows.filter(row=>row.status===status).length,label=(status:string)=>{const pair=words[status];return pair?pair[isAr?0:1]:status;};
 return [...statuses.map(status=>({key:status,label:label(status),count:count(status)})),{key:'all',label:isAr?'الكل':'All',count:rows.length}];
}
/** The rows on one tab; '' or 'all' (or a status the list does not have) keeps every row. */
export function onStatus<T extends Row>(rows:T[],view:string,statuses:readonly string[]):T[]{return view&&view!=='all'&&statuses.includes(view)?rows.filter(row=>row.status===view):rows;}
export const BILL_STATUSES=['draft','posted','paid','cancelled'] as const;
export const ENQUIRY_STATUSES=['new','contacted','viewing','applied','won','lost'] as const;
export const APPLICATION_STATUSES=['submitted','approved','rejected','withdrawn'] as const;
