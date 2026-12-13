/** What the server keeps when the platform has not given a name: our own label with the account's number, or the number alone. */
const PLACEHOLDER = /^(instagram business account|facebook page)\s+\d+$/i;
const looksLikeId = (name: string) => /^\d{8,}$/.test(name) || (name.length > 30 && /^[\w-]+$/.test(name) && /\d/.test(name));

/**
 * The account's name as the Accounts page writes it, or null when only a number is known. «@» belongs to a handle: a
 * Facebook or LinkedIn Page has a name, and a name with a space in it is no handle anywhere. The platform is the text
 * the record holds; one this app does not know yet gets a handle's rule.
 */
export function accountName(platform: string, raw: string | null | undefined): string | null {
  const name = (raw ?? '').trim().replace(/^@+/, '');
  if (!name || PLACEHOLDER.test(name) || looksLikeId(name)) return null;
  return platform === 'facebook' || platform === 'linkedin' || /\s/.test(name) ? name : `@${name}`;
}
