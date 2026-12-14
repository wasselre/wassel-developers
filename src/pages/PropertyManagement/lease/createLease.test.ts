import {describe,expect,it} from 'vitest';
import {perPayment} from './CreateLeaseTask';
import {leasingRecord,leasingRecordValue,leasingFinished,leasingOpenFrom,leasingCloseTo,leasingBackTo} from '../LeasingPage';

describe('one-task lease creation', () => {
 it('shows one payment for the yearly rent and cycle, in halalas rounded down', () => {
  expect(perPayment('90000','quarterly')).toBe('22500.00');
  expect(perPayment('100000','monthly')).toBe('8333.33');
  expect(perPayment('60000.50','semiannual')).toBe('30000.25');
  expect(perPayment('','monthly')).toBe('');
  expect(perPayment('0','monthly')).toBe('');
  expect(perPayment('1000','weekly')).toBe('');
 });
});

describe('Leasing as one list', () => {
 it('reads a record address as before: plain ids under a stage view, else a lease; "All" carries the stage', () => {
  expect(leasingRecord('l1')).toEqual({stage:'leases',id:'l1'});
  expect(leasingRecord('v1','viewings')).toEqual({stage:'viewings',id:'v1'});
  expect(leasingRecord('enquiries:e1')).toEqual({stage:'enquiries',id:'e1'});
  expect(leasingRecord('enquiries:e1','leases')).toEqual({stage:'enquiries',id:'e1'});
  // A lease just created from another stage's filter opens as a lease (BW-R1-01).
  expect(leasingRecord('leases:l9','viewings')).toEqual({stage:'leases',id:'l9'});
  expect(leasingRecordValue('leases','l1')).toBe('l1');
  expect(leasingRecordValue('applications','a1','applications')).toBe('a1');
  expect(leasingRecordValue('applications','a1','')).toBe('applications:a1');
  expect(leasingRecord(leasingRecordValue('viewings','v2',''),'')).toEqual({stage:'viewings',id:'v2'});
 });
 it('sinks finished rows', () => {
  expect(leasingFinished('enquiries',{status:'won'})).toBe(true);
  expect(leasingFinished('applications',{status:'approved',lease_id:'l'})).toBe(true);
  expect(leasingFinished('applications',{status:'approved'})).toBe(false);
  expect(leasingFinished('leases',{status:'active'})).toBe(false);
 });
});

describe('a lease opened from another lease closes back to it (UI-PL-1, owner rule 14)',()=>{
 it('keeps the way back and returns one lease at a time, then to the list',()=>{
  const fromB=leasingOpenFrom('','leases:A','leases:B');
  expect(fromB).toBe('leases:A');
  const fromC=leasingOpenFrom(fromB,'leases:B','leases:C');
  expect(fromC).toBe('leases:A,leases:B');
  expect(leasingCloseTo(fromC)).toEqual({record:'leases:B',from:'leases:A'});
  expect(leasingCloseTo('leases:A')).toEqual({record:'leases:A',from:''});
  expect(leasingCloseTo('')).toEqual({record:'',from:''});
  // UI-REV-2: going back to a lease already on the way back cuts the way there, so no lease shows twice.
  expect(leasingOpenFrom('leases:A','leases:B','leases:A')).toBe('');
  expect(leasingBackTo('leases:A,leases:B')).toBe('B');
  expect(leasingBackTo('')).toBeUndefined();
 });
});
