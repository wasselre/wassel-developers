import {describe,expect,it} from 'vitest';
import {previewPayment} from './paymentPreview';
const due=(id:string,due_on:string,amount:number,allocated=0,extra:Record<string,unknown>={})=>({id,kind:'rent',due_on,amount,allocated,cancelled:false,...extra});
describe('payment preview (mirrors pm_allocate)',()=>{
 it('pays the oldest due first and shows the partial next one and the late balance after',()=>{
  const p=previewPayment([due('b','2026-12-01',7200),due('a','2026-11-01',7200),due('c','2027-01-01',7200)],'10000','2026-12-06')!;
  expect(p.lines.map(line=>[line.due_id,line.take,line.full])).toEqual([['a',7200,true],['b',2800,false]]);
  expect(p.lateAfter).toBe(4400);expect(p.credit).toBe(0);expect(p.openAfter).toBe(4400+7200);
 });
 it('orders one day by kind (opening, deposit, rent, VAT, other) then id, and skips paid or cancelled dues',()=>{
  const p=previewPayment([due('r','2026-11-01',100,0,{kind:'rent'}),due('v','2026-11-01',15,0,{kind:'vat'}),due('o','2026-11-01',50,0,{kind:'opening'}),due('s','2026-11-01',10,0,{kind:'service'}),due('x','2026-10-01',100,100),due('y','2026-10-01',100,0,{cancelled:true})],'1000','2026-12-06')!;
  expect(p.lines.map(line=>line.due_id)).toEqual(['o','r','v','s']);
  expect(p.credit).toBe(825);
 });
 it('counts only what is left of a partly paid due, in halalas',()=>{
  const p=previewPayment([due('a','2026-11-01',100.1,50.05)],'50.05','2026-12-06')!;
  expect(p.lines[0]).toMatchObject({take:50.05,full:true});expect(p.credit).toBe(0);
 });
 it('shows nothing for an empty or non-positive amount',()=>{expect(previewPayment([due('a','2026-11-01',1)],'','2026-12-06')).toBeNull();expect(previewPayment([],'-5','2026-12-06')).toBeNull();});
});
