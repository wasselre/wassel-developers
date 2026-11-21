import {describe,it,expect} from 'vitest';
import {matchingPublicReceipt,rentReadLost,rentSource} from './rentDesign';
describe('original public rent reader and uncertainty boundaries',()=>{
 it('compares the actual public receipt fields without pretending to observe request or bank transaction IDs',()=>{
  const body={amount:'١,٢٠٠٫٥٠٠٠',received_on:'2026-11-20',method:'bank_transfer',reference:' SYNTHETIC reference ',request_id:'private-original-request',external_key:'private-bank-transaction',evidence:['synthetic-file']};
  const row={id:'receipt',amount:'1200.50',received_on:'2026-11-20',method:'bank_transfer',reference:'SYNTHETIC reference',recorded_by:{id:'actor'},source:'manual',evidence:1};
  expect(row).not.toHaveProperty('request_id');expect(row).not.toHaveProperty('external_key');expect(matchingPublicReceipt(row,body,'actor')).toBe(true);
  for(const patch of [{recorded_by:{id:'colleague'}},{amount:'1200.51'},{evidence:0},{source:'tenant_upload'},{reference:'other transfer'},{method:'cash'}])expect(matchingPublicReceipt({...row,...patch},body,'actor')).toBe(false);
 });
 it('requires a new current review after allocations or receipt status change even without a public version field',()=>{
  const data={leases:[{id:'lease',balance:{credit:0}}],dues:[{id:'due',amount:'1000',allocated:'0'}],receipts:[{id:'receipt',status:'pending'}],promises:[],disputes:[],can:{record:true,verify:true}};
  expect(rentSource(data,'lease')).not.toBe(rentSource({...data,dues:[{id:'due',amount:'1000',allocated:'500'}]},'lease'));
  expect(rentSource(data,'lease')).not.toBe(rentSource({...data,receipts:[{id:'receipt',status:'verified'}]},'lease'));
 });
 it('retires rent-off and known record loss while keeping the separate history permission distinct',()=>{expect(rentReadLost(new Error('rent_off'))).toBe(true);expect(rentReadLost(new Error('lease_not_found'))).toBe(true);expect(rentReadLost(new Error('permission_required: pm.history.view'))).toBe(false);});
});
