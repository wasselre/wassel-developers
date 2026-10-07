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
