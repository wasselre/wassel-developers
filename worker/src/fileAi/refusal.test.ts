import { describe, expect, it } from 'vitest';
import { fileAiNotInPlan } from './refusal.js';

describe('file AI entitlement refusal', () => {
  it('stores a plain bilingual explanation and keeps the technical reason separate', () => {
    const refusal = fileAiNotInPlan();
    expect(refusal.p_error_kind).toBe('feature_not_offered');
    expect(refusal.p_error).toBe('File reading is not in your plan. Ask Wassel. / قراءة الملفات ليست ضمن باقتك. تواصل مع وصل.');
    expect(refusal.p_error).not.toContain('feature_not_offered');
  });
});
