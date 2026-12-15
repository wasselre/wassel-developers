import { describe, expect, it } from 'vitest';
import { linkedClientChat } from './clientChat';

describe('linkedClientChat', () => {
  it("files a linked chat under Clients for someone who cannot read clients (the WhatsApp manager's inbox)", () => {
    expect(linkedClientChat({ client_link: '34264462-0ac6-49f4-882c-cd285e238f56' }, false)).toBe(true);
  });
  it('leaves it to the phone match for someone who reads clients (a link to a deleted client)', () => {
    expect(linkedClientChat({ client_link: '34264462-0ac6-49f4-882c-cd285e238f56' }, true)).toBe(false);
  });
  it('a chat with no link is not a client chat', () => {
    expect(linkedClientChat({ client_link: '' }, false)).toBe(false);
    expect(linkedClientChat({}, false)).toBe(false);
  });
});
