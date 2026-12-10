import { describe, expect, it } from 'vitest';
import { phoneText } from './format';

describe('phoneText', () => {
  it('shows a Saudi mobile in local form', () => {
    expect(phoneText('+966550001234')).toBe('055 000 1234');
  });
  it('groups a +1 number as +1 555 000 0000, not +15 55', () => {
    expect(phoneText('+15550000000')).toBe('+1 555 000 0000');
  });
  it('keeps the country code apart for other numbers', () => {
    expect(phoneText('+962790000000')).toBe('+962 79 000 0000');
    expect(phoneText('')).toBe('—');
  });
});
