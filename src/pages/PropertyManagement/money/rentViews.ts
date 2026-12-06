/**
 * Collections by status (change 8, docs/pm-daily-money.md). Every status comes from the rent read's own server values
 * (app_pm_rent's balance and app_pm_rent_accounts); nothing here computes a balance. A lease can sit in more than one
 * tab (a late lease with an open promise is in both), and every tab is always shown, even at zero.
 */
import type {Row} from '@/lib/propertyManagement/api';

export const RENT_STATUSES=['late','week','partial','promise','pending','paid','all'] as const;
export type RentStatus=(typeof RENT_STATUSES)[number];
export const RENT_STATUS_WORDS:Record<RentStatus,[string,string]>={
 late:['متأخر','Late'],week:['هذا الأسبوع','This week'],partial:['مدفوع جزئياً','Partly paid'],promise:['وعد بالسداد','Promise to pay'],
 pending:['بانتظار التحقق','Awaiting verification'],paid:['مسدد حتى اليوم','Paid to date'],all:['الكل','All'],
};
const n=(value:unknown)=>Number(value??0)||0;
/** Late is counted as Today counts it (app_pm_today_money): a running or finished lease with overdue rent. An approved
 * lease that has not started is not late yet. */
const LATE_STATUSES=['active','ended','terminated'];
export const leaseOverdue=(lease:Row)=>lease.status===undefined||LATE_STATUSES.includes(String(lease.status))?n((lease.balance as Row|null)?.overdue):0;

/** The tabs one lease belongs to. `account` is its app_pm_rent_accounts row (null while that read is not in). */
export function rentStatusesOf(lease:Row,account:Row|null):Set<RentStatus>{
 const balance=(lease.balance??{}) as Row,out=new Set<RentStatus>(['all']),late=leaseOverdue(lease)>0;
 if(late)out.add('late');
 if(account&&n(account.week_left)>0)out.add('week');
 if(account?.partial)out.add('partial');
 if(account?.promise)out.add('promise');
 if(n(balance.pending_receipts)>0||n(account?.pending_count)>0)out.add('pending');
 if(!late&&lease.has_schedule)out.add('paid');
 return out;
}

/** Each tab with its count, in the fixed order, zero included. */
export function rentStatusCounts(leases:Row[],accounts:Map<string,Row>):Record<RentStatus,number>{
 const counts=Object.fromEntries(RENT_STATUSES.map(status=>[status,0])) as Record<RentStatus,number>;
 for(const lease of leases)for(const status of rentStatusesOf(lease,accounts.get(String(lease.id))??null))counts[status]++;
 return counts;
}

/** A status from the URL, or 'all' for anything unknown. */
export const rentStatusFrom=(value:string):RentStatus=>(RENT_STATUSES as readonly string[]).includes(value)?value as RentStatus:'all';

export interface BuildingRow extends Row{id:string;building:Row|null;leases:number;late:number;lateLeases:number;monthDue:number;monthPaid:number}
/**
 * "By building": the accounts summed per building, the most late first. Sums of the server's own amounts only; a lease
 * whose unit has no building is grouped under "No building".
 */
export function rentByBuilding(leases:Row[],accounts:Map<string,Row>):BuildingRow[]{
 const groups=new Map<string,BuildingRow>();
 for(const lease of leases){
  const account=accounts.get(String(lease.id))??null,building=(account?.building??null) as Row|null,id=building?.id?String(building.id):'',late=leaseOverdue(lease);
  const group=groups.get(id)??{id,building,leases:0,late:0,lateLeases:0,monthDue:0,monthPaid:0};
  group.leases++;group.late+=late;if(late>0)group.lateLeases++;group.monthDue+=n(account?.month_due);group.monthPaid+=n(account?.month_paid);
  groups.set(id,group);
 }
 return [...groups.values()].sort((a,b)=>b.late-a.late||b.monthDue-a.monthDue||String(a.building?.name??'').localeCompare(String(b.building?.name??'')));
}
