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

/** A payment the tenant handed in is waiting for the accountant's check (the reminder card leaves these out too). */
const awaitsVerification=(lease:Row,account:Row|null)=>n(((lease.balance??{}) as Row).pending_receipts)>0||n(account?.pending_count)>0;
/** The urgency group, first to last: 0 promise due or broken, 1 late with a follow-up due today or earlier, 2 late with no
 * follow-up and nothing awaiting verification, 3 late with a later follow-up or a payment awaiting verification, 4 not
 * late. The server sends a follow-up day only while the lease is late; the late check here holds the same rule. */
export function urgencyGroup(lease:Row,account:Row|null,today:string):number{
 const late=leaseOverdue(lease)>0,state=account?.promise_state,follow=String(account?.follow_up_on??'');
 if(state==='due'||state==='broken')return 0;
 if(!late)return 4;
 if(follow&&today&&follow<=today)return 1;
 return follow||awaitsVerification(lease,account)?3:2;
}
/** Arabic counted nouns: 1 one, 2 two, 3–10 plural, 11+ singular accusative. */
export const arCount=(count:number,[one,two,few,many]:[string,string,string,string])=>count===1?one:count===2?two:count>=3&&count<=10?`${count} ${few}`:`${count} ${many}`;
export const arDays=(count:number)=>arCount(count,['يوم واحد','يومان','أيام','يوماً']);
/**
 * Why a row sits where it does in the urgency order, in words: the promise, the follow-up day, or that nobody follows it
 * up. `day` formats a date. Null for a row with nothing to work (group 4).
 */
/** The same reason as a status tag of two or three words (P13.S5.2: one line); the sentence goes beside it for reading. */
export function urgencyShort(lease:Row,account:Row|null,today:string):[string,string]|null{
 const group=urgencyGroup(lease,account,today),follow=String(account?.follow_up_on??'');
 if(group===0)return account?.promise_state==='broken'?['وعد لم يُوفَ','Promise broken']:['وعد حلّ','Promise due'];
 if(group===1)return follow===today?['متابعة اليوم','Follow up today']:['متابعة فاتت','Follow-up missed'];
 if(group===2)return ['بلا متابعة','No follow-up'];
 if(group===3)return follow?['متابعة لاحقة','Follow-up set']:['بانتظار التحقق','Awaiting verification'];
 return null;
}
/** `withDays` false leaves out «· متأخر N يوماً» where the same days already show in the late cell (P13.S2.2). */
export function urgencyReason(lease:Row,account:Row|null,today:string,day:(value:string)=>string,withDays=true):[string,string]|null{
 const group=urgencyGroup(lease,account,today),follow=String(account?.follow_up_on??''),late=n(account?.days_late),promised=String((account?.promise as Row|null)?.promised_on??'');
 const lateWords:[string,string]=late>0&&withDays?[` · متأخر ${arDays(late)}`,` · ${late} ${late===1?'day':'days'} late`]:['',''];
 if(group===0){
  if(account?.promise_state==='broken')return ['وعد بالسداد لم يُوفَ'+lateWords[0],'Promise to pay broken'+lateWords[1]];
  return promised&&promised<today?[`وعد بالسداد حلّ في ${day(promised)}`+lateWords[0],`Promise to pay was due ${day(promised)}`+lateWords[1]]:['وعد بالسداد يحلّ اليوم'+lateWords[0],'Promise to pay due today'+lateWords[1]];
 }
 if(group===1)return follow===today?['متابعة اليوم'+lateWords[0],'Follow up today'+lateWords[1]]:[`متابعة فاتت منذ ${day(follow)}`+lateWords[0],`Follow-up was due ${day(follow)}`+lateWords[1]];
 if(group===2)return ['بلا متابعة'+lateWords[0],'No follow-up'+lateWords[1]];
 if(group===3)return follow?[`المتابعة التالية ${day(follow)}`+lateWords[0],`Next follow-up ${day(follow)}`+lateWords[1]]:['دفعة بانتظار التحقق'+lateWords[0],'Payment awaiting verification'+lateWords[1]];
 return null;
}
/** "Late on N of M payments in the last 12 months", or "Paid on time" when none was late. Null without a history. */
export function historyWords(history:Row|null|undefined,rules:CollectionsRules):[string,string]|null{
 const late=n(history?.late),of=n(history?.of),months=rules.history_months;
 if(!history||!of)return null;
 const monthsAr=arCount(months,['شهر واحد','شهرين','أشهر','شهراً']),monthsEn=`${months} ${months===1?'month':'months'}`;
 if(!late)return [`سدّد في الموعد خلال ${monthsAr}`,`Paid on time in the last ${monthsEn}`];
 return [`متأخر في ${late} من ${arCount(of,['دفعة واحدة','دفعتين','دفعات','دفعة'])} خلال ${monthsAr}`,`Late on ${late} of ${of} ${of===1?'payment':'payments'} in the last ${monthsEn}`];
}
/**
 * The 12-month history as a short cell («1 من 3», «في الموعد») for its own column (P13.S5.2); the full sentence from
 * historyWords stays as its hover title and in the opened record.
 */
export function historyShort(history:Row|null|undefined):[string,string]|null{
 const late=n(history?.late),of=n(history?.of);
 if(!history||!of)return null;
 return late?[`${late} من ${of}`,`${late} of ${of}`]:['في الموعد','On time'];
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
 promise_due:['وعد حلّ موعده','Promise date reached'] as [string,string],
 no_follow_up:['بلا متابعة','No follow-up'] as [string,string],
 late_long:[`تأخير يتجاوز ${arDays(rules.late_days)}`,`Over ${rules.late_days} days late`] as [string,string],
 repeat_late:['متكرر التأخر','Often late'] as [string,string],
})[chip];
/** The work chips one lease matches. "No follow-up" leaves out a lease whose payment awaits verification. */
export function rentChipsOf(lease:Row,account:Row|null,rules:CollectionsRules):Set<RentChip>{
 const out=new Set<RentChip>(),late=leaseOverdue(lease)>0,state=account?.promise_state,history=(account?.history??null) as Row|null;
 if(state==='due'||state==='broken')out.add('promise_due');
 if(late&&!account?.follow_up_on&&state!=='due'&&!awaitsVerification(lease,account))out.add('no_follow_up');
 if(late&&n(account?.days_late)>rules.late_days)out.add('late_long');
 if(history&&n(history.late)>=rules.repeat_late)out.add('repeat_late');
 return out;
}

export interface OwnerRow{id:string;name:string;late:number;lateLeases:number;leases:number}
/** The owners of the visible leases' units (current shares), the most late first. A unit with two owners counts as a
 * lease for both; its late amount counts by each owner's share (a 50% owner carries half). */
export function rentByOwner(leases:Row[],accounts:Map<string,Row>):OwnerRow[]{
 const groups=new Map<string,OwnerRow>();
 for(const lease of leases){
  const account=accounts.get(String(lease.id))??null,late=leaseOverdue(lease);
  for(const owner of ((account?.owners??[]) as Row[])){
   const id=String(owner.id),group=groups.get(id)??{id,name:String(owner.name??''),late:0,lateLeases:0,leases:0};
   const share=owner.share===undefined||owner.share===null?100:n(owner.share);
   group.leases++;group.late+=Math.round(late*share)/100;if(late>0)group.lateLeases++;groups.set(id,group);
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
