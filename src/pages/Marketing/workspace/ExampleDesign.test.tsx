import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ExampleDesign } from './ExampleDesign';

describe('the example shown while a post has no design', () => {
  const drawn = renderToStaticMarkup(<ExampleDesign words="Example design" />);
  it('says in the drawing itself that it is an example', () => expect(drawn).toContain('Example design'));
  it('is only drawn in the page: no file, no address, nothing to press', () => {
    expect(drawn).not.toMatch(/<img|<image|<a |<button|href|src=|url\(/);
    expect(drawn).toContain('aria-hidden="true"');
  });
});
