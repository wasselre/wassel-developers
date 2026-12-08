import { describe, expect, it } from 'vitest';
import { autoSimpleView, isFieldRepCoverage, roleFacts, type MyWorkspaceRole } from './fieldRep';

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

describe('roleFacts: only roles the person holds themself (coordinator, 2026-12-08)', () => {
  const role = (workspace_id: string, coverage: string | null = null): MyWorkspaceRole =>
    ({ workspace_id, role_id: `r-${workspace_id}-${coverage}`, name_en: '', name_ar: '', coverage });
  it('is not in Sales with no Sales role of their own, whatever the Sales default role grants', () => {
    // TEST, contracts officer: one Property role; the Sales «Member» default role is not a row here.
    expect(roleFacts([role('ws-property')], 'ws-sales')).toEqual({ fieldRep: false, salesRole: false, workspaces: ['ws-property'] });
  });
  it('is in Sales with a Sales role of their own, and a field rep when every one covers sales', () => {
    expect(roleFacts([role('ws-sales', 'customer_service'), role('ws-brokers')], 'ws-sales'))
      .toEqual({ fieldRep: false, salesRole: true, workspaces: ['ws-brokers', 'ws-sales'] });
    expect(roleFacts([role('ws-sales', 'sales')], 'ws-sales')).toEqual({ fieldRep: true, salesRole: true, workspaces: ['ws-sales'] });
  });
  it('lists each workspace once, and none without a Sales workspace or roles', () => {
    expect(roleFacts([role('ws-sales', 'sales'), role('ws-sales', 'none')], 'ws-sales').workspaces).toEqual(['ws-sales']);
    expect(roleFacts([role('ws-sales', 'sales')], null)).toEqual({ fieldRep: false, salesRole: false, workspaces: ['ws-sales'] });
    expect(roleFacts([], 'ws-sales')).toEqual({ fieldRep: false, salesRole: false, workspaces: [] });
  });
  it('on a phone, only a Sales role of their own gives the simple view', () => {
    const officer = roleFacts([role('ws-property')], 'ws-sales');
    expect(autoSimpleView({ exempt: false, fieldRep: officer.fieldRep, salesMember: officer.salesRole, phone: true })).toBe(false);
    const service = roleFacts([role('ws-sales', 'customer_service')], 'ws-sales');
    expect(autoSimpleView({ exempt: false, fieldRep: service.fieldRep, salesMember: service.salesRole, phone: true })).toBe(true);
    expect(autoSimpleView({ exempt: false, fieldRep: service.fieldRep, salesMember: service.salesRole, phone: false })).toBe(false);
  });
});
