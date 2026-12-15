import { describe, expect, it } from 'vitest';
import { linkedClientChat } from './clientChat';

const LINK = { client_link: '34264462-0ac6-49f4-882c-cd285e238f56' };

describe('linkedClientChat', () => {
  it("files a linked chat under Clients for someone who does not read every client (the WhatsApp manager at «own» or none)", () => {
    expect(linkedClientChat(LINK, false)).toBe(true);
  });
  it('leaves it to the phone match for someone who reads every client (a link to a deleted client)', () => {
    expect(linkedClientChat(LINK, true)).toBe(false);
  });
  it('a chat with no link is not a client chat', () => {
    expect(linkedClientChat({ client_link: '' }, false)).toBe(false);
    expect(linkedClientChat({}, false)).toBe(false);
  });
});
