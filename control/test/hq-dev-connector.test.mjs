// The hq-dev connector's MCP handling, tools, upload checks and transcriber rules, without Deno or a database.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HqDevError, MAX_UPLOAD_BYTES, TOOLS, decodeUpload, handleMcp, jobKey, parseJobKey, refusalCode, storedName, toolArguments,
  wizperRequest, wizperText,
} from '../supabase/functions/hq-dev/core.mjs';

// Every development-space migration: the operations the database offers.
const read = (files) => files.map((file) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8')).join('\n');
const migration = read(['20261127120000_hq_dev_space.sql', '20261128120000_hq_dev_whiteboard.sql', '20261128170000_hq_dev_stage.sql']);
const goalsMigration = read(['20261129150000_hq_dev_goals.sql']);

function fakeDeps() {
  const calls = [];
  return {
    calls,
    runGoals: async (op, args) => {
      calls.push(['goals', op, args]);
      if (op === 'update.post' && !args.happened) throw { message: 'invalid_happened' };
      return { goals: op, args };
    },
    run: async (op, args) => {
      calls.push([op, args]);
      if (op === 'process.save' && !args.title) throw { message: 'invalid_title' };
      return { op, args };
    },
    special: { upload: async (args) => ({ uploaded: args.name }), fileUrl: async () => ({ url: 'https://signed.example.test' }), deleteFile: async () => ({}), transcribe: async () => ({ status: 'pending' }) },
  };
}

describe('development goals tools', () => {
  it('run through the goals dispatcher, never the development space one', async () => {
    const deps = fakeDeps();
    const answer = await handleMcp({ jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'post_goal_update', arguments: { goalId: 'g', happened: 'Shipped it', next: 'Check it', author: 'someone else' } } }, deps);
    expect(answer.result.structuredContent.result).toEqual({ goals: 'update.post', args: { goalId: 'g', happened: 'Shipped it', next: 'Check it' } });
    expect(deps.calls).toEqual([['goals', 'update.post', { goalId: 'g', happened: 'Shipped it', next: 'Check it' }]]);
    const refused = await handleMcp({ jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'post_goal_update', arguments: {} } }, deps);
    expect(refused.result).toMatchObject({ isError: true, content: [{ text: 'Refused: invalid_happened' }] });
  });

  it('tell Claude to show the daily update before posting it and to capture new asks', async () => {
    const init = await handleMcp({ jsonrpc: '2.0', id: 32, method: 'initialize', params: {} }, fakeDeps());
    expect(init.result.instructions).toMatch(/post_goal_update only after they agree/);
    expect(init.result.instructions).toMatch(/capture_ask/);
    expect(TOOLS.find((t) => t.name === 'post_goal_update').description).toMatch(/ALWAYS show the person the draft/);
    expect(TOOLS.filter((t) => t.goals).map((t) => t.name)).toEqual(['list_goals', 'get_goal', 'post_goal_update', 'edit_goal_update',
      'set_goal_status', 'tick_goal_check', 'link_goal', 'capture_ask', 'list_asks', 'goals_week', 'save_goal', 'decide_ask', 'list_team']);
  });
});

describe('MCP handling', () => {
  it('initializes, lists every tool and ignores notifications', async () => {
    const deps = fakeDeps();
    const init = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, deps);
    expect(init.result).toMatchObject({ protocolVersion: '2025-03-26', serverInfo: { name: 'wassel-hq-dev' }, capabilities: { tools: {} } });
    expect(await handleMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, deps)).toBeNull();
    const list = await handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, deps);
    expect(list.result.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    expect(list.result.tools.find((t) => t.name === 'list_processes').annotations.readOnlyHint).toBe(true);
    expect(list.result.tools.find((t) => t.name === 'delete_step').annotations.destructiveHint).toBe(true);
  });

  it('runs a tool as its development-space operation, keeping only the arguments it names', async () => {
    const deps = fakeDeps();
    const answer = await handleMcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'save_process', arguments: { workspace: 'property', title: 'Rent', extra: 'dropped' } } }, deps);
    expect(deps.calls).toEqual([['process.save', { workspace: 'property', title: 'Rent' }]]);
    expect(JSON.parse(answer.result.content[0].text).op).toBe('process.save');
  });

  it('reports a database refusal as a tool error, an unknown tool or method as a protocol error', async () => {
    const deps = fakeDeps();
    const refused = await handleMcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'save_process', arguments: {} } }, deps);
    expect(refused.result).toMatchObject({ isError: true, content: [{ text: 'Refused: invalid_title' }] });
    expect((await handleMcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'drop_table' } }, deps)).error.code).toBe(-32602);
    expect((await handleMcp({ jsonrpc: '2.0', id: 6, method: 'resources/list' }, deps)).error.code).toBe(-32601);
    expect((await handleMcp({ id: 7 }, deps)).error.code).toBe(-32600);
    const batch = await handleMcp([{ jsonrpc: '2.0', id: 8, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }], deps);
    expect(batch).toEqual([{ jsonrpc: '2.0', id: 8, result: {} }]);
  });

  it('only offers operations the database has, never the token or catalogue-free ones', () => {
    for (const tool of TOOLS.filter((t) => t.op && t.op !== 'whoami')) {
      expect(tool.goals ? goalsMigration : migration, tool.op).toContain(`'${tool.op}'`);
    }
    expect(TOOLS.some((t) => /token/.test(t.op ?? ''))).toBe(false);
    expect(() => toolArguments(TOOLS[0], [1])).toThrow(HqDevError);
  });
});

describe('uploads and refusals', () => {
  it('decodes base64 within the limit and cleans file names', () => {
    expect(Array.from(decodeUpload(Buffer.from('hi').toString('base64')))).toEqual([104, 105]);
    expect(Array.from(decodeUpload('data:image/png;base64,' + Buffer.from('x').toString('base64')))).toEqual([120]);
    expect(() => decodeUpload('not base64!')).toThrow('invalid_data');
    expect(() => decodeUpload('A'.repeat(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 4))).toThrow('file_too_large');
    expect(() => decodeUpload('!'.repeat(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 4))).toThrow('file_too_large');
    try { decodeUpload('A'.repeat(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 4)); } catch (error) { expect(error.status).toBe(413); }
    expect(storedName('عقد الإيجار (نهائي).pdf')).toMatch(/^[A-Za-z0-9._-]+\.pdf$/);
    expect(storedName('../../etc/passwd')).not.toContain('/');
    expect(storedName('')).toBe('file');
  });

  it('reads the refusal code from a database error', () => {
    expect(refusalCode({ message: 'recording_needs_consent' })).toBe('recording_needs_consent');
    expect(refusalCode({ message: 'syntax error near "x"' })).toBe('failed');
  });
});

describe('transcriber rules', () => {
  it('asks for language detection first, then Arabic for an empty or misheard clip', () => {
    expect(wizperRequest('https://a', null)).toMatchObject({ language: null, task: 'transcribe', chunk_level: 'segment' });
    expect(wizperText({ text: '' }, null)).toEqual({ retryArabic: true });
    expect(wizperText({ text: 'hola', languages: ['es'] }, null)).toEqual({ retryArabic: true });
    expect(wizperText({ text: ' مرحبا ', languages: ['ar'] }, null)).toEqual({ text: 'مرحبا' });
    expect(wizperText({ text: '' }, 'ar')).toEqual({ text: '' });
  });

  it('keeps which language a job asked for', () => {
    expect(parseJobKey(jobKey(null, 'abc-12345'))).toEqual({ language: null, requestId: 'abc-12345' });
    expect(parseJobKey(jobKey('ar', 'abc-12345'))).toEqual({ language: 'ar', requestId: 'abc-12345' });
    expect(parseJobKey('x:../../')).toBeNull();
  });
});
