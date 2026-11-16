// The DuoPlus device-control gateway client against synthetic answers shaped like the published page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentError, createDuoPlusAgent, DUOPLUS_AGENT_URL } from '../lib/duoplusAgent.mjs';
import { createDuoPlusDevice, uiNodes, xmlNodes } from '../lineService/device.mjs';

const ok = (result = {}) => Response.json({ command_id: 'x', task_id: 'y', state: 'SUCCEEDED', success: true, message: '', result_json: JSON.stringify({ success: true, ...result }) });
let ids = 0;
const newId = () => `id-${++ids}`;
const agentWith = (fetchImpl) => createDuoPlusAgent({ apiKey: 'synthetic-key', region: 'synthetic-region', cloudIp: '10.0.0.9', fetchImpl, newId });

test('a submit uses the documented endpoint, headers and matching task ids', async () => {
  const calls = [];
  const agent = agentWith(async (url, init) => { calls.push({ url, init }); return ok({ result_text: '' }); });
  await agent.act('CLICK_ELEMENT', { text: 'Next', wait_after: 800 });
  assert.equal(calls[0].url, DUOPLUS_AGENT_URL);
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(
    { a: calls[0].init.headers.Authorization, r: calls[0].init.headers.Region, c: calls[0].init.headers.CloudIP },
    { a: 'Bearer synthetic-key', r: 'synthetic-region', c: '10.0.0.9' },
  );
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.operation, 'submit');
  assert.equal(body.payload.task_id, body.task_id);
  assert.notEqual(body.command_id, body.task_id);
  assert.deepEqual(body.payload.params, { text: 'Next', wait_after: 800 });
  assert.equal(body.payload.action_name, 'CLICK_ELEMENT');
});

test('success needs SUCCEEDED, success and the parsed result_json success; typed text never appears in an error', async () => {
  const agent = agentWith(async () => Response.json({ state: 'SUCCEEDED', success: true, result_json: JSON.stringify({ success: false, message: 'no element' }) }));
  await assert.rejects(agent.act('INPUT_CONTENT', { content: '123456', clear_first: true }), (error) => {
    assert.equal(error instanceof AgentError, true);
    assert.equal(error.message.includes('123456'), false);
    assert.match(error.message, /INPUT_CONTENT \(clear_first\)/);
    return true;
  });
  await assert.rejects(agent.act('SHELL_COMMAND', { command: 'id' }), /Unsupported/);
  await assert.rejects(agent.act('KEYBOARD_OPERATION', { key: 'power' }), /Unsupported/);
});

test('401 is a key or device problem; 503 means not ready yet', async () => {
  await assert.rejects(agentWith(async () => new Response('', { status: 401 })).act('PAGE_BACK', {}), (error) => error.reason === 'unauthorized');
  assert.equal(await agentWith(async () => new Response('', { status: 503 })).ready(), false);
  assert.equal(await agentWith(async () => Response.json({ executor: 'ready' })).ready(), true);
});

test('a timeout queries the original command and never resubmits a state-changing action', async () => {
  const bodies = [];
  let first = true;
  const agent = agentWith(async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    if (first) { first = false; throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); }
    return Response.json({ state: null });
  });
  await assert.rejects(agent.act('INPUT_CONTENT', { content: '123456' }), (error) => error.reason === 'unknown_outcome');
  assert.deepEqual(bodies.map((body) => body.operation), ['submit', 'query']);
  assert.equal(bodies[1].command_id, bodies[0].command_id);

  let answered = false;
  const recovered = agentWith(async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.operation === 'submit' && !answered) { answered = true; throw new Error('network down'); }
    return ok({ result_text: 'done' });
  });
  assert.equal((await recovered.act('PAGE_BACK', {})).ok, true);
});

test('the screen is read from get_ui_state and parsed from the likely tree shapes', async () => {
  const tree = { elements: [{ text: 'Linked devices', resource_id: '', children: [{ text: 'Link a device', clickable: true }] }] };
  const device = createDuoPlusDevice({ agent: agentWith(async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.action, 'get_ui_state');
    assert.equal(body.payload.action, 'get_ui_state');
    return ok({ ...tree, current_app: 'com.whatsapp.w4b' });
  }) });
  const screen = await device.readScreen();
  assert.deepEqual(screen.nodes.map((node) => node.text), ['Linked devices', 'Link a device']);
  assert.equal(screen.app, 'com.whatsapp.w4b');
  const xml = '<hierarchy><node text="OK" resource-id="android:id/button1" class="android.widget.Button" content-desc="" clickable="true" bounds="[0,0][10,10]" /></hierarchy>';
  assert.deepEqual(uiNodes({ result_text: xml }).map((node) => node.resourceId), ['android:id/button1']);
  assert.equal(xmlNodes(xml)[0].clickable, true);
  assert.deepEqual(uiNodes(null), []);
});

test('device actions map to documented actions with documented params', async () => {
  const sent = [];
  const device = createDuoPlusDevice({ agent: agentWith(async (_url, init) => { sent.push(JSON.parse(init.body).payload); return ok(); }), sleep: async () => {} });
  await device.tap({ resourceId: 'com.whatsapp.w4b:id/registration_submit' });
  await device.type('966');
  await device.openApp('com.whatsapp.w4b');
  await device.key('enter');
  assert.deepEqual(sent.map((p) => [p.action_name, p.params]), [
    ['CLICK_ELEMENT', { resource_id: 'com.whatsapp.w4b:id/registration_submit', wait_after: 800 }],
    ['INPUT_CONTENT', { content: '966', clear_first: true }],
    ['OPEN_APP', { package_name: 'com.whatsapp.w4b', wait_after: 1500 }],
    ['KEYBOARD_OPERATION', { key: 'enter' }],
  ]);
});

test('missing configuration is refused before any request', () => {
  assert.throws(() => createDuoPlusAgent({ apiKey: '', region: 'r', cloudIp: 'i', fetchImpl: fetch }), /API key/);
  assert.throws(() => createDuoPlusAgent({ apiKey: 'k', region: 'r\n', cloudIp: 'i', fetchImpl: fetch }), /region/);
  assert.throws(() => createDuoPlusAgent({ apiKey: 'k', region: 'r', cloudIp: 'i' }), /fetch/);
});
