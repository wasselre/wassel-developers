import { describe, expect, it } from 'vitest';
import { joinPhone, normalizePhone, splitPhone } from './phone';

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

// Seen on test, 12 Dec: «New appointment» for a Jordan client opened as Saudi "+966 962 …". The form splits the
// saved phone into country + national part; a saved international number must keep its own country and
// round-trip unchanged. Fictional numbers only.
describe('splitPhone (form prefill)', () => {
  it('keeps a Saudi number on +966', () => {
    expect(splitPhone('+966501234567')).toEqual({ code: '+966', rest: '501234567' });
    expect(splitPhone('966501234567')).toEqual({ code: '+966', rest: '501234567' });
    expect(splitPhone('0501234567')).toEqual({ code: '+966', rest: '501234567' });
  });

  it('detects Jordan from the full number, with or without "+"', () => {
    expect(splitPhone('+962791234567')).toEqual({ code: '+962', rest: '791234567' });
    expect(splitPhone('962791234567')).toEqual({ code: '+962', rest: '791234567' });
    expect(splitPhone('00962791234567')).toEqual({ code: '+962', rest: '791234567' });
    expect(splitPhone('9620791234567')).toEqual({ code: '+962', rest: '791234567' });
    expect(splitPhone('971501234567')).toEqual({ code: '+971', rest: '501234567' });
  });

  it('round-trips every saved E.164 number unchanged', () => {
    for (const saved of ['+966501234567', '+962791234567', '+971501234567', '+201001234567', '+15551234567']) {
      const { code, rest } = splitPhone(saved);
      expect(joinPhone(code, rest)).toBe(saved);
      const bare = splitPhone(saved.substring(1));
      expect(joinPhone(bare.code, bare.rest)).toBe(saved);
    }
  });

  it('gives the default country and an empty number for an empty phone', () => {
    expect(splitPhone('')).toEqual({ code: '+966', rest: '' });
    expect(splitPhone(null)).toEqual({ code: '+966', rest: '' });
    expect(splitPhone(undefined, '+962')).toEqual({ code: '+962', rest: '' });
  });
});
