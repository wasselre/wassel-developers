import { describe, expect, it } from 'vitest';
import { MEASURES_MARK, SPACE_LIMITS, SPACE_MEASURES, compareSpace, loweredSpace, measuresFromLog, raisedSince, withinLimit } from './spaceBaseline.mjs';

const passing = () => ({
  'frame-px': 150, 'section-rows': 1, 'current-hidden': 0, 'content-share': 72, 'row-off-px': 0, 'rows-off-count': 0,
  'head-off-px': 0, 'heads-off-count': 0, 'alone-rows': 0, 'hole-px': 16, 'hole-count': 0, 'header-main': 1,
  'header-secondary': 1, 'header-menus': 1, 'title-tags': 2,
});

describe('P13 space limits', () => {
  it('names a rule and a limit for every measure', () => {
    for (const measure of SPACE_MEASURES) {
      const limit = SPACE_LIMITS[measure];
      expect(limit.rule).toMatch(/^P13\./);
      expect('max' in limit || 'min' in limit).toBe(true);
      // A failure says how to fix it (BW-SPC-4).
      expect(limit.fix.length).toBeGreaterThan(20);
    }
  });

  it('keeps the approved limits', () => {
    expect(SPACE_LIMITS['frame-px'].max).toBe(170);
    expect(SPACE_LIMITS['content-share'].min).toBe(60);
    expect(SPACE_LIMITS['section-rows'].max).toBe(1);
    expect(SPACE_LIMITS['title-tags'].max).toBe(3);
    // The board's own packing leaves at most its 16 px gap and 8 px more under a card (pmBoardPack.ts).
    expect(SPACE_LIMITS['hole-px'].max).toBe(24);
    // The counts (BW-SPC-2): none allowed, so a new bad row or hole cannot hide under a page's worst one.
    for (const count of ['rows-off-count', 'heads-off-count', 'hole-count']) expect(SPACE_LIMITS[count]).toMatchObject({ max: 0, tolerance: 0 });
  });

  it('treats a measure the page does not have as kept', () => {
    expect(withinLimit('row-off-px', null)).toBe(true);
    expect(withinLimit('content-share', 59.9)).toBe(false);
    expect(withinLimit('frame-px', 171)).toBe(false);
    expect(withinLimit('hole-px', 24)).toBe(true);
    expect(withinLimit('hole-px', 25)).toBe(false);
  });
});

describe('compareSpace', () => {
  const baseline = { pages: ['pm/a', 'pm/b'], failing: { 'pm/b': { 'frame-px': 220, 'alone-rows': 2 } } };

  it('passes pages that keep every limit or their recorded value', () => {
    const current = { 'pm/a': passing(), 'pm/b': { ...passing(), 'frame-px': 221, 'alone-rows': 2 } };
    const result = compareSpace(current, baseline);
    expect(result.failures).toEqual([]);
    expect(result.gains).toEqual([]);
    expect(result.passing).toHaveLength(2);
  });

  it('fails a new break of a limit', () => {
    const result = compareSpace({ 'pm/a': { ...passing(), 'header-main': 2 }, 'pm/b': { ...passing(), 'frame-px': 220, 'alone-rows': 2 } }, baseline);
    expect(result.failures).toEqual([expect.stringContaining('pm/a: header-main 2 breaks its limit')]);
  });

  it('fails a value worse than recorded beyond the tolerance', () => {
    const result = compareSpace({ 'pm/a': passing(), 'pm/b': { ...passing(), 'frame-px': 223, 'alone-rows': 3 } }, baseline);
    expect(result.failures).toEqual([
      expect.stringContaining('pm/b: frame-px 223 is worse'),
      expect.stringContaining('pm/b: alone-rows 3 is worse'),
    ]);
  });

  it('asks for a gain to be recorded, and for a passing entry to be removed', () => {
    const result = compareSpace({ 'pm/a': passing(), 'pm/b': { ...passing(), 'frame-px': 200 } }, baseline);
    expect(result.failures).toEqual([]);
    expect(result.gains).toEqual([
      expect.stringContaining('pm/b: frame-px 200 is better than its recorded 220'),
      expect.stringContaining('pm/b: alone-rows now 0 keeps its limit'),
    ]);
  });

  it('fails a page that is not in the baseline, and a recorded page that was not measured', () => {
    const result = compareSpace({ 'pm/a': passing(), 'pm/c': passing() }, baseline);
    expect(result.failures).toEqual([
      expect.stringContaining('pm/c: not in the baseline'),
      expect.stringContaining('pm/b: is in the baseline but was not measured'),
    ]);
    // These do not depend on how a machine draws text, so they fail off GitHub's image too.
    expect(result.listed).toEqual(result.failures);
  });

  it('keeps value failures out of the page-list failures', () => {
    const result = compareSpace({ 'pm/a': { ...passing(), 'header-main': 2 }, 'pm/b': { ...passing(), 'frame-px': 223, 'alone-rows': 2 } }, baseline);
    expect(result.failures).toHaveLength(2);
    expect(result.listed).toEqual([]);
  });

  it('fails a passing page that left the check unnamed, and lets a retired one go (BW-SPC-5, RV-SPC-2)', () => {
    const current = { 'pm/b': { ...passing(), 'frame-px': 220, 'alone-rows': 2 } };
    expect(compareSpace(current, baseline).failures).toEqual([expect.stringContaining('pm/a: is in the baseline but was not measured')]);
    expect(compareSpace(current, { ...baseline, retired: { 'pm/a': 'merged into pm/b by the owner' } }).failures).toEqual([]);
  });

  it('fails a new bad row hiding under a page\'s worst one (BW-SPC-2)', () => {
    const counted = { pages: ['pm/a'], failing: { 'pm/a': { 'row-off-px': 40, 'rows-off-count': 3 } } };
    const result = compareSpace({ 'pm/a': { ...passing(), 'row-off-px': 40, 'rows-off-count': 4 } }, counted);
    expect(result.failures).toEqual([expect.stringContaining('pm/a: rows-off-count 4 is worse than its recorded 3')]);
    expect(result.failures[0]).toContain('Fix: keep each row to one line');
  });
});

describe('loweredSpace', () => {
  const baseline = { pages: ['pm/a', 'pm/b'], failing: { 'pm/b': { 'frame-px': 220, 'alone-rows': 2, 'content-share': 50 } } };

  it('records gains and removes passing entries', () => {
    const next = loweredSpace({ 'pm/a': passing(), 'pm/b': { ...passing(), 'frame-px': 190, 'content-share': 55 } }, baseline);
    expect(next).toEqual({ pages: ['pm/a', 'pm/b'], failing: { 'pm/b': { 'frame-px': 190, 'content-share': 55 } } });
  });

  it('keeps the recorded value within the tolerance', () => {
    const next = loweredSpace({ 'pm/a': passing(), 'pm/b': { ...passing(), 'frame-px': 219, 'alone-rows': 2, 'content-share': 50.5 } }, baseline);
    expect(next.failing['pm/b']).toEqual({ 'frame-px': 220, 'alone-rows': 2, 'content-share': 50 });
  });

  it('drops a page whose every entry now passes', () => {
    const next = loweredSpace({ 'pm/a': passing(), 'pm/b': passing() }, baseline);
    expect(next).toEqual({ pages: ['pm/a', 'pm/b'], failing: {} });
  });

  it('refuses a worse value', () => {
    expect(() => loweredSpace({ 'pm/a': passing(), 'pm/b': { ...passing(), 'frame-px': 230, 'alone-rows': 2, 'content-share': 50 } }, baseline))
      .toThrow(/may only go down/);
    expect(() => loweredSpace({ 'pm/a': passing(), 'pm/b': { ...passing(), 'frame-px': 220, 'alone-rows': 2, 'content-share': 40 } }, baseline))
      .toThrow(/may only go down/);
  });

  it('refuses a new failure on a page already listed', () => {
    expect(() => loweredSpace({ 'pm/a': { ...passing(), 'title-tags': 4 }, 'pm/b': passing() }, baseline)).toThrow(/cannot take a new failure/);
  });

  const kept = { 'pm/a': passing(), 'pm/b': { ...passing(), 'frame-px': 220, 'alone-rows': 2, 'content-share': 50 } };

  it('refuses a page not listed unless it is added', () => {
    expect(() => loweredSpace({ ...kept, 'pm/c': passing() }, baseline)).toThrow(/--add pm\/c/);
  });

  it('refuses a listed page that was not measured, unless it is retired (BW-SPC-5)', () => {
    expect(() => loweredSpace({ 'pm/b': kept['pm/b'] }, baseline)).toThrow(/pm\/a is in the baseline but was not measured/);
    const next = loweredSpace({ 'pm/b': kept['pm/b'] }, { ...baseline, retired: { 'pm/a': 'why' } });
    expect(next).toEqual({ pages: ['pm/b'], failing: { 'pm/b': baseline.failing['pm/b'] }, retired: { 'pm/a': 'why' } });
  });

  it('adds a new page with its current failures, once, with the reason in the file (BW-SPC-5)', () => {
    const next = loweredSpace({ ...kept, 'pm/c': { ...passing(), 'frame-px': 200 } }, baseline, ['pm/c'], 'the lease record, measured from today; its crumb row is pm-lease\'s');
    expect(next.pages).toEqual(['pm/a', 'pm/b', 'pm/c']);
    expect(next.failing['pm/c']).toEqual({ 'frame-px': 200 });
    expect(next.failing['pm/b']).toEqual(baseline.failing['pm/b']);
    expect(next.added).toEqual({ 'pm/c': 'the lease record, measured from today; its crumb row is pm-lease\'s' });
    expect(() => loweredSpace({ 'pm/a': passing() }, baseline, ['pm/a'])).toThrow(/already in the baseline/);
    expect(() => loweredSpace({}, baseline, ['pm/c'])).toThrow(/was not measured/);
  });
});

describe('raisedSince', () => {
  const previous = { pages: ['pm/a', 'pm/b'], failing: { 'pm/b': { 'frame-px': 220, 'content-share': 50 } } };

  it('accepts a baseline that only went down, and a new page with its failures', () => {
    expect(raisedSince(previous, previous)).toEqual([]);
    expect(raisedSince(previous, { pages: ['pm/a', 'pm/b', 'pm/c'], failing: { 'pm/b': { 'frame-px': 200 }, 'pm/c': { 'alone-rows': 1 } } })).toEqual([]);
  });

  it('refuses a raised value, either way a limit points', () => {
    expect(raisedSince(previous, { ...previous, failing: { 'pm/b': { 'frame-px': 221, 'content-share': 50 } } }))
      .toEqual([expect.stringContaining('frame-px raised from 220 to 221')]);
    expect(raisedSince(previous, { ...previous, failing: { 'pm/b': { 'frame-px': 220, 'content-share': 49 } } }))
      .toEqual([expect.stringContaining('content-share raised from 50 to 49')]);
  });

  it('refuses a new failure on a page already measured', () => {
    expect(raisedSince(previous, { ...previous, failing: { ...previous.failing, 'pm/a': { 'header-main': 2 } } }))
      .toEqual([expect.stringContaining('pm/a: header-main 2 is a new failure')]);
  });

  it('refuses a page that leaves the check unless it is retired with a reason', () => {
    expect(raisedSince(previous, { pages: ['pm/b'], failing: previous.failing })).toEqual([expect.stringContaining('pm/a left')]);
    expect(raisedSince(previous, { pages: ['pm/b'], failing: previous.failing, retired: { 'pm/a': 'Screen removed by the owner, 9 Dec 2026' } })).toEqual([]);
  });

  it('keeps retired pages when the tool lowers the baseline', () => {
    const next = loweredSpace({ 'pm/b': { ...passing() } }, { pages: ['pm/b'], failing: { 'pm/b': { 'frame-px': 220 } }, retired: { 'pm/a': 'why' } });
    expect(next).toEqual({ pages: ['pm/b'], failing: {}, retired: { 'pm/a': 'why' } });
  });
});

describe('measuresFromLog', () => {
  const values = (overrides = {}) => ({ ...passing(), 'empty-menus': 0, ...overrides });
  const table = (page, measures) => SPACE_MEASURES.map((measure) => `${measure} ${measures[measure] ?? '—'}`).join('  ');
  const github = (text) => `screens 14/16\tRun docker run\t2026-12-08T14:37:27.5734434Z ${text}`;

  it('reads the last measures line of a run in the image', () => {
    const log = [
      github(`${MEASURES_MARK}${JSON.stringify({ 'pm/a': values({ 'frame-px': 200 }) })}`),
      github(`${MEASURES_MARK}${JSON.stringify({ 'pm/a': values(), 'pm/b': values({ 'row-off-px': null }) })}`),
    ].join('\n');
    expect(measuresFromLog(log)).toEqual({ 'pm/a': values(), 'pm/b': values({ 'row-off-px': null }) });
  });

  it('skips the check\'s own hint that names the measures line, printed after it', () => {
    const measures = { 'pm/a': values(), 'pm/b': values({ 'row-off-px': null }) };
    const log = [
      github(`${MEASURES_MARK}${JSON.stringify(measures)}`),
      github('  record: gh run view <this run> --log-failed > space.log, then node scripts/product/rendered/space.mjs --update-baseline --from-log space.log (it reads the SPACE-MEASURES line above)'),
    ].join('\n');
    expect(measuresFromLog(log)).toEqual(measures);
  });

  it('reads the table of an older run: GitHub\'s prefix, ✗ and — (run 48081181863)', () => {
    const log = [
      github('P13 Use of space at 1366 × 900, Arabic (limits: frame-px ≤ 170, …)'),
      github(`  pm/today: ${table('pm/today', values({ 'row-off-px': '65✗', 'rows-off-count': '20✗' }))}`),
      github('      frame-px: the title\'s row 44 px ends at 148; the space between the header and the content is 40 px'),
      github('  pm/today: row-off-px 65 is better than its recorded 121; record it'),
      github('  pm/today: frame-px 216 breaks its limit ≤ 170 (P13.F1: px above the page content). Fix: remove or merge the rows'),
      github(`  chats/list: ${table('chats/list', values({ 'content-share': '28.1✗', 'section-rows': '—' }))}`),
    ].join('\n');
    const measured = measuresFromLog(log);
    expect(Object.keys(measured)).toEqual(['pm/today', 'chats/list']);
    expect(measured['pm/today']).toMatchObject({ 'row-off-px': 65, 'rows-off-count': 20, 'frame-px': 150 });
    expect(measured['chats/list']).toMatchObject({ 'content-share': 28.1, 'section-rows': null });
  });

  it('refuses a table line that lacks a measure, and a log with no measures', () => {
    const short = SPACE_MEASURES.slice(0, 3).map((measure) => `${measure} 0`).join('  ');
    expect(() => measuresFromLog(github(`  pm/a: ${short}`))).toThrow(/pm\/a: the log's line lacks/);
    expect(() => measuresFromLog(github('FAIL space.mjs'))).toThrow(/holds no space.mjs measures/);
  });
});
