/**
 * Loaded before a nightly database test (node --import): the test lives at one moment, Monday 14 Dec 2026, 10:30 in
 * Riyadh, and time runs on from there. PGlite takes now() from Date, so the database lives there too.
 *
 * Why: on 13 Dec 2026, with the clock moved to 14 other moments, 7 of the 48 tests changed their answer. Five name
 * calendar dates that will pass, one books a visit a few minutes ahead, which at night is before the 9 am reminder, and
 * one had found a real fault that shows only in the evening shift. A nightly result must not depend on when GitHub
 * starts it.
 *
 * The price: the nightly does NOT find a rule that goes wrong only at another hour or date. Such a rule needs its own
 * case at that hour (test-whatsapp-capture-database.mjs). The issue says so too (REPORT_NEXT in database-nightly.yml).
 */
export const MOMENT = '2026-12-14T10:30:00+03:00';

const RealDate = globalThis.Date;
const shift = RealDate.parse(MOMENT) - RealDate.now();
globalThis.Date = class Date extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift); }
  static now() { return RealDate.now() + shift; }
};
