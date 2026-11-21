import {describe,it,expect} from 'vitest';
import {leasingReadInteger} from './leasingIntegerDesign';
describe('original PostgreSQL leasing integer receipt semantics',()=>{
 it('matches months/bedrooms casts without rounding the submitted text or using binary floats',()=>{expect(leasingReadInteger('٢٫٥')).toBe(3n);expect(leasingReadInteger('3.499999999999999999999999')).toBe(3n);expect(leasingReadInteger('3.500000000000000000000001')).toBe(4n);expect(leasingReadInteger('-0.5')).toBe(-1n);expect(leasingReadInteger('1.25e1')).toBe(13n);});
 it('keeps optional null distinct from zero and cannot prove an out-of-range integer',()=>{expect(leasingReadInteger('')).toBeNull();expect(leasingReadInteger(null)).toBeNull();expect(leasingReadInteger('0')).toBe(0n);expect(leasingReadInteger('1e-9999')).toBe(0n);expect(leasingReadInteger('2147483647.5')).toBeUndefined();expect(leasingReadInteger('-2147483648.4')).toBe(-2147483648n);});
});
