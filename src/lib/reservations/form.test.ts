import { EMPTY_COMPANY_PROFILE } from '@/lib/companyProfile/format';
import { describe,it,expect } from 'vitest';
import type { AppRecord } from '@/types';
import { clientDocumentFields,unitDocumentFields,reservationExpiry,searchReservationClients } from './form';
import { buildPhotoReservationTemplate,fillReservationTemplate,hasIncompleteTerms,isPhotoReservationTemplate,isReservationFormV2 } from './template';
import { reservationDisplayValues } from './pdf';
const record=(data:Record<string,unknown>)=>({data}) as AppRecord;
describe('reservation field resolution',()=>{
  it('requires search, caps results after filtering and searches beyond the first 50',()=>{
    const clients=Array.from({length:65},(_,i)=>({id:String(i),data:{client_name:`Buyer ${i}`,phone_number:`050${String(i).padStart(7,'0')}`}}) as AppRecord);
    expect(searchReservationClients(clients,' ').items).toHaveLength(0);
    expect(searchReservationClients(clients,'Buyer')).toMatchObject({total:65});
    expect(searchReservationClients(clients,'Buyer').items).toHaveLength(50);
    expect(searchReservationClients(clients,'Buyer 64').items.map(c=>c.id)).toEqual(['64']);
    expect(searchReservationClients(clients,'٠٥٠٠٠٠٠٠٦٤').items.map(c=>c.id)).toEqual(['64']);
    expect(searchReservationClients(clients,'(050) 000-0064').items.map(c=>c.id)).toEqual(['64']);
  });
  it('uses source client facts and leaves missing identities empty',()=>{
    expect(clientDocumentFields(record({client_name:'Buyer',client_phone:'0501234567',email:'buyer@example.invalid'}))).toEqual({client_name:'Buyer',client_phone:'0501234567',client_email:'buyer@example.invalid',client_id_number:''});
  });
  it('auto-fills the phone_number used by the live clients model',()=>{
    expect(clientDocumentFields(record({client_name:'Buyer',phone_number:'0501234567'})).client_phone).toBe('0501234567');
  });
  it('does not guess a parcel when a project has several',()=>{
    const project=record({project_name:'Project',project_parcels:[{parcel_reference:'A',plan_number:'123',parcel_number:'1'},{parcel_reference:'B',plan_number:'456',parcel_number:'2'}]});
    expect(unitDocumentFields(record({unit_number:'11'}),project).plan_number).toBe('');
    expect(unitDocumentFields(record({parcel_reference:'B',unit_number:'11'}),project).plan_number).toBe('456');
    expect(unitDocumentFields(record({}),record({project_parcels:[{plan_number:'123'},{plan_number:'456'}]})).plan_number).toBe('');
  });
  it('retains string identifiers and leading zeros',()=>{
    expect(unitDocumentFields(record({unit_number:'0011'}),record({project_parcels:[{plan_number:'003882',parcel_number:'026'}]}))).toMatchObject({unit_number:'0011',plan_number:'003882',parcel_number:'026'});
  });
  it('calculates calendar expiry in Riyadh rather than the browser timezone',()=>{
    expect(reservationExpiry('2026-09-14',2)).toBe('2026-09-15T21:00:00.000Z');
    expect(()=>reservationExpiry('2026-09-14',0)).toThrow();
    expect(()=>reservationExpiry('2026-09-14',1.5)).toThrow();
    expect(()=>reservationExpiry('2026-02-31',2)).toThrow();
  });
  it("prints the company's own terms with its bank details",()=>{
    const terms=['تدفع الرسوم إلى {{company}} في البنك {{bank_name}} باسم ({{bank_account_name}}) وآيبان رقم ({{bank_iban}}).'];
    const template=buildPhotoReservationTemplate({title:'نموذج حجز وحدة',terms}), text=JSON.stringify(template);
    expect(hasIncompleteTerms(template)).toBe(false);
    expect(isPhotoReservationTemplate(template) && isReservationFormV2(template)).toBe(true);
    expect(text).toContain('نموذج حجز وحدة');
    const filled=JSON.stringify(fillReservationTemplate(template,{...reservationDisplayValues({},{...EMPTY_COMPANY_PROFILE,display_name_ar:'شركة الاختبار'}),bank_name:'بنك الاختبار',bank_account_name:'شركة الاختبار',bank_iban:'TEST-IBAN-0001'}));
    expect(filled).toContain('تدفع الرسوم إلى شركة الاختبار في البنك بنك الاختبار باسم (شركة الاختبار) وآيبان رقم (TEST-IBAN-0001)');
  });
  it('prints no company terms when none are written',()=>{
    const text=JSON.stringify(buildPhotoReservationTemplate({title:'نموذج حجز وحدة',terms:[]}));
    expect(text).toContain('إعدادات المبيعات');
    expect(JSON.stringify(buildPhotoReservationTemplate())).toContain('إعدادات المبيعات');
  });
  it('keeps documents frozen from the photographed form on their own layout',()=>{
    const legacy={type:'doc',content:[{type:'heading',content:[{type:'text',text:'حجز وحدة سكنية'}]}]};
    expect(isPhotoReservationTemplate(legacy)).toBe(true);
    expect(isReservationFormV2(legacy)).toBe(false);
  });
  it('ticks the unit type among the printed choices and adds unlisted types',()=>{
    expect(reservationDisplayValues({unit_type:'دور'}).unit_type_choices).toBe('☐ فيلا  ☑ دور  ☐ شقة');
    expect(reservationDisplayValues({unit_type:'دور ونص',unit_type_labels:{label_ar:'دور ونص'}}).unit_type_choices).toContain('☑ دور ونص');
    expect(reservationDisplayValues({}).unit_type_choices).not.toContain('☑');
  });
  it('substitutes only text and does not treat client values as HTML',()=>{
    const filled=fillReservationTemplate({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'{{client_name}} {{missing}}'}]}]},{client_name:'<script>alert(1)</script>'});
    expect(filled.content?.[0].content?.[0].text).toBe('<script>alert(1)</script> —');
  });
});
