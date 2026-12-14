/**
 * The limits of P13 Use of space (docs/design-standard.md, checklist rows 21, 22, 23 and 25, and the holes of P13.S4) as
 * scripts/product/rendered/space.mjs measures them, and the baseline that records the pages failing one today
 * (scripts/product/space-baseline.json). Rows 24, 26 and 27 (the phone) are not measured; they stay in the reviewers'
 * inspection. Owner approved 7 Dec 2026: a gate from the first day, whose baseline can only go down.
 * Content share and the counts follow the sample data a preview draws: a gain that comes only from more sample rows
 * is not a gain (UI-SPC-6), and a change to a preview's sample data runs this check (it is in the check's own map).
 *
 * The limits never change per page. The baseline lists, for each page the check measures, only the measures it fails
 * today with today's value. The check fails when:
 *   - a measure without an entry breaks its limit;
 *   - a measure with an entry is worse than its recorded value (pixels: by more than the tolerance);
 *   - a measure with an entry is better than recorded, so the gain is recorded in the same commit and cannot be lost;
 *   - a page the check measures is missing from the baseline's page list (a new page enters with --add);
 *   - a page in the baseline's page list is not measured and not named under `retired` with the reason (BW-SPC-5).
 * `--update-baseline` writes only better values and removes the entries of measures that now pass; it refuses a worse
 * value or a new failure (loweredBaseline). `--add <page> --reason "…"` writes the failures of a page that is not in the page list
 * yet, only in the commit that adds the page to the check, with the reason under `added`, so the diff shows any debt it
 * enters with (BW-SPC-5); a page built after P13 is added with no failures.
 * The file itself is checked against its copy where the branch left main (raisedSince): a hand edit that raises a value,
 * adds a failure to a page already measured, or drops a page without naming it under `retired` with a reason fails too.
 *
 * Where it is measured: the values are those of GitHub's screen image (the browser image of .github/workflows/ci.yml,
 * PLAYWRIGHT_IMAGE), where the gate runs. Another machine draws text a few pixels differently, enough to move row
 * heights and shares: train 14's run 48081181863 measured PM Today's rows 65 px off in the image and 121 on a Mac, the
 * chats list's share 28.1 against 30.6. So the comparison is strict only in the image; elsewhere the differences are
 * printed as notes (space.mjs). In the image the check prints its measures on one line (MEASURES_MARK), and a baseline
 * is recorded from that run's saved log with --update-baseline --from-log, through the same ratchet.
 */

/**
 * Each measure: its limit (max or min), the tolerance used only against a recorded value, what it means, and the fix
 * a failure prints (BW-SPC-4). The counts (BW-SPC-2) keep a new failure from hiding under a page's worst one.
 */
const ROW_FIX = 'keep each row to one line: shorter cell text, a status chip instead of a sentence, the details on the row\'s own page';
const HOLE_FIX = 'put the short card under its neighbour, give it a smaller board size, or let the next card rise beside it (pmBoardPack)';
export const SPACE_LIMITS = {
  'frame-px': { max: 170, tolerance: 2, rule: 'P13.F1', what: 'px above the page content (top bar, section bar, page header)', fix: 'remove or merge the rows listed between the header and the content (a breadcrumb, a lone sentence or button, a picker on its own row): into the header row or into the content' },
  'section-rows': { max: 1, tolerance: 0, rule: 'P13.F2', what: 'rows of the workspace section bar', fix: 'shorten the section names or let the least-used places go into «المزيد»' },
  'current-hidden': { max: 0, tolerance: 0, rule: 'P13.F2', what: 'the current place hidden inside «المزيد» (1 = hidden)', fix: 'keep the current place on the bar (WorkspaceFrame moves it out of «المزيد»)' },
  'content-share': { min: 60, tolerance: 1, rule: 'P13.M row 22', what: '% of the first screen under the frame that the content fills', fix: 'let the content use the column: wider or fewer cards, no empty side area, nothing between the header and the content' },
  'row-off-px': { max: 0, tolerance: 1, rule: 'P13.S5.1', what: 'px the furthest table row on the page is outside 56–64 px', fix: ROW_FIX },
  'rows-off-count': { max: 0, tolerance: 0, rule: 'P13.S5.1', what: 'table rows on the page outside 56–64 px', fix: ROW_FIX },
  'head-off-px': { max: 0, tolerance: 1, rule: 'P13.S5.1', what: 'px the furthest table header row is outside 40–44 px', fix: 'one line of 40–44 px: shorter headings' },
  'heads-off-count': { max: 0, tolerance: 0, rule: 'P13.S5.1', what: 'table header rows on the page outside 40–44 px', fix: 'one line of 40–44 px: shorter headings' },
  'alone-rows': { max: 0, tolerance: 0, rule: 'P13.S1.3', what: 'rows under the header holding only one button, link, tag, alert, view switch or sentence', fix: 'put the lone item in the header row (P13.S1) or inside the content box it belongs to' },
  'hole-px': { max: 24, tolerance: 2, rule: 'P13.S4, owner rule 16', what: 'px of the tallest empty area under a card while a card beside it goes on and more content follows below (the board leaves at most 16 + 8)', fix: HOLE_FIX },
  'hole-count': { max: 0, tolerance: 0, rule: 'P13.S4, owner rule 16', what: 'cards leaving an empty area of more than 24 px under them while a card beside them goes on', fix: HOLE_FIX },
  'header-main': { max: 1, tolerance: 0, rule: 'P13.S1.2', what: 'main buttons in the header row', fix: 'one main button; the others into «إجراءات أخرى»' },
  'header-secondary': { max: 1, tolerance: 0, rule: 'P13.S1.2', what: 'other buttons in the header row (back, close, refresh and the menu not counted)', fix: 'one other button; the rest into «إجراءات أخرى»' },
  'header-menus': { max: 1, tolerance: 0, rule: 'P13.S1.2', what: 'action menus in the header row', fix: 'one «إجراءات أخرى» menu holding every further action' },
  'title-tags': { max: 3, tolerance: 0, rule: 'P13.S1.1', what: 'status tags in the page header', fix: 'at most three tags; the rest in the details card' },
  'empty-menus': { max: 0, tolerance: 0, rule: 'P13.S1.8', what: '«إجراءات أخرى» menus on the first screen that open with no action', fix: 'do not draw a menu with no action' },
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
 * Returns { failures, gains, passing, listed } as readable lines; failures and gains both fail the check. `listed` repeats
 * the failures about the page list itself (a page missing from it, or listed but not measured), which do not depend on
 * how a machine draws text, so they fail on every machine.
 */
export function compareSpace(current, baseline) {
  const failures = [], gains = [], passing = [], listed = [];
  const known = new Set(baseline.pages ?? []);
  for (const [page, values] of Object.entries(current)) {
    if (!known.has(page)) {
      const line = `${page}: not in the baseline's pages; a page enters only with --update-baseline --add ${page} in the commit that adds it`;
      failures.push(line);
      listed.push(line);
      continue;
    }
    const recorded = baseline.failing?.[page] ?? {};
    for (const measure of SPACE_MEASURES) {
      const value = values[measure];
      const limit = SPACE_LIMITS[measure];
      const within = withinLimit(measure, value);
      if (!(measure in recorded)) {
        if (!within) failures.push(`${page}: ${measure} ${value} breaks its limit ${'max' in limit ? '≤ ' + limit.max : '≥ ' + limit.min} (${limit.rule}: ${limit.what}). Fix: ${limit.fix}`);
        continue;
      }
      if (within) { gains.push(`${page}: ${measure} now ${value} keeps its limit; remove the entry (${recorded[measure]})`); continue; }
      const side = againstRecorded(measure, value, recorded[measure]);
      if (side > 0) failures.push(`${page}: ${measure} ${value} is worse than its recorded ${recorded[measure]} (${limit.rule}: ${limit.what}). Fix: ${limit.fix}`);
      else if (side < 0) gains.push(`${page}: ${measure} ${value} is better than its recorded ${recorded[measure]}; record it`);
      else passing.push(`${page}: ${measure} ${value} (recorded ${recorded[measure]})`);
    }
  }
  // A page leaves the check only by name (BW-SPC-5): one with no failures cannot drop out of the measured list unseen.
  for (const page of new Set([...known, ...Object.keys(baseline.failing ?? {})])) {
    if (page in current || baseline.retired?.[page]) continue;
    const line = `${page}: is in the baseline but was not measured; if it left the check, name it under "retired" with the reason`;
    failures.push(line);
    listed.push(line);
  }
  return { failures, gains, passing, listed };
}

/** The mark of the one line on which space.mjs prints its measures in GitHub's screen image, for --from-log. */
export const MEASURES_MARK = 'SPACE-MEASURES ';

/**
 * The measures a space.mjs run printed in a saved log (`gh run view <id> --log-failed > space.log`): the last line
 * that is MEASURES_MARK followed by the measures' JSON object, or, from a run before that line existed, its table (one
 * line per page, «page: measure value measure value …», ✗ marking a failure and — a measure the page does not have).
 * GitHub's prefix on each line is ignored, and so is any other line naming the mark, such as the check's own hint
 * «… (it reads the SPACE-MEASURES line above)». Throws when the log holds neither, or a table line lacks a measure.
 */
export function measuresFromLog(text) {
  const lines = text.split(/\r?\n/);
  const measuresLine = new RegExp(`${MEASURES_MARK}(\\{.*\\})\\s*$`);
  const marked = lines.map((line) => line.match(measuresLine)?.[1]).filter((json) => json !== undefined);
  if (marked.length) return JSON.parse(marked[marked.length - 1]);
  const current = {};
  // A table line names the first two measures in order; a failure line («page: frame-px 216 breaks its limit») does not.
  const row = new RegExp(`(?:^|\\s)([a-z]+/[a-z0-9-]+): (${SPACE_MEASURES[0]} \\S+\\s{2}${SPACE_MEASURES[1]} .*)$`);
  for (const line of lines) {
    const match = line.match(row);
    if (!match) continue;
    const [, page, table] = match;
    const values = {};
    for (const part of table.trim().split(/\s{2,}/)) {
      const [measure, raw = ''] = part.split(' ');
      if (!(measure in SPACE_LIMITS)) throw new Error(`${page}: the log names an unknown measure ${measure}`);
      const written = raw.replace('✗', '');
      const value = written === '—' ? null : Number(written);
      if (written === '' || Number.isNaN(value)) throw new Error(`${page}: the log's ${measure} «${raw}» is not a value`);
      values[measure] = value;
    }
    const missing = SPACE_MEASURES.filter((measure) => !(measure in values));
    if (missing.length) throw new Error(`${page}: the log's line lacks ${missing.join(', ')}`);
    current[page] = values;
  }
  if (!Object.keys(current).length) throw new Error('the log holds no space.mjs measures: save the log of a GitHub screens run that ran space.mjs (gh run view <id> --log-failed > space.log)');
  return current;
}

/**
 * The baseline after recording gains: better values written, passing entries removed. `add` names pages that are not in
 * the page list yet; their current failures are written. Throws on anything that would raise or add an allowance.
 */
export function loweredSpace(current, baseline, add = [], reason = '') {
  const pages = new Set(baseline.pages ?? []);
  const failing = structuredClone(baseline.failing ?? {});
  const added = { ...(baseline.added ?? {}) };
  for (const page of add) {
    if (pages.has(page)) throw new Error(`${page} is already in the baseline; --add is only for a page the check did not measure before.`);
    if (!(page in current)) throw new Error(`${page} was not measured, so it cannot be added.`);
  }
  // A page that is not measured stays only when it is named under `retired` (then it leaves the list) (BW-SPC-5).
  for (const page of [...pages]) {
    if (page in current) continue;
    if (!baseline.retired?.[page]) throw new Error(`${page} is in the baseline but was not measured; name it under "retired" with the reason before it leaves the check.`);
    pages.delete(page);
    delete failing[page];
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
    if (adding && reason && baseline.pages?.length) added[page] = reason;
    pages.add(page);
  }
  const next = { pages: [...pages].sort(), failing: Object.fromEntries(Object.entries(failing).sort(([a], [b]) => a.localeCompare(b))) };
  return {
    ...next,
    ...(Object.keys(added).length ? { added: Object.fromEntries(Object.entries(added).sort(([a], [b]) => a.localeCompare(b))) } : {}),
    ...(baseline.retired ? { retired: baseline.retired } : {}),
  };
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
