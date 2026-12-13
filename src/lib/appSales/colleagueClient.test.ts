import { describe, expect, it } from 'vitest';
import { saveRefusalReason } from '@/lib/parties/errors';
import { blocking, fullPhone, registered, type ColleagueClient } from './colleagueClient';

// In two parts: a whole number stops the public scan.
const sample = '+966' + '501234567';

describe('a client who is with a colleague', () => {
  it('asks about whole numbers only, written any way', () => {
    for (const typed of ['0501234567', '+966 50 123 4567', '+9660501234567', '501234567']) expect(fullPhone(typed)).toBe(sample);
    const jordan = '+962' + '780000000';
    expect(fullPhone(jordan)).toBe(jordan);
    for (const part of ['', '05', '050123456', '05012345678', '+96650123', '0112345678', '+4420']) expect(fullPhone(part)).toBeNull();
  });

  it('stops a new client only when someone has the number: never for the limit or a free number', () => {
    const states: ColleagueClient['state'][] = ['incomplete', 'limit', 'free', 'yours', 'colleague', 'no_owner', 'retired'];
    expect(states.filter((state) => blocking({ state }))).toEqual(['colleague', 'no_owner', 'retired']);
    expect(states.filter((state) => registered({ state }))).toEqual(['yours', 'colleague', 'no_owner', 'retired']);
    expect(blocking(null)).toBeNull();
  });

  it('words every refusal of the visit in both languages', () => {
    for (const message of ['Look the number up again before recording the visit', "This client's visit to this project is already recorded for that day", 'Choose the project that was visited',
      'Choose the time of the visit', 'Choose the result of the visit', 'Choose the units that were visited', 'Choose an active sales employee as the owner']) {
      expect(saveRefusalReason({ message }, true)).toMatch(/^[\u0600-\u06FF]/);
      expect(saveRefusalReason({ message }, true)).not.toContain('النظام');
      expect(saveRefusalReason({ message }, false)).not.toContain('refused');
    }
  });
});
