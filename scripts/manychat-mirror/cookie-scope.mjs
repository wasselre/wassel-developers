// This transfer grants Browserbase the owner's existing ManyChat session.
// Never expand this allowlist to Facebook, Google, or an entire Chrome profile.
export const MANYCHAT_COOKIE_URLS = ['https://app.manychat.com/', 'https://manychat.com/'];

export function scopedManyChatCookies(cookies) {
  if (!Array.isArray(cookies)) throw new Error('Invalid cookie response.');
  const allowed = cookies.filter(cookie => {
    const domain = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
    return domain === 'manychat.com' || domain.endsWith('.manychat.com');
  });
  if (!allowed.length) throw new Error('No ManyChat cookies found in the selected Chrome profile.');
  // Copy only Playwright cookie fields; keep values in memory, never an archive.
  return allowed.map(({ name, value, domain, path, expires, httpOnly, secure, sameSite, partitionKey }) => ({
    name, value, domain, path, expires, httpOnly, secure, sameSite,
    ...(partitionKey ? { partitionKey } : {}),
  }));
}

export function parseManyChatCookieExport(text) {
  if (Buffer.byteLength(text, 'utf8') > 256 * 1024) throw new Error('Cookie export exceeds size limit.');
  const exported = JSON.parse(text);
  if (!Array.isArray(exported) || !exported.length || exported.length > 100) throw new Error('Expected a ManyChat-only JSON cookie array.');
  const scoped = scopedManyChatCookies(exported);
  if (scoped.length !== exported.length) throw new Error('Cookie export includes another site; export ManyChat only.');
  return exported.map(cookie => {
    if (typeof cookie.name !== 'string' || !cookie.name || typeof cookie.value !== 'string' ||
        typeof cookie.path !== 'string' || !cookie.path.startsWith('/')) throw new Error('Invalid exported cookie fields.');
    const site = String(cookie.sameSite || 'unspecified').toLowerCase();
    const sites = { strict: 'Strict', lax: 'Lax', none: 'None', no_restriction: 'None', unspecified: 'Lax' };
    if (!sites[site]) throw new Error('Unsupported cookie same-site field.');
    const expires = cookie.expires ?? cookie.expirationDate ?? -1;
    if (typeof expires !== 'number' || !Number.isFinite(expires)) throw new Error('Invalid cookie expiry.');
    return { name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path,
      expires: expires > 0 ? expires : -1, httpOnly: Boolean(cookie.httpOnly), secure: Boolean(cookie.secure), sameSite: sites[site],
      ...(typeof cookie.partitionKey === 'string' ? { partitionKey: cookie.partitionKey } : {}) };
  });
}
