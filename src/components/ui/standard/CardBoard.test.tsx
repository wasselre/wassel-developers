import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BoardCard, CardBoard } from './CardBoard';

const css = readFileSync(new URL('./CardBoard.css', import.meta.url), 'utf8');
const pmCss = readFileSync(new URL('../../../pages/PropertyManagement/standardPm.css', import.meta.url), 'utf8');

describe('CardBoard (moved from Property management, 14 Dec 2026)', () => {
  it('draws the board, its grid and each card with its heading named and its size marked', () => {
    const html = renderToStaticMarkup(
      <CardBoard className="sales-client">
        <BoardCard title="العميل" size="small" actions={<button type="button">تعديل</button>}><p>نص</p></BoardCard>
        <BoardCard title="المتابعات" size="wide" tall><p>سطر</p></BoardCard>
        <BoardCard title="الملاحظات"><p>سطر</p></BoardCard>
      </CardBoard>,
    );
    expect(html.startsWith('<div class="standard-card-board sales-client"><div class="standard-card-board__grid"><section')).toBe(true);
    expect(html).toMatch(/<section class="standard-board-card" data-board-size="small" aria-labelledby="([^"]+)"><div class="standard-board-card__head"><div class="standard-board-card__title"><h2 id="\1">العميل<\/h2><\/div><button type="button">تعديل<\/button><\/div><p>نص<\/p><\/section>/);
    expect(html).toContain('data-board-size="wide" data-board-tall=""');
    expect(html).toMatch(/<section class="standard-board-card" aria-labelledby="[^"]+"><div class="standard-board-card__head"><div class="standard-board-card__title"><h2 id="[^"]+">الملاحظات<\/h2><\/div><\/div>/);
  });

  it('draws an h3 under a section heading of the page, and the ⓘ right after the heading, before the buttons (B2.4, P13.S7.1)', () => {
    const html = renderToStaticMarkup(
      <BoardCard title="الدفعات" level={3} help={<button type="button" aria-label="عن الدفعات">ⓘ</button>} actions={<button type="button">إضافة</button>}>
        <p>سطر</p>
      </BoardCard>,
    );
    expect(html).toMatch(/<div class="standard-board-card__title"><h3 id="[^"]+">الدفعات<\/h3><button type="button" aria-label="عن الدفعات">ⓘ<\/button><\/div><button type="button">إضافة<\/button><\/div>/);
    expect(html).not.toContain('<h2');
  });

  it('keeps Property management\'s board widths and packing rules, under the standard\'s names', () => {
    // Every board rule of standardPm.css has its twin here: the same breakpoints, spans and packed rows.
    const rules = (text: string, grid: string, size: string, packed: string, placed: string, prefix: string) => [
      `(min-width: ?700px)`, `${grid} \\{ ?grid-template-columns: ?repeat\\(6, ?minmax\\(0, ?1fr\\)\\); ?align-items: ?start; ?\\}`,
      `${grid} > \\[${size}="medium"\\] \\{ ?grid-column: ?span 3; ?\\}`,
      `(min-width: ?900px)`, `${grid} \\{ ?grid-template-columns: ?repeat\\(12, ?minmax\\(0, ?1fr\\)\\); ?\\}`,
      `${grid} > \\[${size}="small"\\] \\{ ?grid-column: ?span 4; ?\\}`,
      `${grid} > \\[${size}="medium"\\] \\{ ?grid-column: ?span 6; ?\\}`,
      `${grid} > \\[${size}="wide"\\] \\{ ?grid-column: ?span 8; ?\\}`,
      `${grid}\\[${packed}\\] \\{ ?grid-auto-rows: ?4px; ?row-gap: ?0; ?align-items: ?start; ?\\}`,
      `${grid}\\[${packed}\\] > \\[${placed}\\] \\{\\s*grid-column: ?var\\(${prefix}-col\\) / span var\\(${prefix}-span\\);\\s*grid-row: ?var\\(${prefix}-row\\) / span var\\(${prefix}-rows\\);\\s*align-self: ?start;\\s*\\}`,
    ].map((rule) => new RegExp(rule).test(text));
    const pm = rules(pmCss, '\\.pm-standard--board > \\.standard-screen-state > \\.standard-screen-state__content', 'data-pm-size', 'data-pm-packed', 'data-pm-placed', '--pm');
    const standard = rules(css, '\\.standard-card-board > \\.standard-card-board__grid', 'data-board-size', 'data-board-packed', 'data-board-placed', '--board');
    expect(pm.every(Boolean)).toBe(true);
    expect(standard).toEqual(pm);
    expect(css).toMatch(/\.standard-card-board \{ container: standard-card-board \/ inline-size;/);
    expect(css).toMatch(/@container standard-card-board \(min-width: 700px\)/);
    expect(css).toMatch(/@container standard-card-board \(min-width: 900px\)/);
  });
});
