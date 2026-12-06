import {describe,expect,it} from 'vitest';
import {BILL_STATUSES,BILL_WINDOW,CLOSED_ENQUIRY_STATUSES,ENQUIRY_STATUSES,onStatus,statusViews} from './statusViews';
const words={draft:['مسودة','Draft'],posted:['مرحّل','Posted'],paid:['مدفوع','Paid'],cancelled:['ملغى','Cancelled']} as Record<string,[string,string]>;
describe('status tabs',()=>{
 it('shows every status with its count, zero included, then All',()=>{
  const rows=[{id:'1',status:'draft'},{id:'2',status:'posted'},{id:'3',status:'posted'}];
  expect(statusViews(rows,BILL_STATUSES,words,false)).toEqual([{key:'draft',label:'Draft',count:1},{key:'posted',label:'Posted',count:2},{key:'paid',label:'Paid',count:0},{key:'cancelled',label:'Cancelled',count:0},{key:'all',label:'All',count:3}]);
  expect(statusViews([],BILL_STATUSES,words,true).map(view=>view.label)).toEqual(['مسودة','مرحّل','مدفوع','ملغى','الكل']);
 });
 it('filters by one status and keeps every row for All or an unknown tab',()=>{
  const rows=[{id:'1',status:'draft'},{id:'2',status:'posted'}];
  expect(onStatus(rows,'posted',BILL_STATUSES).map(row=>row.id)).toEqual(['2']);
  expect(onStatus(rows,'all',BILL_STATUSES)).toHaveLength(2);
  expect(onStatus(rows,'',BILL_STATUSES)).toHaveLength(2);
  expect(onStatus(rows,'weird',BILL_STATUSES)).toHaveLength(2);
 });
 it('never shows a false zero: unread statuses carry no count, windowed ones say their period',()=>{
  const words={draft:['مسودة','Draft'],posted:['مرحّل','Posted'],paid:['مدفوع','Paid'],cancelled:['ملغى','Cancelled']} as Record<string,[string,string]>;
  const bills=statusViews([],BILL_STATUSES,words,false,{window:BILL_WINDOW});
  expect(bills.map(view=>view.label)).toEqual(['Draft','Posted','Paid · last 90 days','Cancelled · last 90 days','All']);
  const enquiries=statusViews([{id:'1',status:'new'}],ENQUIRY_STATUSES,{},false,{unread:CLOSED_ENQUIRY_STATUSES});
  expect(enquiries.find(view=>view.key==='won')).toEqual({key:'won',label:'won'});
  expect(enquiries.find(view=>view.key==='lost')?.count).toBeUndefined();
  expect(enquiries.find(view=>view.key==='new')?.count).toBe(1);
 });
});
