import { describe, expect, it } from 'vitest';
import { saudiMobile } from './signing';

describe('saudiMobile', () => {
  it('accepts a Saudi mobile in any common form', () => {
    for (const p of ['0554446109', '+966554446109', '966554446109', '00966554446109', '554446109', '055 444 6109', '٠٥٥٤٤٤٦١٠٩']) expect(saudiMobile(p)).toBe('966554446109');
  });
  it('refuses short, landline and foreign numbers', () => {
    for (const p of ['+055444610', '0112502775', '920018322', '+447700900000', '', null]) expect(saudiMobile(p)).toBeNull();
  });
});
