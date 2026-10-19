import { describe, expect, it } from 'vitest';
import { isFieldRepCoverage } from './fieldRep';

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
