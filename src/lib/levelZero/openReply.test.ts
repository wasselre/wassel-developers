import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/types';
import { mergeMessages, textStillGoes } from './openReply';

const m = (id: string, date: string, ack: ChatMessage['ack'] = null) => ({ id, date, ack }) as ChatMessage;

describe('the conversation of an open reply', () => {
  it('puts pages and fresh reads into one thread: each message once, in order, the fresh copy wins', () => {
    const shown = [m('b', '2026-12-13T10:01:00Z', 'sent'), m('c', '2026-12-13T10:02:00Z')];
    const out = mergeMessages(shown, [m('a', '2026-12-13T10:01:00Z'), m('b', '2026-12-13T10:01:00Z', 'read'), m('d', '2026-12-13T10:03:00Z')]);
    expect(out.map((x) => [x.id, x.ack])).toEqual([['a', null], ['b', 'read'], ['c', null], ['d', null]]);
  });

  it('takes text on an official line for 24 hours after the customer wrote, and always on another line', () => {
    const now = Date.parse('2026-12-13T12:00:00Z');
    expect(textStillGoes({ official: true }, '2026-12-12T12:00:01Z', now)).toBe(true);
    expect(textStillGoes({ official: true }, '2026-12-12T12:00:00Z', now)).toBe(false);
    expect(textStillGoes({ official: true }, null, now)).toBe(false);
    expect(textStillGoes({ official: false }, null, now)).toBe(true);
  });
});
