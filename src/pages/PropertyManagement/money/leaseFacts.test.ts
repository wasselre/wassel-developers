import {describe,expect,it} from 'vitest';
import {leaseTerm,schedulePeriods,scheduleTotals} from './leaseFacts';

const dues=[
 {id:'r1',due_on:'2026-01-01',kind:'rent',amount:'10000',left:'0'},
 {id:'s1',due_on:'2026-01-01',kind:'service',amount:'500',left:'0'},
 {id:'v1',due_on:'2026-01-01',kind:'vat',amount:'1500',left:'0'},
 {id:'d1',due_on:'2026-01-01',kind:'deposit',amount:'5000',left:'0'},
 {id:'r2',due_on:'2026-04-01',kind:'rent',amount:'10000',left:'4000'},
 {id:'s2',due_on:'2026-04-01',kind:'service',amount:'500',left:'500'},
 {id:'r3',due_on:'2026-07-01',kind:'rent',amount:'10000',left:'10000'},
 {id:'r4',due_on:'2026-10-01',kind:'rent',amount:'10000',left:'6000'},
 {id:'r5',due_on:'2027-01-01',kind:'rent',amount:'10000',left:'10000',cancelled:true},
];

describe('schedulePeriods',()=>{
 const periods=schedulePeriods(dues,'2026-08-15');
 it('puts rent, service and VAT of one day in one row and keeps the deposit apart',()=>{
  expect(periods.map(p=>[p.due_on,p.kinds.join('+')])).toEqual([['2026-01-01','rent+service+vat'],['2026-01-01','deposit'],['2026-04-01','rent+service'],['2026-07-01','rent'],['2026-10-01','rent'],['2027-01-01','rent']]);
 });
 it('sums the row and says late as a status, not an extra line',()=>{
  expect(periods[0]).toMatchObject({amount:12000,left:0,status:'paid'});
  expect(periods[2]).toMatchObject({amount:10500,left:4500,status:'late'});
  expect(periods[3].status).toBe('late');
  expect(periods[4]).toMatchObject({status:'partly'});
  expect(periods[5]).toMatchObject({status:'cancelled',left:0});
 });
 it('an unpaid future instalment is open',()=>{
  expect(schedulePeriods([{id:'a',due_on:'2026-09-01',kind:'rent',amount:'100',left:'100'}],'2026-08-15')[0].status).toBe('open');
 });
});

describe('schedulePeriods, repeated kinds',()=>{
 it('two rent dues on one day stay two rows, each with its own VAT',()=>{
  const dues=[{id:'r1',kind:'rent',due_on:'2026-02-01',amount:1000,left:1000},{id:'v1',kind:'vat',due_on:'2026-02-01',amount:150,left:150},{id:'r2',kind:'rent',due_on:'2026-02-01',amount:1000,left:0},{id:'v2',kind:'vat',due_on:'2026-02-01',amount:150,left:0}];
  const periods=schedulePeriods(dues,'2026-01-15');
  expect(periods.map(period=>[period.kinds.join('+'),period.amount,period.left])).toEqual([['rent+vat',1150,1150],['rent+vat',1150,0]]);
 });
});
describe('cancelled parts of a live instalment',()=>{
 it('stay listed with their reason, outside the amount and the left',()=>{
  const dues=[
   {id:'r',kind:'rent',due_on:'2026-03-01',amount:'1000',left:'400'},
   {id:'v',kind:'vat',due_on:'2026-03-01',amount:'150',left:'150',cancelled:true,cancel_reason:'Exempt'},
  ];
  const [period]=schedulePeriods(dues,'2026-02-01');
  expect([period.amount,period.left,period.kinds,period.status]).toEqual([1000,400,['rent'],'partly']);
  expect(period.parts).toEqual([{kind:'rent',amount:1000,left:400,cancelled:false,reason:''},{kind:'vat',amount:150,left:0,cancelled:true,reason:'Exempt'}]);
 });
});
describe('scheduleTotals',()=>{
 it('counts instalments only (no deposit, no cancelled) and what is paid of them',()=>{
  expect(scheduleTotals(schedulePeriods(dues,'2026-08-15'))).toEqual({total:42500,paid:22000,left:20500,periods:4,paidPeriods:1,progress:51});
 });
 it('an empty schedule is zero, not a division by zero',()=>{
  expect(scheduleTotals([])).toEqual({total:0,paid:0,left:0,periods:0,paidPeriods:0,progress:0});
 });
});

describe('leaseTerm',()=>{
 const lease={starts_on:'2026-01-01',ends_on:'2026-12-31',current:{starts_on:'2026-01-01',ends_on:'2026-12-31',annual_rent:'40000',payment_cycle:'quarterly'}};
 it('reads the term, the days left and the rent per instalment',()=>{
  expect(leaseTerm(lease,'2026-12-01')).toEqual({starts_on:'2026-01-01',ends_on:'2026-12-31',months:12,daysLeft:30,ended:false,annualRent:40000,cycle:'quarterly',perInstalment:10000});
 });
 it('a finished lease has no days left and is ended',()=>{
  expect(leaseTerm(lease,'2027-02-01')).toMatchObject({daysLeft:0,ended:true});
  expect(leaseTerm({...lease,ended_on:'2026-06-30'},'2026-07-02')).toMatchObject({ends_on:'2026-06-30',ended:true,months:6});
 });
 it('no lease read, no term',()=>{
  expect(leaseTerm(null,'2026-01-01')).toBeNull();
  expect(leaseTerm({},'2026-01-01')).toBeNull();
 });
});
