import { describe, expect, it } from 'vitest';
import { autoSimpleView, isFieldRepCoverage } from './fieldRep';

describe('isFieldRepCoverage', () => {
  it('is a field rep when every Sales role covers sales', () => {
    expect(isFieldRepCoverage(['sales'])).toBe(true);
    expect(isFieldRepCoverage(['sales', 'sales'])).toBe(true);
  });
  it('keeps the full view for customer service, the manager and mixed roles', () => {
    expect(isFieldRepCoverage(['customer_service'])).toBe(false);
    expect(isFieldRepCoverage(['none'])).toBe(false);
    expect(isFieldRepCoverage(['sales', 'customer_service'])).toBe(false);
  });
  it('keeps the full view with no Sales role or an unknown coverage', () => {
    expect(isFieldRepCoverage([])).toBe(false);
    expect(isFieldRepCoverage(['sales', null])).toBe(false);
  });
});

describe('autoSimpleView', () => {
  const base = { exempt: false, fieldRep: false, salesMember: true, phone: false };
  it('gives Sales staff the simple view on a phone and the full view on a computer', () => {
    expect(autoSimpleView({ ...base, phone: true })).toBe(true);
    expect(autoSimpleView(base)).toBe(false);
  });
  it('gives a field rep the simple view everywhere', () => {
    expect(autoSimpleView({ ...base, fieldRep: true })).toBe(true);
  });
  it('keeps the full view for owners, administrators and people outside Sales', () => {
    expect(autoSimpleView({ ...base, phone: true, exempt: true })).toBe(false);
    expect(autoSimpleView({ ...base, phone: true, salesMember: false })).toBe(false);
  });
});
