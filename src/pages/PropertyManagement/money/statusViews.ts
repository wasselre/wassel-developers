/**
 * Status tabs with counts for a list (change 8, docs/pm-daily-money.md): every status the record type has, in its fixed
 * order, zero included, then "All". The statuses and their words are the records' own (labels.ts); the counts are of
 * the rows the person's read returned, so they follow own/team/all exactly as the list does.
 */
import type {Row} from '@/lib/propertyManagement/api';
import type {ListView} from '@/components/ui/standard/ListControls';
type Words=Record<string,[string,string]>;
export interface StatusViewOptions{
 /** Statuses the read left out (closed enquiries while "Show closed" is off): no count, never a false zero. */
 unread?:readonly string[];
 /** Statuses the read holds only for a recent period, with that period's words, so the count says what it covers. */
 window?:{statuses:readonly string[];words:[string,string]};
}
export function statusViews(rows:Row[],statuses:readonly string[],words:Words,isAr:boolean,options:StatusViewOptions={}):ListView[]{
 const count=(status:string)=>rows.filter(row=>row.status===status).length,label=(status:string)=>{const pair=words[status],base=pair?pair[isAr?0:1]:status;return options.window?.statuses.includes(status)?`${base} · ${options.window.words[isAr?0:1]}`:base;};
 return [...statuses.map(status=>options.unread?.includes(status)?{key:status,label:label(status)}:{key:status,label:label(status),count:count(status)}),{key:'all',label:isAr?'الكل':'All',count:rows.length}];
}
export const BILL_WINDOW={statuses:['paid','cancelled'],words:['آخر 90 يوماً','last 90 days'] as [string,string]};
export const APPLICATION_WINDOW={statuses:['approved','rejected','withdrawn'],words:['آخر 60 يوماً','last 60 days'] as [string,string]};
export const CLOSED_ENQUIRY_STATUSES=['won','lost'] as const;
/** The rows on one tab; '' or 'all' (or a status the list does not have) keeps every row. */
export function onStatus<T extends Row>(rows:T[],view:string,statuses:readonly string[]):T[]{return view&&view!=='all'&&statuses.includes(view)?rows.filter(row=>row.status===view):rows;}
export const BILL_STATUSES=['draft','posted','paid','cancelled'] as const;
export const ENQUIRY_STATUSES=['new','contacted','viewing','applied','won','lost'] as const;
export const APPLICATION_STATUSES=['submitted','approved','rejected','withdrawn'] as const;
