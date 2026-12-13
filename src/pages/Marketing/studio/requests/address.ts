/**
 * Opening New content by address, for a button on another page (agreed with Officer: Marketing design, 13 Dec 2026):
 * /m/content?new=content, with &project=… when one is chosen. The page takes `new` out of the address at once, so a
 * refresh, a close or Back never opens the form again. Everything else in the address stays exactly as it was written.
 */
export function takeNewContent(search: string): { asked: boolean; search: string } {
  const parts = search.replace(/^\?/, '').split('&').filter(Boolean);
  const rest = parts.filter((part) => part !== 'new=content');
  return rest.length === parts.length ? { asked: false, search } : { asked: true, search: rest.length ? `?${rest.join('&')}` : '' };
}
