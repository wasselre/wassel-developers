/**
 * The lease collection page's facts (owner, 7 Dec: "little information takes so much space"). Display only: every
 * figure is a sum or a count of what the server already returned (the lease's dues, its balance, its account and,
 * for people who may read the lease, its current version). Nothing here posts, allocates or rounds money.
 */
import type {Row} from '@/lib/propertyManagement/api';

const n=(value:unknown)=>Number(value??0)||0;
const cents=(value:number)=>Math.round(value*100)/100;
/** Rent, VAT and service charge fall due together; deposits and carried-over balances are their own rows. */
const INSTALMENT_KINDS=new Set(['rent','vat','service']);
const KIND_ORDER=['rent','service','vat','deposit','opening'];

export type PeriodStatus='paid'|'late'|'partly'|'open'|'cancelled';
export interface SchedulePeriod{
 [key:string]:unknown;
 id:string;due_on:string;kinds:string[];amount:number;left:number;status:PeriodStatus;
 /** Every live due in it is posted (the old «مرحّل» status), and a wholly cancelled period's reason. */
 posted:boolean;cancel_reason:string;
 /** The dues inside, so the split can still be read; a cancelled part of a live instalment stays listed with its
  * reason and counts in no total. */
 parts:Array<{kind:string;amount:number;left:number;cancelled:boolean;reason:string}>;
}

/** One row per due day for rent, VAT and service together; a deposit or carried-over balance keeps its own row.
 * Cancelled dues count only in a period that is wholly cancelled; in a live one they stay listed, outside the totals. */
export function schedulePeriods(dues:Row[],today:string):SchedulePeriod[]{
 const groups=new Map<string,Row[]>(),seen=new Map<string,number>();
 for(const due of dues){
  const kind=String(due.kind??''),day=String(due.due_on??'');
  // The n-th rent, VAT and service due of one day make one instalment; a second rent due that day starts another row.
  const nth=INSTALMENT_KINDS.has(kind)?(seen.get(day+':'+kind)??0):0;if(INSTALMENT_KINDS.has(kind))seen.set(day+':'+kind,nth+1);
  const key=INSTALMENT_KINDS.has(kind)?'i:'+day+':'+nth:'x:'+String(due.id);
  const list=groups.get(key);if(list)list.push(due);else groups.set(key,[due]);
 }
 const periods:SchedulePeriod[]=[];
 for(const list of groups.values()){
  const live=list.filter(due=>!due.cancelled),counted=live.length?live:list;
  const parts=[...list].sort((a,b)=>KIND_ORDER.indexOf(String(a.kind))-KIND_ORDER.indexOf(String(b.kind))).map(due=>({kind:String(due.kind??''),amount:n(due.amount),left:live.length&&!due.cancelled?n(due.left):0,cancelled:!!due.cancelled,reason:due.cancelled?String(due.cancel_reason??''):''}));
  const inTotals=live.length?parts.filter(part=>!part.cancelled):parts;
  const amount=cents(inTotals.reduce((sum,part)=>sum+part.amount,0)),left=cents(inTotals.reduce((sum,part)=>sum+part.left,0));
  const dueOn=String(list[0]?.due_on??'');
  const status:PeriodStatus=!live.length?'cancelled':left<=0?'paid':dueOn<today?'late':left<amount?'partly':'open';
  periods.push({id:String(counted[0]?.id??''),due_on:dueOn,kinds:inTotals.map(part=>part.kind),amount,left,status,parts,posted:live.length>0&&live.every(due=>!!due.posted),cancel_reason:live.length?'':String(list.find(due=>due.cancel_reason)?.cancel_reason??'')});
 }
 return periods.sort((a,b)=>a.due_on===b.due_on?KIND_ORDER.indexOf(a.kinds[0]??'')-KIND_ORDER.indexOf(b.kinds[0]??''):a.due_on<b.due_on?-1:1);
}

export interface ScheduleTotals{total:number;paid:number;left:number;periods:number;paidPeriods:number;progress:number}
/** The lease's value as scheduled (rent, VAT and service, not cancelled), what of it is paid, and how many instalments. */
export function scheduleTotals(periods:SchedulePeriod[]):ScheduleTotals{
 const instalments=periods.filter(period=>period.status!=='cancelled'&&period.kinds.some(kind=>INSTALMENT_KINDS.has(kind)));
 const total=cents(instalments.reduce((sum,period)=>sum+period.amount,0)),left=cents(instalments.reduce((sum,period)=>sum+period.left,0)),paid=cents(total-left);
 return {total,paid,left,periods:instalments.length,paidPeriods:instalments.filter(period=>period.status==='paid').length,progress:total>0?Math.floor((paid/total)*100):0};
}

const day=(value:string)=>Date.UTC(Number(value.slice(0,4)),Number(value.slice(5,7))-1,Number(value.slice(8,10)));
const DAY=86_400_000;
export interface LeaseTerm{starts_on:string;ends_on:string;months:number;daysLeft:number;ended:boolean;annualRent:number;cycle:string;perInstalment:number}
const PER_YEAR:Record<string,number>={monthly:12,quarterly:4,semiannual:2,annual:1};
/** The current version's term and rent, from the lease read (pm.leasing.view). Null when there is none to read. */
export function leaseTerm(lease:Row|null|undefined,today:string):LeaseTerm|null{
 // The current version; a read without it falls back to the newest version listed (versions come newest first).
 const current=((lease?.current??((lease?.versions as Row[]|undefined)?.[0]))??null) as Row|null;
 const starts=String(current?.starts_on??lease?.starts_on??'').slice(0,10),ends=String(lease?.ended_on??current?.ends_on??lease?.ends_on??'').slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(starts)||!/^\d{4}-\d{2}-\d{2}$/.test(ends))return null;
 // Whole months from the start to the day after the end: 1 Jan – 31 Dec is 12 months.
 const after=new Date(day(ends)+DAY),[sy,sm,sd]=[Number(starts.slice(0,4)),Number(starts.slice(5,7)),Number(starts.slice(8,10))];
 const months=Math.max(0,(after.getUTCFullYear()-sy)*12+(after.getUTCMonth()+1-sm)-(after.getUTCDate()<sd?1:0));
 const daysLeft=Math.round((day(ends)-day(today))/DAY),cycle=String(current?.payment_cycle??''),annualRent=n(current?.annual_rent);
 return {starts_on:starts,ends_on:ends,months,daysLeft:Math.max(0,daysLeft),ended:daysLeft<0||!!lease?.ended_on,annualRent,cycle,perInstalment:PER_YEAR[cycle]?cents(annualRent/PER_YEAR[cycle]):0};
}
