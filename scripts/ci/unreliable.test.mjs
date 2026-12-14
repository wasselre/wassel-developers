import { describe, expect, it } from 'vitest';
import { recordUnreliable, unreliableLine } from './unreliable.mjs';

describe('the unreliable-checks log', () => {
  it("quotes the check's own failure, not the runner's count or a stack frame", () => {
    const output = '== chats.mjs\nok chats-inbox-390-ar: fine\nFAIL Chats rendered checks: Error: cut at 920 px\n    at checkBothPanes (chats.mjs:1156:44)\nFAIL design screen checks: 1 of 1 failed: chats.mjs (exit 1)\nexit 1';
    expect(unreliableLine('screens', 'chats.mjs', output)).toBe('screens chats.mjs: failed, then passed on its retry (first run: FAIL Chats rendered checks: Error: cut at 920 px)');
    expect(unreliableLine('units', 'src/a.test.ts', 'adds: expected 1 to be 2')).toBe('units src/a.test.ts: failed, then passed on its retry (first run: adds: expected 1 to be 2)');
    expect(unreliableLine('units', 'b.test.ts', '')).toContain('(first run: no message)');
  });

  it('writes the log file and, on GitHub, a warning on the run; nothing when there is nothing', () => {
    const written = []; const logged = [];
    const write = (file, text) => written.push([file, text]);
    const log = (line) => logged.push(line);
    recordUnreliable([], { env: { UNRELIABLE_LOG: 'u.txt', GITHUB_ACTIONS: 'true' }, write, log });
    expect(written).toEqual([]);
    recordUnreliable(['screens a.mjs: failed, then passed on its retry (first run: 50% done\nx)'], { env: { UNRELIABLE_LOG: 'u.txt', GITHUB_ACTIONS: 'true' }, write, log });
    expect(written).toEqual([['u.txt', 'screens a.mjs: failed, then passed on its retry (first run: 50% done\nx)\n']]);
    expect(logged).toEqual(['::warning title=Unreliable check::screens a.mjs: failed, then passed on its retry (first run: 50  done x)']);
    recordUnreliable(['units b'], { env: {}, write, log });
    expect(written).toHaveLength(1);
  });
});
