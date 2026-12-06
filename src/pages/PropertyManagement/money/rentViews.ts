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

/**
 * Collections in order of urgency (pm.rent.urgency, docs/pm-daily-money.md). Every input is a server value from
 * app_pm_rent_accounts: promise_state, follow_up_on, days_late, history and the rules. The fields are absent for a person
 * without the key, and then nothing here changes the list.
 */
export interface CollectionsRules{late_days:number;repeat_late:number;history_months:number}
export const rulesFrom=(value:unknown):CollectionsRules|null=>{const r=(value??null) as Row|null;return r?{late_days:n(r.late_days),repeat_late:n(r.repeat_late),history_months:n(r.history_months)}:null;};

/** The urgency group, first to last: 0 promise due or broken, 1 follow-up due today or earlier, 2 late with no follow-up,
 * 3 late with a later follow-up, 4 not late. */
export function urgencyGroup(lease:Row,account:Row|null,today:string):number{
 const late=leaseOverdue(lease)>0,state=account?.promise_state,follow=String(account?.follow_up_on??'');
 if(state==='due'||state==='broken')return 0;
 if(follow&&today&&follow<=today)return 1;
 if(late)return follow?3:2;
 return 4;
}
/** Sorts a copy of the rows by urgency; ties keep the read's order (lease number). */
export function byUrgency<T extends Row>(rows:T[],accounts:Map<string,Row>,today:string):T[]{
 const key=(row:T)=>{const account=accounts.get(String(row.id))??null;return {group:urgencyGroup(row,account,today),account};};
 return rows.map((row,index)=>({row,index,...key(row)})).sort((a,b)=>{
  if(a.group!==b.group)return a.group-b.group;
  const fa=String(a.account?.follow_up_on??''),fb=String(b.account?.follow_up_on??''),da=n(a.account?.days_late),db=n(b.account?.days_late);
  if(a.group===1||a.group===3){if(fa!==fb)return fa<fb?-1:1;}
  if(a.group<=3){if(da!==db)return db-da;const oa=leaseOverdue(a.row),ob=leaseOverdue(b.row);if(oa!==ob)return ob-oa;}
  if(a.group===4){const na=String(a.account?.next_due_on??''),nb=String(b.account?.next_due_on??'');if(na!==nb){if(!na)return 1;if(!nb)return -1;return na<nb?-1:1;}}
  return a.index-b.index;
 }).map(item=>item.row);
}

export const RENT_CHIPS=['promise_due','no_follow_up','late_long','repeat_late'] as const;
export type RentChip=(typeof RENT_CHIPS)[number];
export const rentChipWords=(chip:RentChip,rules:CollectionsRules):[string,string]=>({
 promise_due:['وعد مستحق','Promise due'] as [string,string],
 no_follow_up:['بلا متابعة','No follow-up'] as [string,string],
 late_long:[`متأخر أكثر من ${rules.late_days} يوماً`,`Late over ${rules.late_days} days`] as [string,string],
 repeat_late:['متكرر التأخر','Often late'] as [string,string],
})[chip];
/** The work chips one lease matches. */
export function rentChipsOf(lease:Row,account:Row|null,rules:CollectionsRules):Set<RentChip>{
 const out=new Set<RentChip>(),late=leaseOverdue(lease)>0,state=account?.promise_state,history=(account?.history??null) as Row|null;
 if(state==='due'||state==='broken')out.add('promise_due');
 if(late&&!account?.follow_up_on&&state!=='due')out.add('no_follow_up');
 if(late&&n(account?.days_late)>rules.late_days)out.add('late_long');
 if(history&&n(history.late)>=rules.repeat_late)out.add('repeat_late');
 return out;
}

export interface OwnerRow{id:string;name:string;late:number;lateLeases:number;leases:number}
/** The owners of the visible leases' units (current shares), the most late first. A unit with two owners counts for both. */
export function rentByOwner(leases:Row[],accounts:Map<string,Row>):OwnerRow[]{
 const groups=new Map<string,OwnerRow>();
 for(const lease of leases){
  const account=accounts.get(String(lease.id))??null,late=leaseOverdue(lease);
  for(const owner of ((account?.owners??[]) as Row[])){
   const id=String(owner.id),group=groups.get(id)??{id,name:String(owner.name??''),late:0,lateLeases:0,leases:0};
   group.leases++;group.late+=late;if(late>0)group.lateLeases++;groups.set(id,group);
  }
 }
 return [...groups.values()].sort((a,b)=>b.late-a.late||a.name.localeCompare(b.name));
}
/** Whether a lease's unit is in a building ('none' means no building) and owned by an owner ('' means any). */
export function inBuildingAndOwner(account:Row|null,building:string,owner:string):boolean{
 const b=(account?.building??null) as Row|null;
 if(building&&(building==='none'?!!b?.id:String(b?.id??'')!==building))return false;
 if(owner&&!((account?.owners??[]) as Row[]).some(o=>String(o.id)===owner))return false;
 return true;
}
