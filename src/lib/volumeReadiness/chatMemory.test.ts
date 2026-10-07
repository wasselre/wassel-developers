import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/types';
import { createThreadMemory, createChatEventWindow } from './chatMemory';
const messages = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), date: String(i) } as ChatMessage));
describe('chat memory during long sessions', () => {
  it('keeps only 30 visited inactive threads with 50 messages and preserves active history', () => {
    const memory = createThreadMemory();
    let threads: Record<string, ChatMessage[]> = { active: messages(3000) };
    for (let i = 0; i < 11629; i++) {
      const wid = `chat-${i}`; memory.touch(wid);
      threads = memory.prune({ ...threads, [wid]: messages(100) }, new Set(['active']));
    }
    expect(Object.keys(threads)).toHaveLength(31);
    expect(threads.active).toHaveLength(3000);
    expect(threads['chat-11628']).toHaveLength(50);
    expect(threads['chat-0']).toBeUndefined();
    memory.touch('active'); threads = memory.prune(threads, new Set());
    expect(Object.keys(threads)).toHaveLength(30);
    expect(threads.active).toHaveLength(50);
  });
  it('does not retain unopened threads or lose pending sends', () => {
    const memory = createThreadMemory();
    const pending = [{ id: 'pending:send', pending: true } as ChatMessage];
    const result = memory.prune({ unseen: messages(50), sending: pending }, new Set());
    expect(result.unseen).toBeUndefined();
    expect(result.sending).toBe(pending);
  });
  it('deduplicates overlapping channels while allowing edits and acknowledgement updates', () => {
    const observe = createChatEventWindow(3);
    expect(observe('m', 'sent')).toEqual({ known: false, duplicate: false });
    expect(observe('m', 'sent').duplicate).toBe(true);
    expect(observe('m', 'read')).toEqual({ known: true, duplicate: false });
    expect(observe('m', 'revoked').duplicate).toBe(false);
    for (let i = 0; i < 4; i++) observe(String(i), 'event');
    expect(observe('m', 'new').known).toBe(false);
    const huge = 'x'.repeat(600_000); observe('huge', huge);
    expect(observe('huge', huge).known).toBe(false); // oversize payload cannot bloat the dedup cache
  });
});
