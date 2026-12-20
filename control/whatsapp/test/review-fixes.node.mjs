// 20 Dec 2026, what a fresh reviewer and 1,200 unseen orders found (section T of the builder's notes): one group per fix.
// Screens are recordings where one is named, otherwise made up; nothing is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runStep } from '../lineService/runner.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { uiNodes } from '../lineService/device.mjs';
import { candidates, createScreenHelper, selectorOf } from '../lineService/screenHelper.mjs';

const nodesOf = (name) => uiNodes(JSON.parse(readFileSync(new URL(`../lineService/fixtures/recorded/${name}.json`, import.meta.url), 'utf8')).answer);
const W = 'com.whatsapp.w4b:id/';
const NUMBER = '+966500000001';
const fast = { settleMs: 0, pollMs: 0, pollLimit: 4 };
const node = (text, id, className, clickable) => ({ text, contentDesc: '', resourceId: !id || id.includes(':') ? id : `${W}${id}`, className, clickable, bounds: '' });
const say = (text, id = '') => node(text, id, 'TextView', false);
const button = (text, id = 'odd_button') => node(text, id, 'Button', true);
const box = (text, id = 'odd_box') => node(text, id, 'EditText', true);
const tapsOf = (device) => device.actions.filter((entry) => /^(tap|type|back)/.test(entry));

/** A stand-in for the AI: its nth answer is the nth of `answers` (a label to tap, or a decision); `think` runs before each. */
const picks = (answers, think = () => {}) => {
  let turn = 0;
  return {
    forgotten: 0,
    async decide({ nodes }) {
      const answer = answers[Math.min(turn, answers.length - 1)]; turn += 1;
      think(turn);
      if (typeof answer !== 'string') return answer;
      const found = candidates(nodes).find((item) => (item.text || item.contentDesc) === answer);
      return found ? { action: 'tap', selector: selectorOf(found) } : { action: 'hand_over', reason: 'not_there' };
    },
    async judge() {}, async stepFailed() {}, forget() { this.forgotten += 1; },
  };
};

// ---- 1. The screen is read again between the helper's answer and the phone.

test('fix 1: the screen changed while the AI was thinking: its tap, typing or Back does not land on the new screen', async () => {
  const notice = { nodes: [say('Keep this phone nearby'), button('OK', 'primary_button'), box('', 'some_box')], on: {} };
  for (const answer of ['OK', { action: 'back' }, { action: 'type', selector: { resourceId: `${W}some_box` }, value: 'business_name' }]) {
    const next = { nodes: [say('Something else entirely'), button('Continue', 'primary_button')], on: {} };
    const device = createFakeDevice({ screens: { notice, next } }, { start: 'notice' });
    const helper = picks([answer, { action: 'hand_over', reason: 'stop' }], (turn) => { if (turn === 1) device.jump('next'); });
    const result = await runStep(device, 'set_profile', { businessName: 'Test' }, { ...fast, screenHelper: helper });
    assert.deepEqual(tapsOf(device), [], JSON.stringify(answer));
    assert.deepEqual([result.reason, helper.forgotten], ['unexpected_screen:stop', 1]);
  }
});

test('fix 1: the one request too: a send screen that went away while the AI was thinking is not pressed, and nothing is kept', async () => {
  const entry = { nodes: nodesOf('phone-entry.fresh'), on: { [`tap:${W}registration_submit`]: 'odd' } };
  const odd = { nodes: [say("We'll send you a code by SMS"), button('Continue')], on: {} };
  const next = { nodes: [say('Something else entirely'), button('Continue')], on: {} };
  const kept = [];
  const device = createFakeDevice({ screens: { entry, odd, next } }, { start: 'entry' });
  await runStep(device, 'enter_number', { phoneE164: NUMBER, beforeRequest: async (kind) => { kept.push(kind); return async () => {}; } },
    { ...fast, screenHelper: picks(['Continue', { action: 'hand_over', reason: 'stop' }], (turn) => { if (turn === 1) device.jump('next'); }) });
  assert.deepEqual([kept, device.actions.includes(`tap:${W}odd_button`)], [[], false]);
});

test('fix 1: a button that only looks the same is not enough, a running countdown is', async () => {
  const play = async (after) => {
    const odd = { nodes: [say('Something new, 59 s'), button('Not now')], on: {} };
    const device = createFakeDevice({ screens: { odd, later: { nodes: after, on: {} } } }, { start: 'odd' });
    await runStep(device, 'set_profile', { businessName: 'Test' }, { ...fast, screenHelper: picks(['Not now', { action: 'hand_over', reason: 'stop' }], (turn) => { if (turn === 1) device.jump('later'); }) });
    return tapsOf(device).length;
  };
  assert.equal(await play([say('Something new, 58 s'), button('Not now')]), 1);
  assert.equal(await play([say('Something else, 58 s'), button('Not now')]), 0);
  assert.equal(await play([say('Something new, 58 s'), button('Not now'), box('')]), 0);
});

test('fix 1: a tap that was never made is not learned as one that worked', async () => {
  const records = [];
  const store = { lookup: async () => [], record: async (row) => { records.push(row.outcome); } };
  const ai = { messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ action: 'tap', target: 0, value: 'none', reason: 'x' }) }] }) } };
  const real = createScreenHelper({ client: ai, store });
  const device = createFakeDevice({ screens: { odd: { nodes: [say('Something new'), button('Not now')] }, home: { nodes: nodesOf('home.run6') } } }, { start: 'odd' });
  const helper = { ...real, async decide(input) { const answer = await real.decide(input); device.jump('home'); return answer; } };
  const result = await runStep(device, 'set_profile', { businessName: 'Test' }, { ...fast, screenHelper: helper });
  assert.deepEqual([result.outcome, tapsOf(device), records], ['profile_set', [], []]);
});
