/**
 * The limits of P13 Use of space (docs/design-standard.md, checklist rows 21 to 27) as scripts/product/rendered/space.mjs
 * measures them, and the baseline that records the pages failing one today (scripts/product/space-baseline.json).
 * Owner approved 7 Dec 2026: a gate from the first day, whose baseline can only go down.
 *
 * The limits never change per page. The baseline lists, for each page the check measures, only the measures it fails
 * today with today's value. The check fails when:
 *   - a measure without an entry breaks its limit;
 *   - a measure with an entry is worse than its recorded value (pixels: by more than the tolerance);
 *   - a measure with an entry is better than recorded, so the gain is recorded in the same commit and cannot be lost;
 *   - a page the check measures is missing from the baseline's page list (a new page enters with --add).
 * `--update-baseline` writes only better values and removes the entries of measures that now pass; it refuses a worse
 * value or a new failure (loweredBaseline). `--add <page>` writes the failures of a page that is not in the page list
 * yet, only in the commit that adds the page to the check; a page built after P13 is added with no failures.
 * The file itself is checked against its copy where the branch left main (raisedSince): a hand edit that raises a value,
 * adds a failure to a page already measured, or drops a page without naming it under `retired` with a reason fails too.
 */

/** Each measure: its limit (max or min), the tolerance used only against a recorded value, and what it means. */
export const SPACE_LIMITS = {
  'frame-px': { max: 170, tolerance: 2, rule: 'P13.F1', what: 'px above the page content (top bar, section bar, page header)' },
  'section-rows': { max: 1, tolerance: 0, rule: 'P13.F2', what: 'rows of the workspace section bar' },
  'current-hidden': { max: 0, tolerance: 0, rule: 'P13.F2', what: 'the current place hidden inside «المزيد» (1 = hidden)' },
  'content-share': { min: 60, tolerance: 1, rule: 'P13.M row 22', what: '% of the first screen under the frame that the content fills' },
  'row-off-px': { max: 0, tolerance: 1, rule: 'P13.S5.1', what: 'px the furthest table row on the first screen is outside 56–64 px' },
  'head-off-px': { max: 0, tolerance: 1, rule: 'P13.S5.1', what: 'px the furthest table header row is outside 40–44 px' },
  'alone-rows': { max: 0, tolerance: 0, rule: 'P13.S1.3', what: 'rows under the header holding only one button, link, tag, alert, view switch or sentence' },
  'hole-px': { max: 24, tolerance: 2, rule: 'P13.S4, owner rule 16', what: 'px of the tallest empty area under a card while a card beside it goes on and more content follows below (the board leaves at most 16 + 8)' },
  'header-main': { max: 1, tolerance: 0, rule: 'P13.S1.2', what: 'main buttons in the header row' },
  'header-secondary': { max: 1, tolerance: 0, rule: 'P13.S1.2', what: 'other buttons in the header row (back, close, refresh and the menu not counted)' },
  'header-menus': { max: 1, tolerance: 0, rule: 'P13.S1.2', what: 'action menus in the header row' },
  'title-tags': { max: 3, tolerance: 0, rule: 'P13.S1.1', what: 'status tags in the page header' },
  'empty-menus': { max: 0, tolerance: 0, rule: 'P13.S1.8', what: '«إجراءات أخرى» menus on the first screen that open with no action' },
};
export const SPACE_MEASURES = Object.keys(SPACE_LIMITS);

/** True when the value keeps its limit (a measure a page does not have, null, keeps it). */
export function withinLimit(measure, value) {
  const limit = SPACE_LIMITS[measure];
  if (!limit) throw new Error(`Unknown space measure ${measure}`);
  if (value === null || value === undefined) return true;
  return 'max' in limit ? value <= limit.max : value >= limit.min;
}

/** -1 when value is better than recorded beyond the tolerance, 1 when worse beyond it, 0 within it. */
export function againstRecorded(measure, value, recorded) {
  const limit = SPACE_LIMITS[measure];
  const better = 'max' in limit ? recorded - value : value - recorded;
  if (better > limit.tolerance) return -1;
  if (better < -limit.tolerance) return 1;
  return 0;
}

/**
 * current: { page: { measure: value } } for the pages measured. baseline: { pages: [...], failing: { page: { measure: value } } }.
 * Returns { failures, gains, passing } as readable lines; failures and gains both fail the check.
 */
export function compareSpace(current, baseline) {
  const failures = [], gains = [], passing = [];
  const known = new Set(baseline.pages ?? []);
  for (const [page, values] of Object.entries(current)) {
    if (!known.has(page)) { failures.push(`${page}: not in the baseline's pages; a page enters only with --update-baseline --add ${page} in the commit that adds it`); continue; }
    const recorded = baseline.failing?.[page] ?? {};
    for (const measure of SPACE_MEASURES) {
      const value = values[measure];
      const limit = SPACE_LIMITS[measure];
      const within = withinLimit(measure, value);
      if (!(measure in recorded)) {
        if (!within) failures.push(`${page}: ${measure} ${value} breaks its limit ${'max' in limit ? '≤ ' + limit.max : '≥ ' + limit.min} (${limit.rule}: ${limit.what})`);
        continue;
      }
      if (within) { gains.push(`${page}: ${measure} now ${value} keeps its limit; remove the entry (${recorded[measure]})`); continue; }
      const side = againstRecorded(measure, value, recorded[measure]);
      if (side > 0) failures.push(`${page}: ${measure} ${value} is worse than its recorded ${recorded[measure]} (${limit.rule}: ${limit.what})`);
      else if (side < 0) gains.push(`${page}: ${measure} ${value} is better than its recorded ${recorded[measure]}; record it`);
      else passing.push(`${page}: ${measure} ${value} (recorded ${recorded[measure]})`);
    }
  }
  for (const page of Object.keys(baseline.failing ?? {})) {
    if (!(page in current)) failures.push(`${page}: has baseline entries but was not measured`);
  }
  return { failures, gains, passing };
}

/**
 * The baseline after recording gains: better values written, passing entries removed. `add` names pages that are not in
 * the page list yet; their current failures are written. Throws on anything that would raise or add an allowance.
 */
export function loweredSpace(current, baseline, add = []) {
  const pages = new Set(baseline.pages ?? []);
  const failing = structuredClone(baseline.failing ?? {});
  for (const page of add) {
    if (pages.has(page)) throw new Error(`${page} is already in the baseline; --add is only for a page the check did not measure before.`);
    if (!(page in current)) throw new Error(`${page} was not measured, so it cannot be added.`);
  }
  for (const [page, values] of Object.entries(current)) {
    const adding = add.includes(page);
    if (!pages.has(page) && !adding) throw new Error(`${page} is not in the baseline's pages; add it with --add ${page} in the commit that adds it to the check.`);
    const recorded = failing[page] ?? {};
    const next = {};
    for (const measure of SPACE_MEASURES) {
      const value = values[measure];
      if (withinLimit(measure, value)) continue;
      if (adding) { next[measure] = value; continue; }
      if (!(measure in recorded)) throw new Error(`${page}: ${measure} ${value} breaks its limit and has no entry; the baseline cannot take a new failure.`);
      if (againstRecorded(measure, value, recorded[measure]) > 0) throw new Error(`${page}: ${measure} ${value} is worse than its recorded ${recorded[measure]}; the baseline may only go down.`);
      // Within the tolerance the recorded value stays, so noise never moves the baseline either way.
      next[measure] = againstRecorded(measure, value, recorded[measure]) < 0 ? value : recorded[measure];
    }
    if (Object.keys(next).length) failing[page] = next; else delete failing[page];
    pages.add(page);
  }
  const next = { pages: [...pages].sort(), failing: Object.fromEntries(Object.entries(failing).sort(([a], [b]) => a.localeCompare(b))) };
  return baseline.retired ? { ...next, retired: baseline.retired } : next;
}

/** True when `next` is worse than `previous` for the measure, with no tolerance (the file only ever holds measured values). */
function worse(measure, next, previous) {
  return 'max' in SPACE_LIMITS[measure] ? next > previous : next < previous;
}

/**
 * Lines naming every way `next` (the working file) allows more than `previous` (the file where the branch left main).
 * Empty when the baseline only went down. A new page may enter with its failures; a page leaving the check must be
 * listed under `retired` with the reason.
 */
export function raisedSince(previous, next) {
  const raised = [];
  const before = new Set(previous.pages ?? []);
  const after = new Set(next.pages ?? []);
  for (const page of before) {
    if (!after.has(page) && !next.retired?.[page]) raised.push(`${page} left the baseline's pages; name it under "retired" with the reason`);
  }
  for (const [page, values] of Object.entries(next.failing ?? {})) {
    if (!after.has(page)) raised.push(`${page} has failures but is not in the baseline's pages`);
    if (!before.has(page)) continue;
    const recorded = previous.failing?.[page] ?? {};
    for (const [measure, value] of Object.entries(values)) {
      if (!(measure in SPACE_LIMITS)) raised.push(`${page}: unknown measure ${measure}`);
      else if (!(measure in recorded)) raised.push(`${page}: ${measure} ${value} is a new failure; the baseline may only go down`);
      else if (worse(measure, value, recorded[measure])) raised.push(`${page}: ${measure} raised from ${recorded[measure]} to ${value}; the baseline may only go down`);
    }
  }
  return raised;
}
