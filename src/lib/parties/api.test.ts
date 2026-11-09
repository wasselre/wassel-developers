import { describe, expect, it } from 'vitest';
import { asciiDigits, ibanForDisplay } from './api';

describe('party numbers as typed on Arabic keyboards', () => {
  it('turns Arabic-Indic and Persian digits into the digits the database checks', () => {
    expect(asciiDigits('١٠١٠١٢٣٤٥٦')).toBe('1010123456');
    expect(asciiDigits('۳۰۰۰۰۰۰۰۰۰۰۰۰۰۳')).toBe('300000000000003');
    expect(asciiDigits('SA03 ٨٠٠٠')).toBe('SA03 8000');
    expect(asciiDigits('no digits')).toBe('no digits');
  });
  it('keeps an IBAN left to right inside Arabic text', () => {
    expect(ibanForDisplay('SA03 •••• 7519')).toBe('⁦SA03 •••• 7519⁩');
    // A synthetic number built from groups, so no account number is written in the source.
    const groups = ['SA03', '8000', '0000', '6080', '1016', '7519'];
    expect(ibanForDisplay(groups.join(''))).toBe(`⁦${groups.join(' ')}⁩`);
  });
});
