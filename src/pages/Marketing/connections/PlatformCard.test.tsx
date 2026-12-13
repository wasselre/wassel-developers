import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlatformCard, PlatformCardGrid } from './PlatformCard';

const draw = (node: React.ReactElement) => renderToStaticMarkup(<PlatformCardGrid label="Platforms">{node}</PlatformCardGrid>);

describe('PlatformCard', () => {
  it('is a named list item that carries its platform, with the page’s own parts in reading order', () => {
    const html = draw(<PlatformCard platform="google_ads" id="connection-google_ads" name="Google Ads" subtitle="Search" status={{ label: 'Not connected', tone: 'sand' }}
      line="2 accounts" note={<p className="social-account__line">Reason</p>} notice="Read this first" action={<button type="button">Connect</button>} />);
    expect(html).toContain('role="list" aria-label="Platforms"');
    expect(html).toMatch(/<article[^>]*role="listitem"[^>]*data-platform="google_ads"[^>]*aria-labelledby="connection-google_ads"/);
    expect(html).toContain('<p class="social-account__line">Reason</p>');
    const order = ['Google Ads</h2>', 'Not connected', 'Search', '2 accounts', 'Reason', 'Read this first', 'Connect</button>'].map(part => html.indexOf(part));
    expect(order.every(at => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('leaves out every part the page does not pass', () => {
    const html = draw(<PlatformCard platform="x" name="X" headingLevel={3} status={{ label: 'Connected', tone: 'success' }} />);
    expect(html).toContain('X</h3>');
    for (const part of ['subtitle', 'account', 'line', 'note', 'notice', 'foot', 'details']) expect(html).not.toContain(`platform-card__${part}`);
  });

  it('draws a connected account as plain text with its whole name, in the direction of the name, never as a control', () => {
    const name = '@waha.homes.riyadh.official';
    const html = draw(<PlatformCard platform="instagram" name="Instagram" status={{ label: 'Connected', tone: 'success' }} account={name} />);
    expect(html).toMatch(/<div class="platform-card__account"><svg[^>]*aria-hidden="true"/);
    expect(html).toContain(`<bdi dir="auto" title="${name}">${name}</bdi>`);
    expect(html).not.toMatch(/<(a|button)\b/);
  });

  it('accepts plain text where there is no button', () => {
    expect(draw(<PlatformCard platform="facebook" name="Facebook" status={{ label: 'Unavailable', tone: 'sand' }} action="Someone with permission links it." />)).toContain('Someone with permission links it.');
  });

  it('opens its details after the card, joined to the button that opens them', () => {
    const card = (open: boolean) => draw(<PlatformCard platform="meta" name="Meta" status={{ label: 'Connected', tone: 'success' }} details={{ label: 'Details', open, onToggle: () => undefined, content: <p>Accounts</p> }} />);
    expect(card(false)).toContain('aria-expanded="false"');
    expect(card(false)).not.toContain('Accounts');
    const html = card(true), panel = /aria-controls="([^"]+)"/.exec(html)?.[1];
    expect(panel).toBeTruthy();
    expect(html).toContain(`id="${panel}" role="listitem" aria-label="Details: Meta"><p>Accounts</p>`);
    expect(html.indexOf('</article>')).toBeLessThan(html.indexOf('<p>Accounts</p>'));
  });

  it('keeps the name, the status and the line under them in one block beside the mark, so a long status can drop under the name', () => {
    const html = draw(<PlatformCard platform="instagram" name="Instagram" subtitle="Posts and Reels" status={{ label: 'Posts through a partner service', tone: 'sand' }} />);
    const title = /<div class="platform-card__title">(.*?)<\/div>/.exec(html)?.[1] ?? '';
    const order = ['Instagram</h2>', 'Posts through a partner service', 'Posts and Reels'].map(part => title.indexOf(part));
    expect(order.every(at => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
