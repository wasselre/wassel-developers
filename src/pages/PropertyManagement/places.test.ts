import {describe,expect,it} from 'vitest';
import {PAGE_GRANTS} from '@/lib/access/pages';
import {PM_SECTIONS} from './sections';
import {MOVED_SECTIONS,movedAddress,paperRecordAddress,placeTaskSearch} from './places';
import {agreementsWaiting,requestsOpen,todayLimit} from './placesToday';

describe('the eight places (owner decision 2026-12-06)', () => {
 it('the bar is the approved eight after the Dashboard (owner 2026-12-08), in order, with Collections in English', () => {
  expect(PM_SECTIONS.map(s=>s.key)).toEqual(['dashboard','today','properties','people','leasing','rent','finance','maintenance','settings']);
  expect(PM_SECTIONS.map(s=>s.ar)).toEqual(['لوحة المؤشرات','اليوم','الأملاك','الأشخاص','التأجير والعقود','التحصيل','مالية الأملاك','الصيانة','الإعدادات']);
  expect(PM_SECTIONS.find(s=>s.key==='rent')?.en).toBe('Collections');
 });

 it('a moved section keeps its page grant and key, and its key still opens the workspace', () => {
  const row=PAGE_GRANTS.property_management,opened=[row?.key,...(row?.or??[]).map(([,key])=>key)];
  const keys:Record<string,string>={agreements:'pm.agreements.view',ejar:'pm.leasing.view',papers:'pm.papers.view',imports:'pm.import'};
  for(const section of MOVED_SECTIONS){
   expect(PM_SECTIONS.some(s=>s.key===section),section).toBe(false);
   const grant=PAGE_GRANTS['pm_'+section];
   expect(grant?.key,section).toBe(keys[section]);
   expect(opened,section).toContain(grant?.key);
  }
 });
});

describe('old addresses', () => {
 it('Agreements: the list goes to Today; a record, a request and a new request open over Properties', () => {
  expect(movedAddress('agreements','')).toBe('/property-management/today');
  expect(movedAddress('agreements','?pm-agreements-view=requests&pm-agreements-q=12')).toBe('/property-management/today');
  expect(movedAddress('agreements','?pm-agreements-x-record=a1')).toBe('/property-management/properties?pm-agreements-x-record=a1');
  expect(movedAddress('agreements','?pm-agreements-x-request=r1&returnTo=%2Fproperty-management%2Fpeople'))
   .toBe('/property-management/properties?returnTo=%2Fproperty-management%2Fpeople&pm-agreements-x-request=r1');
  expect(movedAddress('agreements','?pm-agreements-x-requesting=new')).toBe('/property-management/properties?pm-agreements-x-requesting=new');
 });

 it('Ejar: the steps go to Leasing’s Ejar view with their record and search; what Ejar supports goes to Settings', () => {
  expect(movedAddress('ejar','')).toBe('/property-management/leasing?pm-leasing-view=ejar');
  expect(movedAddress('ejar','?pm-ejar-x-record=s1&pm-ejar-q=ab')).toBe('/property-management/leasing?pm-leasing-view=ejar&pm-ejar-x-record=s1&pm-leasing-ejar-q=ab');
  // The old list's own search key (useListState('pm-ejar-operations')).
  expect(movedAddress('ejar','?pm-ejar-operations-q=L-004')).toBe('/property-management/leasing?pm-leasing-view=ejar&pm-leasing-ejar-q=L-004');
  expect(movedAddress('ejar','?pm-ejar-view=capabilities')).toBe('/property-management/settings#pm-ejar-supports');
 });

 it('Import goes to Settings’ earlier imports, keeping an open import', () => {
  expect(movedAddress('imports','')).toBe('/property-management/settings#pm-imports');
  expect(movedAddress('imports','?pm-import-x-record=i1')).toBe('/property-management/settings?pm-import-x-record=i1#pm-imports');
 });

 it('Papers: a paper on a record kind with a page goes to that record; any other goes to Settings’ papers card', () => {
  expect(movedAddress('papers','')).toBe('/property-management/settings#pm-papers');
  expect(movedAddress('papers','?pm-papers-x-paper=unit%3Au1%3Af1')).toBe('/property-management/properties?unit=u1');
  expect(movedAddress('papers','?pm-papers-x-paper=receipt%3Ar1%3Af1')).toBe('/property-management/settings?pm-papers-x-paper=receipt%3Ar1%3Af1#pm-papers');
  // The return address travels to the record; without the record's place the paper opens in Settings' list.
  expect(movedAddress('papers','?pm-papers-x-paper=building%3Ab1%3Af1&returnTo=%2Fproperty-management%2Ftoday')).toBe('/property-management/properties?building=b1&returnTo=%2Fproperty-management%2Ftoday');
  expect(movedAddress('papers','?pm-papers-x-paper=building%3Ab1%3Af1',place=>place!=='properties')).toBe('/property-management/settings?pm-papers-x-paper=building%3Ab1%3Af1#pm-papers');
  expect(paperRecordAddress('lease:l 1:f')).toBe('/property-management/leasing?pm-leasing-view=leases&pm-leasing-x-record=l%201');
  expect(paperRecordAddress('party:p1:f')).toBe('/property-management/people?pm-people-x-record=p1');
  expect(paperRecordAddress('agreement:a1:f')).toBe('/property-management/properties?pm-agreements-x-record=a1');
  expect(paperRecordAddress('building:b1:f')).toBe('/property-management/properties?building=b1');
  expect(paperRecordAddress('bill:b1:f')).toBeNull();
  expect(paperRecordAddress('broken')).toBeNull();
 });

 it('every other section is not a moved one', () => {
  for(const section of PM_SECTIONS)expect(movedAddress(section.key,'?x=1')).toBeNull();
 });

 it('a redirect to the first allowed place keeps only the open record', () => {
  expect(placeTaskSearch('?pm-agreements-x-record=a1&pm-props-view=units&returnTo=%2Fx')).toBe('?pm-agreements-x-record=a1&returnTo=%2Fx');
  expect(placeTaskSearch('?pm-props-view=units')).toBe('');
 });
});

describe('Today’s lists', () => {
 it('show 5 rows; the first «عرض المزيد» reaches 100 as one click did before, each later one adds 50 (BW-P13P-01)', () => {
  expect(todayLimit(5,10)).toBe(100);
  expect(todayLimit(100,105)).toBe(150);
  expect(todayLimit(150,155)).toBe(200);
  expect(todayLimit(100,5)).toBe(5);
 });
});

describe('Today’s agreement cards', () => {
 it('waiting agreements are drafts and agreements with terms to approve, drafts first', () => {
  const rows=[{id:1,number:'A-3',status:'active',pending_terms:0},{id:2,number:'A-2',status:'active',pending_terms:1},{id:3,number:'A-1',status:'draft',pending_terms:0},{id:4,number:'A-4',status:'ended',pending_terms:0}];
  expect(agreementsWaiting(rows).map(row=>row.id)).toEqual(['3','2']);
  expect(agreementsWaiting(null)).toEqual([]);
 });
 it('open contract requests are those still with Legal or the owner', () => {
  const rows=[{id:1,stage:'under_legal_review'},{id:2,stage:'awaiting_owner'},{id:3,stage:'approved'},{id:4,stage:'owner_declined'}];
  expect(requestsOpen(rows).map(row=>row.id)).toEqual([1,2]);
 });
});
