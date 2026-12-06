import {describe,expect,it} from 'vitest';
import {RENT_STATUSES,rentByBuilding,rentStatusCounts,rentStatusFrom,rentStatusesOf} from './rentViews';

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
