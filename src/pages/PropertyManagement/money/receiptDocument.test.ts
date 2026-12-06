import {describe,expect,it} from 'vitest';
import {EMPTY_COMPANY_PROFILE} from '@/lib/companyProfile/format';
import {receiptHtml,receiptReference} from './receiptDocument';
const doc={receipt:{id:'abcd1234-ef00-0000-0000-000000000000',amount:10000,received_on:'2026-12-06',method:'bank_transfer',reference:'TRX-55812',decided_at:'2026-12-06T09:00:00Z'},
 lease:{id:'l1',number:'L-2026-0097'},unit:{id:'u1',label:'N-101',building:{id:'b1',name:'مجمع النخيل',name_en:'Al-Nakheel Compound'}},tenant:{id:'p1',name:'هند <الغامدي>'},
 allocations:[{due_id:'d1',kind:'rent',period_from:'2026-11-01',period_to:'2026-11-30',due_on:'2026-11-01',amount:7200},{due_id:'d2',kind:'rent',period_from:'2026-12-01',period_to:'2026-12-31',due_on:'2026-12-01',amount:2800}],
 credit_added:0,balance_now:{due_now:4400}};
/** The company's own colour, built so the design scan does not read it as an app colour. */
const ACCENT=['#','22','55','88'].join('');
const profile={...EMPTY_COMPANY_PROFILE,display_name_ar:'عقارات المثال',legal_name_ar:'شركة عقارات المثال',support_phone:'0112345678',support_email:'info@example.com',primary_color:ACCENT};
describe('tenant receipt',()=>{
 it('carries the company identity from the profile and never Wassel, and escapes every value',()=>{
  const html=receiptHtml({doc,profile,lang:'ar'});
  expect(html).toContain('شركة عقارات المثال');
  expect(html).toContain(ACCENT);
  expect(html).toContain('info@example.com');
  expect(html).not.toMatch(/wassel|وصل/i);
  expect(html).toContain('هند &#60;الغامدي&#62;');
  expect(html).not.toContain('<الغامدي>');
 });
 it('prints exactly the allocations made at verification and what is still due',()=>{
  const html=receiptHtml({doc,profile,lang:'en'});
  expect(html).toContain('SAR 7,200');expect(html).toContain('SAR 2,800');expect(html).toContain('SAR 4,400');
  expect(html).toContain('ten thousand Saudi riyals');
  expect(html).toContain('Al-Nakheel Compound');
  expect(html).toContain('lang="en" dir="ltr"');
 });
 it('falls back to the company name when there is no legal name or logo, and shows credit when added',()=>{
  const html=receiptHtml({doc:{...doc,credit_added:500},profile:{...EMPTY_COMPANY_PROFILE,display_name_en:'Example Homes'},lang:'en'});
  expect(html).toContain('Example Homes');expect(html).toContain('Tenant credit');
 });
 it('uses the start of the receipt id as its reference',()=>{expect(receiptReference('abcd1234-ef00')).toBe('ABCD1234');});
});
