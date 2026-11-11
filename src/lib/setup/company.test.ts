import { describe, expect, it } from 'vitest';
import { setupCompanyProblem } from './company';

describe('setupCompanyProblem', () => {
  it('maps known fields and conflicts', () => {
    expect(setupCompanyProblem(new Error('Enter a valid support email'), false)).toMatchObject({ field: 'support_email' });
    expect(setupCompanyProblem(new Error('Invoice details: buyer: a name is needed'), true).field).toBe('display_name_ar');
    expect(setupCompanyProblem(new Error('The company profile was changed by someone else; reload it before saving'), false).conflict).toBe(true);
  });
  it('distinguishes connection failures from unexpected server refusals', () => {
    expect(setupCompanyProblem(new Error('Failed to fetch'), false).connection).toBe(true);
    expect(setupCompanyProblem(new Error('unexpected refusal'), false)).not.toHaveProperty('connection');
  });
});
