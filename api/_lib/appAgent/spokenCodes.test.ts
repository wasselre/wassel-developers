import { describe, expect, it } from 'vitest';
import { writeSpokenUnitCodes } from './spokenCodes';

describe('writeSpokenUnitCodes', () => {
    it('writes a unit code read aloud (live voice note, 11 Dec)', () => {
        expect(writeSpokenUnitCodes('ممكن ترسل لي مخطط الوحدة يو صفر 2 1 4 في تلال السعادة 2؟')).toBe('ممكن ترسل لي مخطط الوحدة U-0214 في تلال السعادة 2؟');
        expect(writeSpokenUnitCodes('أبي أحجز زيارة، الوحدة U 0 2 1 3.')).toBe('أبي أحجز زيارة، الوحدة U-0213.');
        expect(writeSpokenUnitCodes('الوحدة يو صفر اثنين واحد أربعة')).toBe('الوحدة U-0214');
        expect(writeSpokenUnitCodes('الوحدة بي ٣ ١ ٢')).toBe('الوحدة B-312');
        expect(writeSpokenUnitCodes('أبي مخطط يو ٠٢١٧ لو سمحت')).toBe('أبي مخطط U-0217 لو سمحت');
        expect(writeSpokenUnitCodes('يو صفر اثنين واحد وأربعة')).toBe('U-0214');
    });
    it('leaves ordinary words and numbers alone', () => {
        for (const s of ['أبغى 3 غرف نوم في نخيل الشهداء 2', 'السعر 1595000 ريال', 'في 2 أو 3 خيارات', 'تي تلال', 'في 12 شقة', 'في 2 3 غرف', 'بي 12 شقة', 'في 2026 سنة', 'تي 1500 متر'])
            expect(writeSpokenUnitCodes(s)).toBe(s);
    });
});
