import { describe, expect, it } from 'vitest';
import { blankRenew, renewBlockerWords, renewEnds, renewOffered, renewPayload, renewPeriodOf, renewRefusalLease, renewWaits } from './renew';

const o = { lease: { annual_rent: 60000, payment_cycle: 'quarterly', term_months: 24 } };

describe('renew', () => {
  it('is offered on an approved, running or ended lease not already continued', () => {
    expect(renewOffered({ status: 'active' })).toBe(true);
    expect(renewOffered({ status: 'ended' })).toBe(true);
    expect(renewOffered({ status: 'draft' })).toBe(false);
    expect(renewOffered({ status: 'active', continued_by: 'x' })).toBe(false);
  });
  it('starts from the old term, rent and cycle', () => {
    expect(renewPeriodOf(24)).toBe('24');
    expect(renewPeriodOf(18)).toBe('12');
    expect(blankRenew(o)).toMatchObject({ period: '24', annual_rent: '60000', payment_cycle: 'quarterly' });
  });
  it('ends the day before the same date a term later, or on the day typed', () => {
    const f = blankRenew(o);
    expect(renewEnds('2027-01-01', { ...f, period: '12' })).toBe('2027-12-31');
    expect(renewEnds('2027-01-01', { ...f, period: 'other', ends_on: '2027-06-30' })).toBe('2027-06-30');
  });
  it('waits for an end after the start, a valid rent and a valid Ejar number', () => {
    const f = blankRenew(o);
    expect(renewWaits('2027-01-01', f)).toBeUndefined();
    expect(renewWaits('2027-01-01', { ...f, period: 'other', ends_on: '' })?.[1]).toMatch(/Choose the day/);
    expect(renewWaits('2027-01-01', { ...f, period: 'other', ends_on: '2026-12-31' })?.[1]).toMatch(/after the start/);
    expect(renewWaits('2027-01-01', { ...f, annual_rent: '0' })?.[1]).toMatch(/yearly rent/);
    expect(renewWaits('2027-01-01', { ...f, ejar_number: 'x' })?.[1]).toMatch(/Ejar/);
  });
  it('sends the end, rent, cycle and an Ejar number in capitals only when typed', () => {
    const f = blankRenew(o);
    expect(renewPayload('l1', 'k', '2027-01-01', f)).toEqual({ lease_id: 'l1', request_key: 'k', ends_on: '2028-12-31', annual_rent: '60000', payment_cycle: 'quarterly' });
    expect(renewPayload('l1', 'k', '2027-01-01', { ...f, ejar_number: ' ej-12345 ' }).ejar_number).toBe('EJ-12345');
  });
  it('names the lease a refusal is about', () => {
    expect(renewRefusalLease(new Error('lease_renewed: This lease was already renewed by lease L-2026-0004'))).toBe('L-2026-0004');
    expect(renewBlockerWords('lease_renewed', 'L-9')?.[1]).toMatch(/L-9/);
    expect(renewBlockerWords('other')).toBeUndefined();
  });
});
