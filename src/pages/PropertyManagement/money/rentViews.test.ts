import {describe,expect,it} from 'vitest';
import {RENT_STATUSES,byUrgency,inBuildingAndOwner,rentByBuilding,rentByOwner,rentChipsOf,rentChipWords,rentStatusCounts,rentStatusFrom,rentStatusesOf,rulesFrom,urgencyGroup,urgencyReason,urgencyShort,historyWords,arDays} from './rentViews';

const lease=(id:string,overdue:number,extra:Record<string,unknown>={})=>({id,has_schedule:true,balance:{overdue,pending_receipts:0},...extra});
describe('Collections by status',()=>{
 it('puts a lease in every tab its server values say, and always in All',()=>{
  expect([...rentStatusesOf(lease('a',100),{partial:true,promise:{id:'p'},week_left:0,pending_count:1})].sort()).toEqual(['all','late','partial','pending','promise']);
  expect([...rentStatusesOf(lease('b',0),{week_left:500})].sort()).toEqual(['all','paid','week']);
  // No schedule yet: not "paid to date".
  expect([...rentStatusesOf(lease('c',0,{has_schedule:false}),null)]).toEqual(['all']);
 });
 it('counts every tab, zero included, in the fixed order',()=>{
  const counts=rentStatusCounts([lease('a',100),lease('b',0)],new Map([['a',{partial:true}],['b',{week_left:0}]]));
  expect(Object.keys(counts)).toEqual([...RENT_STATUSES]);
  expect(counts).toEqual({late:1,week:0,partial:1,promise:0,pending:0,paid:1,all:2});
 });
 it('reads an unknown status from the URL as All',()=>{expect(rentStatusFrom('late')).toBe('late');expect(rentStatusFrom('nope')).toBe('all');});
 it('sums per building with the most late first',()=>{
  const b1={id:'b1',name:'One'},b2={id:'b2',name:'Two'};
  const rows=rentByBuilding([lease('a',100),lease('b',0),lease('c',900),lease('d',0)],new Map([['a',{building:b1,month_due:1000,month_paid:200}],['b',{building:b1,month_due:500,month_paid:500}],['c',{building:b2,month_due:900,month_paid:0}],['d',{building:null}]]));
  expect(rows.map(row=>[row.id,row.late,row.lateLeases,row.monthDue,row.monthPaid,row.leases])).toEqual([['b2',900,1,900,0,1],['b1',100,1,1500,700,2],['',0,0,0,0,1]]);
 });
});

describe('Collections in order of urgency',()=>{
 const today='2026-12-07',rules=rulesFrom({late_days:30,repeat_late:3,history_months:12})!;
 it('groups: promise due or broken, follow-up due, late with none, late with a later one, not late',()=>{
  expect(urgencyGroup(lease('a',100),{promise_state:'due'},today)).toBe(0);
  expect(urgencyGroup(lease('a',100),{promise_state:'broken'},today)).toBe(0);
  expect(urgencyGroup(lease('a',100),{follow_up_on:'2026-12-07'},today)).toBe(1);
  // A paid lease with an old follow-up day is not late: the day no longer ranks it.
  expect(urgencyGroup(lease('a',0),{follow_up_on:'2026-12-01'},today)).toBe(4);
  // A payment awaiting verification goes after the late leases nobody follows up.
  expect(urgencyGroup(lease('a',100),{pending_count:1},today)).toBe(3);
  expect(urgencyGroup(lease('a',100),{},today)).toBe(2);
  expect(urgencyGroup(lease('a',100),{follow_up_on:'2026-12-20'},today)).toBe(3);
  expect(urgencyGroup(lease('a',0),{},today)).toBe(4);
  // An approved lease that has not started is not late, as Today counts it.
  expect(urgencyGroup(lease('a',100,{status:'approved'}),{},today)).toBe(4);
 });
 it('sorts within a group: earliest follow-up, then most days late and the larger amount, then the nearest next due',()=>{
  const rows=[lease('n1',0),lease('l1',500),lease('l2',900),lease('f1',100),lease('f2',100),lease('p',50),lease('n2',0),lease('later',100)];
  const accounts=new Map<string,Record<string,unknown>>([
   ['n1',{next_due_on:'2026-12-20'}],['n2',{next_due_on:'2026-12-10'}],
   ['l1',{days_late:40}],['l2',{days_late:40}],['f1',{follow_up_on:'2026-12-05',days_late:10}],['f2',{follow_up_on:'2026-12-01',days_late:5}],
   ['p',{promise_state:'due',days_late:3}],['later',{follow_up_on:'2026-12-30',days_late:60}],
  ]);
  expect(byUrgency(rows,accounts,today).map(row=>row.id)).toEqual(['p','f2','f1','l2','l1','later','n2','n1']);
 });
 it('without the urgency fields only lateness orders the rows, as the list already does',()=>{
  const rows=[lease('a',0),lease('b',100),lease('c',0)];
  expect(byUrgency(rows,new Map(),today).map(row=>row.id)).toEqual(['b','a','c']);
 });
 it('matches the four chips from server values and the rules',()=>{
  const all=rentChipsOf(lease('a',100),{promise_state:'broken',days_late:45,history:{late:3,of:12}},rules);
  expect([...all].sort()).toEqual(['late_long','no_follow_up','promise_due','repeat_late']);
  expect([...rentChipsOf(lease('a',100),{follow_up_on:'2026-12-09',days_late:30,history:{late:2,of:12}},rules)]).toEqual([]);
  expect([...rentChipsOf(lease('a',0),{history:{late:4,of:12}},rules)]).toEqual(['repeat_late']);
  expect([...rentChipsOf(lease('a',100),{pending_count:1},rules)]).toEqual([]);
  expect(rentChipWords('late_long',rules)).toEqual(['تأخير يتجاوز 30 يوماً','Over 30 days late']);
 });
 it('ranks owners by late amount and counts a two-owner unit for both',()=>{
  const o1={id:'o1',name:'Alpha'},o2={id:'o2',name:'Beta'};
  const rows=rentByOwner([lease('a',100),lease('b',300),lease('c',0)],new Map([['a',{owners:[o1]}],['b',{owners:[o1,o2]}],['c',{owners:[o2]}]]));
  expect(rows.map(row=>[row.id,row.late,row.lateLeases,row.leases])).toEqual([['o1',400,2,2],['o2',300,1,2]]);
  // Shares weigh the late amount, not the lease count.
  const shared=rentByOwner([lease('a',1000)],new Map([['a',{owners:[{...o1,share:'25'},{...o2,share:75}]}]]));
  expect(shared.map(row=>[row.id,row.late,row.leases])).toEqual([['o2',750,1],['o1',250,1]]);
 });
 it('filters by building (or no building) and by owner',()=>{
  const account={building:{id:'b1'},owners:[{id:'o1'}]};
  expect(inBuildingAndOwner(account,'b1','o1')).toBe(true);
  expect(inBuildingAndOwner(account,'b2','')).toBe(false);
  expect(inBuildingAndOwner(account,'','o2')).toBe(false);
  expect(inBuildingAndOwner({building:null},'none','')).toBe(true);
  expect(inBuildingAndOwner(account,'none','')).toBe(false);
  expect(inBuildingAndOwner(null,'','')).toBe(true);
 });
 it('says why each row sits where it does',()=>{
  const day=(value:string)=>value.slice(5);
  expect(urgencyReason(lease('a',100),{promise_state:'due',promise:{promised_on:today},days_late:10},today,day)).toEqual(['وعد بالسداد يحلّ اليوم · متأخر 10 أيام','Promise to pay due today · 10 days late']);
  expect(urgencyReason(lease('a',100),{promise_state:'broken',days_late:1},today,day)?.[0]).toBe('وعد بالسداد لم يُوفَ · متأخر يوم واحد');
  expect(urgencyReason(lease('a',100),{follow_up_on:today,days_late:2},today,day)?.[1]).toBe('Follow up today · 2 days late');
  expect(urgencyReason(lease('a',100),{follow_up_on:'2026-12-13',days_late:70},today,day)?.[0]).toBe('المتابعة التالية 12-13 · متأخر 70 يوماً');
  expect(urgencyReason(lease('a',100),{days_late:70},today,day)?.[0]).toBe('بلا متابعة · متأخر 70 يوماً');
  expect(urgencyReason(lease('a',100),{pending_count:1},today,day)?.[1]).toBe('Payment awaiting verification');
  expect(urgencyReason(lease('a',0),{},today,day)).toBeNull();
  expect(urgencyReason(lease('a',100),{days_late:70},today,day,false)).toEqual(['بلا متابعة','No follow-up']);
 });
 it('words the history with Arabic counting, and on-time payers plainly',()=>{
  expect(historyWords({late:1,of:3},rules)).toEqual(['متأخر في 1 من 3 دفعات خلال 12 شهراً','Late on 1 of 3 payments in the last 12 months']);
  expect(historyWords({late:2,of:2},rules)?.[0]).toBe('متأخر في 2 من دفعتين خلال 12 شهراً');
  expect(historyWords({late:3,of:12},rules)?.[0]).toBe('متأخر في 3 من 12 دفعة خلال 12 شهراً');
  expect(historyWords({late:0,of:12},rules)).toEqual(['سدّد في الموعد خلال 12 شهراً','Paid on time in the last 12 months']);
  expect(historyWords({late:0,of:0},rules)).toBeNull();
  expect([arDays(1),arDays(2),arDays(5),arDays(30)]).toEqual(['يوم واحد','يومان','5 أيام','30 يوماً']);
 });
});

describe('urgencyShort',()=>{
 const today='2026-12-07',row=(late:number)=>({id:'a',balance:{overdue:late}});
 it('names each urgency group in a few words, and nothing for a row with nothing to work',()=>{
  expect(urgencyShort(row(100),{promise_state:'due'},today)).toEqual(['وعد حلّ','Promise due']);
  expect(urgencyShort(row(100),{promise_state:'broken'},today)).toEqual(['وعد لم يُوفَ','Promise broken']);
  expect(urgencyShort(row(100),{follow_up_on:today},today)).toEqual(['متابعة اليوم','Follow up today']);
  expect(urgencyShort(row(100),{follow_up_on:'2026-12-01'},today)).toEqual(['متابعة فاتت','Follow-up missed']);
  expect(urgencyShort(row(100),{},today)).toEqual(['بلا متابعة','No follow-up']);
  expect(urgencyShort(row(100),{follow_up_on:'2026-12-20'},today)).toEqual(['متابعة لاحقة','Follow-up set']);
  expect(urgencyShort(row(0),{},today)).toBeNull();
 });
});
