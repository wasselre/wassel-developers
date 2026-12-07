import { describe, expect, it } from 'vitest';
import { normalizePhone } from './phone';

describe('normalizePhone', () => {
  it('keeps Saudi forms on +966', () => {
    expect(normalizePhone('0501234567')).toBe('+966501234567');
    expect(normalizePhone('501234567')).toBe('+966501234567');
    expect(normalizePhone('966501234567')).toBe('+966501234567');
    expect(normalizePhone('+966 05 0123 4567')).toBe('+966501234567');
    expect(normalizePhone('00966501234567')).toBe('+966501234567');
  });

  // Seen on test, 7 Dec: a Jordanian client stored as its WhatsApp id 962780280900 became
  // 966962780280900 in "New conversation", and the send failed.
  it('keeps another country code when the number is stored without "+"', () => {
    expect(normalizePhone('962780280900')).toBe('+962780280900');
    expect(normalizePhone('971501234567')).toBe('+971501234567');
    expect(normalizePhone('15551945085')).toBe('+15551945085');
    expect(normalizePhone('+962780280900')).toBe('+962780280900');
  });

  it('rejects too-short input', () => {
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
});
