import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RecordLayout } from './RecordLayout';

const css = readFileSync(new URL('./RecordLayout.css', import.meta.url), 'utf8').replace(/\s+/g, ' ');

describe('RecordLayout (P13.K1)', () => {
  it('draws what applies now, then the boxes, then MAIN before SIDE, in reading order', () => {
    const html = renderToStaticMarkup(
      <RecordLayout
        className="pm-x"
        above={<><p>notice one</p><button type="button">pending action</button></>}
        figures={<div role="group" aria-label="figures">boxes</div>}
        main={<section>next step</section>}
        side={<section>details</section>}
      />,
    );
    expect(html.startsWith('<div class="standard-record pm-x">')).toBe(true);
    const order = ['notice one', 'pending action', 'boxes', 'standard-record__main', 'next step', 'standard-record__side', 'details'].map((part) => html.indexOf(part));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // What applies now stands directly in the record, each child on its own line: no wrapper of its own.
    expect(html).toContain('<div class="standard-record pm-x"><p>notice one</p><button');
  });

  it('can stand without a notice or boxes', () => {
    const html = renderToStaticMarkup(<RecordLayout main="m" side="s" />);
    expect(html).toBe('<div class="standard-record"><div class="standard-record__columns"><div class="standard-record__main">m</div><div class="standard-record__side">s</div></div></div>');
  });

  it('measures its own width: two thirds and one third from 900 px of record, one column below', () => {
    expect(css).toContain('container: standard-record / inline-size;');
    expect(css).toMatch(/@container standard-record \(min-width: 900px\) \{ \.standard-record__columns \{ grid-template-columns: minmax\(0, 2fr\) minmax\(0, 1fr\); \} \}/);
    expect(css).toMatch(/\.standard-record__columns \{ display: grid; min-width: 0; grid-template-columns: minmax\(0, 1fr\);/);
  });

  it('lets a table fit its column: no 720 px floor, the first column keeps 8rem', () => {
    expect(css).toMatch(/\.standard-record__side \.standard-data-list__table td \{ min-width: 0; \}/);
    expect(css).toMatch(/\.standard-record__side \.standard-data-list__table \.standard-data-list__identifying \{ min-width: 8rem; \}/);
  });
});
