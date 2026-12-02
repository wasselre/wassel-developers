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
const flowsMigration = read(['20261202120000_hq_dev_flows.sql']);

function fakeDeps() {
  const calls = [];
  return {
    calls,
    runFlows: async (op, args) => {
      calls.push(['flows', op, args]);
      if (op === 'station.save' && !args.title && !args.id) throw { message: 'invalid_title' };
      return { flows: op, args };
    },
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

describe('Wassel map tools', () => {
  it('run through the flows dispatcher with only the arguments they name', async () => {
    const deps = fakeDeps();
    const answer = await handleMcp({ jsonrpc: '2.0', id: 40, method: 'tools/call', params: { name: 'save_station', arguments: {
      flowId: 'f', title: 'Inspection', executor: 'user', covers: [{ stepId: 's', coverage: 'partial', part: 'Photos only' }], owner: 'dropped' } } }, deps);
    expect(answer.result.structuredContent.result).toEqual({ flows: 'station.save', args: { flowId: 'f', title: 'Inspection', executor: 'user',
      covers: [{ stepId: 's', coverage: 'partial', part: 'Photos only' }] } });
    expect(deps.calls).toEqual([['flows', 'station.save', expect.any(Object)]]);
    const refused = await handleMcp({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'save_station', arguments: { flowId: 'f' } } }, deps);
    expect(refused.result).toMatchObject({ isError: true, content: [{ text: 'Refused: invalid_title' }] });
  });

  it('offer the agreed tools, each an operation of the flows migration', () => {
    expect(TOOLS.filter((t) => t.flows).map((t) => t.name)).toEqual(['list_flows', 'get_flow', 'save_flow', 'set_flow_stage', 'delete_flow',
      'save_flow_record', 'delete_flow_record', 'save_station', 'delete_station', 'order_stations', 'save_field', 'delete_field',
      'save_flow_question', 'delete_flow_question', 'mark_in_app', 'open_station_ticket', 'link_station_ticket']);
    for (const tool of TOOLS.filter((t) => t.flows)) expect(flowsMigration, tool.op).toContain(`WHEN '${tool.op}'`);
    expect(TOOLS.find((t) => t.name === 'upload_file').inputSchema.properties.ownerKind.enum).toContain('station');
    expect(TOOLS.find((t) => t.name === 'set_process_stage').inputSchema.properties.stage.enum).toEqual(['mapping', 'mapped']);
    expect(TOOLS.find((t) => t.name === 'delete_flow').annotations).toBeUndefined();
  });

  it('tell Claude to draft flows from the map only and never guess an answer', async () => {
    const init = await handleMcp({ jsonrpc: '2.0', id: 42, method: 'initialize', params: {} }, fakeDeps());
    expect(init.result.instructions).toMatch(/drafted from the business map only \(never from the app\)/);
    expect(init.result.instructions).toMatch(/never a guess/);
    const list = await handleMcp({ jsonrpc: '2.0', id: 43, method: 'tools/list' }, fakeDeps());
    expect(list.result.tools.find((t) => t.name === 'delete_flow').annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false });
    expect(list.result.tools.find((t) => t.name === 'get_flow').annotations).toMatchObject({ readOnlyHint: true });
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
      expect(tool.goals ? goalsMigration : tool.flows ? flowsMigration : migration, tool.op).toContain(`'${tool.op}'`);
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
