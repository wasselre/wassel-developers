import { describe, expect, it } from 'vitest';
import { accountName } from './accountName';

describe('an account’s name on the Accounts page', () => {
  it('writes a handle with @, and a Page’s name or any name with a space without it', () => {
    expect(accountName('instagram', 'waha.homes')).toBe('@waha.homes');
    expect(accountName('tiktok', '@waha.homes')).toBe('@waha.homes');
    expect(accountName('facebook', 'Waha')).toBe('Waha');
    expect(accountName('linkedin', 'Waha Homes for Real Estate Development')).toBe('Waha Homes for Real Estate Development');
    expect(accountName('tiktok', 'منازل الواحة')).toBe('منازل الواحة');
  });

  it('never shows a number in place of a name', () => {
    for (const raw of ['Instagram business account 17800000000000000', 'Facebook Page 100000000000000', '17800000000000000', '-000AbCdEfGhIjKlMnOpQrStUvWxYz012345', '', '  ', null, undefined]) {
      expect(accountName('instagram', raw)).toBeNull();
    }
    // A short name made of figures, or one that holds some, is still a name.
    expect(accountName('x', '966homes')).toBe('@966homes');
  });
});
