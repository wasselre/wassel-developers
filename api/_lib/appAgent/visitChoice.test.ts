/**
 * The customer picks the visit time (live test on the Wassel line, 11 Dec 2026: a bare «نعم» after
 * three offered times booked Tuesday). Riyadh time; "now" is Friday 11 Dec 2026, 1:48 am.
 */
import { describe, expect, it } from 'vitest';
import { customerChoseVisit } from './visitChoice';

const now = '2026-12-11T01:48:00+03:00';
const SUN = '2026-12-13T17:00:00+03:00';
const MON = '2026-12-14T17:00:00+03:00';
const TUE = '2026-12-15T17:00:00+03:00';
const THREE = 'عندنا مواعيد متاحة: الأحد 13 ديسمبر أو الاثنين 14 ديسمبر أو الثلاثاء 15 ديسمبر الساعة 5 العصر، أي يوم يناسبك؟';
const chose = (at: string, customerWords: string, lastAgentText: string | null = THREE) =>
    customerChoseVisit({ at, offsetMinutes: 180, now, customerWords, lastAgentText });

describe('customerChoseVisit', () => {
    it('refuses a bare yes to several offered times (the live bug)', () => {
        expect(chose(TUE, 'أبي أحجز زيارة، الوحدة U 0 2 1 3. / نعم')).toEqual({ ok: false, reason: 'no_day_chosen' });
        expect(chose(TUE, 'تمام')).toMatchObject({ ok: false });
    });

    it('accepts the weekday the customer names, in Arabic spellings and English', () => {
        for (const w of ['يوم الاثنين 14 ديسمبر الساعة 5 مناسب لي', 'الإثنين', 'اثنين أحسن', 'خلها يوم الاثنين'])
            expect(chose(MON, w)).toEqual({ ok: true, by: 'customer_named_day' });
        expect(chose(TUE, 'الثلاثاء الساعة ٥ العصر')).toMatchObject({ ok: true });
        expect(chose(SUN, 'Sunday works')).toMatchObject({ ok: true });
        expect(chose(SUN, 'الأحد')).toMatchObject({ ok: true });
    });

    it('does not take «واحد» for Sunday, or one weekday for another', () => {
        expect(chose(SUN, 'أبي واحد بس')).toMatchObject({ ok: false });
        expect(chose(TUE, 'الاثنين')).toMatchObject({ ok: false });
    });

    it('accepts tomorrow, the day after, and a date with its month or «يوم»', () => {
        expect(customerChoseVisit({ at: '2026-12-12T17:00:00+03:00', offsetMinutes: 180, now, customerWords: 'بكرة العصر', lastAgentText: null })).toMatchObject({ ok: true });
        expect(customerChoseVisit({ at: SUN, offsetMinutes: 180, now, customerWords: 'بعد بكره', lastAgentText: null })).toMatchObject({ ok: true });
        expect(customerChoseVisit({ at: '2026-12-12T17:00:00+03:00', offsetMinutes: 180, now, customerWords: 'بعد بكره', lastAgentText: null })).toMatchObject({ ok: false });
        expect(customerChoseVisit({ at: '2026-12-13T17:00:00+03:00', offsetMinutes: 180, now: '2026-12-11T12:00:00+03:00', customerWords: 'بعد بكرة', lastAgentText: null })).toMatchObject({ ok: true });
        expect(chose(TUE, '15 ديسمبر')).toMatchObject({ ok: true });
        expect(chose(TUE, 'يوم ١٥')).toMatchObject({ ok: true });
        expect(chose(TUE, '15/12')).toMatchObject({ ok: true });
        expect(chose(TUE, '14 ديسمبر')).toMatchObject({ ok: false });
    });

    it('refuses a time the customer did not name', () => {
        expect(chose(MON, 'الاثنين الساعة 7')).toEqual({ ok: false, reason: 'other_hour' });
        expect(chose(MON, 'الاثنين 5 العصر')).toMatchObject({ ok: true });
        expect(chose(MON, 'monday 5pm')).toMatchObject({ ok: true });
    });

    it('takes a plain yes only when the assistant proposed exactly that one day', () => {
        const one = 'أقرب موعد متاح الثلاثاء 15 ديسمبر الساعة 5 العصر، يناسبك؟';
        expect(chose(TUE, 'نعم', one)).toEqual({ ok: true, by: 'yes_to_one_proposal' });
        expect(chose(TUE, 'ايه تمام', one)).toMatchObject({ ok: true });
        expect(chose(MON, 'نعم', one)).toMatchObject({ ok: false });
        expect(chose('2026-12-12T17:00:00+03:00', 'اوكي', 'نقدر نرتب لك زيارة بكرة الساعة 5 العصر؟')).toMatchObject({ ok: true });
        expect(chose(TUE, 'نعم', 'نقدر 14 أو 15 ديسمبر الساعة 5، وش يناسبك؟')).toMatchObject({ ok: false });
        expect(chose(TUE, 'نعم', null)).toMatchObject({ ok: false });
        expect(chose(TUE, 'نعم', 'الثلاثاء 15 ديسمبر الساعة 5 أو 7؟')).toMatchObject({ ok: false });
        expect(chose(TUE, 'نعم', 'الثلاثاء 15 ديسمبر الساعة 5، ولا تفضل يوم ثاني؟')).toMatchObject({ ok: false });
    });
});
