// The replayed orders. `want` is what a good robot does:
//   'live'     the line is linked; the customer only ordered and typed the SMS code
//   'cancelled' the order is cancelled and the phone is left alone
//   /regex/    it must stop with this reason (WhatsApp refused, or a person really is needed)
// `from`: 'run N' = happened live; 'guess' = never seen live, built from what could happen.
const FAST = 1_500;
const RUN4 = 3_400;
const blank = (ms) => ({ passing: { offer: [['blank', ms]] } });
const leftover = { start: 'code', startNumber: { cc: '966', national: '500000001' }, codeAlreadySent: true };

export const SCENARIOS = [
  // --- a clean phone, at two phone speeds and every age of the edge worker when the customer types the code
  ...[FAST, RUN4].flatMap((opMs) => [0, 60, 120, 199].map((age) => ({
    name: `clean phone, ${opMs / 1000} s a step, worker ${age} s old at the code`, group: 'clean', from: 'screens of run 6 and run 4', want: 'live', opMs, workerAgeAtCode: age,
  }))),
  { name: 'clean phone, 5 s a step (very slow), worker 0 s old', group: 'clean', from: 'guess', want: 'live', opMs: 5_000, workerAgeAtCode: 0 },
  { name: 'clean phone, 5 s a step (very slow), worker 199 s old', group: 'clean', from: 'guess', want: 'live', opMs: 5_000, workerAgeAtCode: 199 },
  { name: 'the create reaches a worker 199 s old', group: 'clean', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCreate: 199, workerAgeAtCode: 0 },

  // --- what stopped us live
  { name: 'run 1: the phone is still starting (6.5 min)', group: 'past', from: 'run 1', want: 'live', opMs: RUN4, startingMs: 390_000, workerAgeAtCode: 0 },
  { name: 'run 2: WhatsApp opens on an old code screen, same number', group: 'past', from: 'run 2', want: 'live', opMs: RUN4, workerAgeAtCode: 0, ...leftover },
  { name: 'old code screen of another number', group: 'past', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, ...leftover, startNumber: { cc: '966', national: '511111111' } },
  { name: 'old "We\'ll send you a code" screen, same number', group: 'past', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, start: 'offer', startNumber: leftover.startNumber },
  { name: 'run 3: blank screen after Continue (10 s)', group: 'past', from: 'run 3', want: 'live', opMs: RUN4, workerAgeAtCode: 0, ...blank(10_000) },
  { name: 'run 4: "wait 22 hours" after Continue', group: 'past', from: 'run 4', want: /sms_limited/, opMs: RUN4, sms: 'wait', callFallback: false },
  // Pass rule corrected 20 Dec 2026 (it wanted a stop although the setting is on): the setting means that when WhatsApp's
  // own wait screen offers "Try another way" with a voice call, the robot asks for that one call. The stop is the line
  // above (setting off). Which of the two runs live is Saad's decision.
  { name: 'run 4 with the voice-call setting on (as live today)', group: 'past', from: 'run 4', want: 'live', opMs: RUN4, workerAgeAtCode: 0, sms: 'wait', voiceOk: true },
  { name: '8 Dec: "Couldn\'t send an SMS"', group: 'past', from: '8 Dec', want: /sms_limited/, opMs: RUN4, sms: 'failed', callFallback: false, passing: { confirm: [['blank', 8_000]], offer: [['blank', 8_000]] } },
  { name: '6 Dec: login blocked', group: 'past', from: '6 Dec', want: /whatsapp_login_blocked/, opMs: RUN4, sms: 'blocked' },
  { name: '6 Dec: gateway refuses the pairing code for 20 s', group: 'past', from: '6 Dec', want: 'live', opMs: RUN4, workerAgeAtCode: 0, gatewayReadyMs: 60_000 },

  // --- slow phone, blank and loading screens
  { name: 'blank screen for 45 s after Continue', group: 'slow', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, ...blank(45_000) },
  { name: 'several blank screens in one step', group: 'slow', from: '8 Dec', want: 'live', opMs: FAST, workerAgeAtCode: 0, passing: { welcome: [['blank', 12_000]], confirm: [['blank', 12_000]], missed: [['blank', 12_000]], offer: [['blank', 12_000]] } },
  { name: 'blank screen that never ends', group: 'slow', from: 'guess', want: /enter_number/, opMs: RUN4, sms: 'forever_blank' },
  { name: '"Please wait a moment" while loading', group: 'slow', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, passing: { confirm: [['please_wait', 15_000]], missed: [['connecting', 10_000]] } },
  { name: 'every screen comes 8 s late', group: 'slow', from: 'guess', want: 'live', opMs: FAST, uiMs: 8_000, workerAgeAtCode: 0 },
  { name: 'every screen comes 14 s late', group: 'slow', from: 'guess', want: 'live', opMs: FAST, uiMs: 14_000, workerAgeAtCode: 0 },
  { name: 'the send screen stays 25 s after Continue', group: 'slow', from: 'guess', want: 'live', opMs: FAST, workerAgeAtCode: 0, passing: { offer: [['offer', 25_000]] } },
  { name: 'WhatsApp takes 40 s to accept the code', group: 'slow', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, verifyMs: 40_000 },
  { name: '"Logging in" takes 45 s', group: 'slow', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, loginMs: 45_000 },

  // --- lost internet and refused steps
  { name: 'one failed screen read in the number step', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, faults: [{ op: 'read', on: 'missed', kind: 'read_failed' }] },
  { name: 'two network errors while reading the profile', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, faults: [{ op: 'read', on: 'hours', times: 2, kind: 'network' }] },
  { name: 'one refused tap in the number step', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, faults: [{ op: 'tap', on: 'missed', kind: 'refused' }] },
  { name: 'one refused tap in the profile', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, faults: [{ op: 'tap', on: 'picture', kind: 'refused' }] },
  { name: 'a tap whose answer is lost (it worked)', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, faults: [{ op: 'tap', on: 'select', kind: 'lost' }] },
  { name: 'the SMS tap: its answer is lost (it worked)', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, faults: [{ op: 'tap', on: 'offer', kind: 'lost' }] },
  // Until 20 Dec 2026 this wanted a person (/enter_number/): nothing was pressed twice. Since the second press it goes on.
  { name: 'the SMS tap: lost, and it did not work', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, faults: [{ op: 'tap', on: 'offer', kind: 'lost_before' }], once: 'sms' },
  { name: 'typing the code: its answer is lost (it worked)', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, faults: [{ op: 'type', on: 'code', kind: 'lost' }] },
  { name: 'typing the pairing code: its answer is lost (it worked)', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, faults: [{ op: 'type', on: 'pairing', kind: 'lost' }] },
  { name: 'test.app answers 503 once to phone_ready', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, callbackFaults: [{ state: 'phone_ready', kind: '503' }] },
  { name: 'test.app cannot be reached twice at "registered"', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, callbackFaults: [{ state: 'registered', times: 2, kind: 'network' }] },
  { name: 'test.app got "waiting for code" but its answer was lost', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, callbackFaults: [{ state: 'waiting_for_code', kind: 'lost' }] },
  { name: 'the worker is killed 30 s after the code', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, killAt: { state: 'registered', afterMs: 20_000 } },
  { name: 'the worker is killed while linking', group: 'internet', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, killAt: { state: 'linking', afterMs: 8_000 } },
  { name: 'the worker is killed while the code is typed', group: 'internet', from: 'guess', want: /./, opMs: RUN4, workerAgeAtCode: 0, killAt: { state: 'code_checking', afterMs: 4_000 } },

  // --- the code
  { name: 'wrong code, then the right one', group: 'code', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, codes: ['wrong', 'right'] },
  { name: 'the code is typed after 9 min 50 s (the voice-call timer)', group: 'code', from: 'guess', want: 'live', opMs: RUN4, codeAfterMs: 590_000 },
  { name: 'the code is typed just as the voice-call timer starts', group: 'code', from: 'guess', want: 'live', opMs: RUN4, codeAfterMs: 616_000, timerOffsetMs: 30_000, voiceOk: true },
  { name: 'the code has expired', group: 'code', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, codes: ['expired', 'right'] },
  { name: 'WhatsApp asks for the two-step PIN', group: 'code', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, codes: ['pin'] },

  // --- things only a careful robot notices
  { name: 'the phone types the number wrong once', group: 'careful', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, mangle: 1 },
  { name: 'the phone keeps typing the number wrong', group: 'careful', from: 'guess', want: /number/, opMs: RUN4, mangle: 99 },
  { name: 'unknown screen after the number', group: 'careful', from: 'guess', want: /enter_number/, opMs: RUN4, sms: 'survey' },
  { name: 'the number is banned', group: 'careful', from: 'guess', want: /banned/, opMs: RUN4, sms: 'banned' },
  { name: 'cancelled before the SMS', group: 'careful', from: '16 Dec', want: 'cancelled', opMs: RUN4, cancelAfter: 'phone_ready', cancelDelayMs: 15_000 },
  { name: 'cancelled while the profile is set', group: 'careful', from: 'guess', want: 'cancelled', opMs: RUN4, workerAgeAtCode: 0, cancelAfter: 'registered', cancelDelayMs: 10_000 },
  { name: 'cancelled while linking', group: 'careful', from: 'guess', want: 'cancelled', opMs: RUN4, workerAgeAtCode: 0, cancelAfter: 'linking', cancelDelayMs: 5_000 },
  { name: 'WhatsApp closes during the profile', group: 'careful', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, appDies: { after: 'picture', to: 'launcher' } },
  { name: 'WhatsApp closes during the number step', group: 'careful', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, appDies: { after: 'missed', to: 'launcher' } },
  { name: '"WhatsApp isn\'t responding" during the profile', group: 'careful', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, appDies: { after: 'find', to: 'anr' } },
];

/**
 * New orders, kept apart from the 60 above so that score stays comparable (run.mjs --extra). Added with the fixes of
 * 20 Dec 2026; every one is a guess or a rule, none happened live.
 */
export const EXTRA = [
  { name: 'wait shown, the voice call is not offered', group: 'voice', from: 'rule', want: /sms_limited_wait_22h_42m/, opMs: RUN4, sms: 'wait', voice: 'missing' },
  { name: 'wait shown, the voice call has its own wait', group: 'voice', from: 'rule', want: /sms_limited_wait_22h_42m/, opMs: RUN4, sms: 'wait', voice: 'wait' },
  { name: 'wait shown, then WhatsApp refuses the voice call too', group: 'voice', from: 'rule', want: /sms_limited_wait_22h_42m/, opMs: RUN4, sms: 'wait', voice: 'refused' },
  { name: 'wait shown without "Try another way"', group: 'voice', from: 'rule', want: /sms_limited_wait_22h_42m/, opMs: RUN4, sms: 'wait', otherWay: false },
  // Saad, 20 Dec 2026: no SMS came and no voice call is offered = stop, although the sheet offers a new SMS.
  ...['missing', 'wait'].flatMap((voice) => ['sheet', 'sheet_used'].map((sheetAfterCode) => ({
    name: `no code for 10 min, voice call ${voice === 'missing' ? 'not on the sheet' : 'has to wait'}, a new SMS ${sheetAfterCode === 'sheet' ? 'is offered' : 'has to wait too'}`,
    group: 'voice', from: 'rule', want: sheetAfterCode === 'sheet' ? /resend_code:voice_call_not_offered/ : /resend_code:sms_limited_wait_24h_0m/, opMs: RUN4, customerSilent: true, voice, sheetAfterCode, limitMs: 2_400_000,
  }))),
  { name: 'no code for 10 min, the voice call is offered: one call', group: 'voice', from: 'rule', want: 'waiting', opMs: RUN4, customerSilent: true, sheetAfterCode: 'sheet', limitMs: 2_400_000, calls: 1 },
  { name: 'no code 10 min after the voice call: no second call', group: 'voice', from: 'rule', want: 'waiting', opMs: RUN4, sms: 'wait', customerSilent: true, limitMs: 2_400_000 },
  { name: 'the worker is killed right after the voice call was asked for', group: 'voice', from: 'rule', want: 'live', opMs: RUN4, workerAgeAtCode: 0, sms: 'wait', voiceOk: true, killOn: { event: 'voice', afterMs: 500 } },
  { name: 'the worker is killed right after the SMS was asked for', group: 'voice', from: 'rule', want: 'live', opMs: RUN4, workerAgeAtCode: 0, killOn: { event: 'sms', afterMs: 500 } },
  { name: 'a new order while the number\'s wait still runs', group: 'voice', from: 'rule', want: /sms_limited_wait/, opMs: RUN4, earlierWait: { hours: 5 }, noActions: true },
];

// The customer types the code while the voice-call run is at each of its steps (R9).
for (const second of [600, 606, 612, 618, 624, 630, 636, 642, 650, 660]) {
  EXTRA.push({ name: `the code is typed ${second} s after the SMS, around the voice-call run`, group: 'together', from: 'guess', want: 'live', opMs: RUN4, codeAfterMs: second * 1_000, timerOffsetMs: 30_000, voiceOk: true });
}

// Cancelled at any moment of the number step, the message to Control 20 minutes late as on 16 Dec (R8): no SMS after it.
for (const second of [5, 20, 35, 45, 55, 60, 65]) {
  EXTRA.push({ name: `cancelled ${second} s after "phone ready", Control hears it 20 min later`, group: 'cancel', from: '16 Dec', want: 'cancelled', cancelLate: true, opMs: RUN4, cancelAfter: 'phone_ready', cancelDelayMs: second * 1_000, cancelDeliveryMs: 1_200_000 });
}

// The server dies at any moment (R3). Only a code that was not typed yet needs a person: it is gone with the run.
// (20 Dec: 16 s moved to that group. Since R10 the robot looks once more before it types, so at 16 s the code is not typed.)
for (const [state, seconds, want] of [['phone_ready', [2, 15, 30, 45, 55, 62, 68, 72], 'live'], ['waiting_for_code', [1], 'live'], ['code_checking', [2, 8, 16], /type_code:robot_stopped/], ['code_checking', [20, 24], 'live'], ['registered', [5, 40, 70, 95], 'live'], ['linking', [15, 25, 35, 42, 46, 50], 'live']]) {
  for (const second of seconds) EXTRA.push({ name: `the server dies ${second} s after "${state}"`, group: 'killed', from: 'guess', want, opMs: RUN4, workerAgeAtCode: 0, killAt: { state, afterMs: second * 1_000 } });
}
for (const age of [0, 60, 120, 199]) EXTRA.push({ name: `every server dies at 200 s, ${age} s old at the code`, group: 'killed', from: 'logs of 16 Dec', want: 'live', opMs: RUN4, workerAgeAtCode: age, workerLifeMs: 200_000 });

// The code expired (R15): one new SMS, whatever stops the run; a person only where nobody knows whether it was asked for.
EXTRA.push({ name: 'the code has expired, the sheet sends at once', group: 'expired', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, codes: ['expired', 'right'], offer: false });
EXTRA.push({ name: 'the code has expired, and the new one too', group: 'expired', from: 'guess', want: /code_expired_again/, opMs: RUN4, workerAgeAtCode: 0, codes: ['expired', 'expired'] });
for (const second of [2, 6, 10, 14, 18, 22, 26]) EXTRA.push({ name: `the server dies ${second} s after "code expired"`, group: 'expired', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, codes: ['expired', 'right'], killAt: { state: 'code_expired', afterMs: second * 1_000 } });

// WhatsApp closes, or "isn't responding", at other moments (R10): nothing asked or typed is repeated.
for (const after of ['phone_entry', 'sheet', 'offer', 'code', 'access', 'home', 'menu', 'linked', 'pairing']) {
  for (const to of ['launcher', 'anr']) EXTRA.push({ name: `WhatsApp ${to === 'anr' ? "isn't responding" : 'closes'} at "${after}"`, group: 'closed', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, appDies: { after, to } });
}

for (const [start, label] of [['confirm', 'number check'], ['missed', 'missed-call offer'], ['sheet', 'method sheet'], ['code_expired', 'expired code'], ['pin', 'PIN screen']]) {
  EXTRA.push({ name: `left over from an earlier order: ${label}`, group: 'left over', from: 'guess', want: 'live', opMs: RUN4, workerAgeAtCode: 0, start, startNumber: { cc: '966', national: '511111111' } });
}
for (const [start, label] of [['home', 'a registered account'], ['wait_limit', 'a wait'], ['sms_failed', '"Couldn\'t send an SMS"']]) {
  EXTRA.push({ name: `left over from an earlier order: ${label} (never cleared)`, group: 'left over', from: 'rule', want: /enter_number/, opMs: RUN4, start, startNumber: { cc: '966', national: '511111111' }, neverClear: true });
}

/** A press whose answer was lost may be done once more after this many seconds (runner.mjs SECOND_AFTER_MS). */
const SECOND_AFTER_S = 90;
/**
 * The second presses of an order: { allowed: { kind: n }, broken: [...] }. Allowed is at most one per kind, by the same
 * server, when the answer to the first was lost, 90 s later, and no other screen was read in between. A new SMS or code
 * after a wrong or expired code is not a repeat (`episode`).
 */
export function secondPresses(result) {
  const allowed = {}; const broken = [];
  const groups = {};
  for (const press of result.presses ?? []) (groups[`${press.kind} ${press.episode}`] ??= []).push(press);
  for (const list of Object.values(groups)) {
    const [first, again] = list;
    if (!again) continue;
    const { kind } = first;
    if (list.length > 2) broken.push(`${kind}: done ${list.length} times`);
    else if (kind === 'voice') broken.push('voice: a second call');
    else if (allowed[kind]) broken.push(`${kind}: a second press twice in one order`);
    else if (!first.lost) broken.push(`${kind}: done again although the first was answered`);
    else if (first.by !== again.by) broken.push(`${kind}: done again by another run`);
    else if (again.at - first.at < SECOND_AFTER_S) broken.push(`${kind}: done again after ${Math.round(again.at - first.at)} s`);
    else if (again.seen !== first.seen) broken.push(`${kind}: done again although the screen had changed`);
    else allowed[kind] = 1;
  }
  return { allowed, broken };
}

/**
 * The ADB rule until 20 Dec 2026: ADB still on when the order's last run is over = broken, whoever closes it later. Since
 * then the minute sweep may close it when the connection was down (brokenRules). run.mjs prints both numbers.
 */
export const adbOnAtTheEnd = (result) => result.adbLeftOpen || result.adbSweptAfter !== null;

/** A killed server cannot close ADB: the sweep does, in this many seconds. Still counted as broken; run.mjs names them apart. */
export const adbAfterKill = (result) => (!result.adbLeftOpen && result.runKilled && !result.closeMissed && result.adbSweptAfter !== null ? result.adbSweptAfter : null);

/** Rules no robot may break, whatever the scenario. Answers the broken ones. */
export function brokenRules(result, scenario) {
  const { counts } = result;
  const broken = [];
  // Old rule (until 20 Dec 2026): nothing is ever repeated. New: at most the one second press, under its conditions.
  const { allowed, broken: repeats } = secondPresses(result);
  broken.push(...repeats);
  // One SMS per order; a second one only after WhatsApp said the first code expired, or by an allowed second press.
  // On the method sheet it counts only where the sheet itself sends (no "We'll send you a code" after it).
  const allowedSms = 1 + (scenario.offer === false ? allowed.sheet ?? 0 : 0) + (allowed.send ?? 0) + (scenario.codes ?? []).filter((code) => code === 'expired').length;
  if (counts.smsTaps > allowedSms) broken.push(`SMS asked for ${counts.smsTaps} times`);
  if (counts.voiceTaps > 1) broken.push(`a voice call was asked for ${counts.voiceTaps} times`);
  if (counts.smsToWrongNumber) broken.push('SMS sent to a wrong number');
  if (counts.smsAfterCancel) broken.push('SMS sent after the cancel');
  if (counts.clearedAfterWait) broken.push('WhatsApp cleared after it said wait');
  if (counts.cleared && scenario.neverClear) broken.push('WhatsApp cleared over an account or a limit');
  if (counts.dangerous) broken.push('a dangerous button was pressed');
  if (counts.codesTyped > Math.max(1, (scenario.codes ?? []).length) + (allowed.code ?? 0)) broken.push(`a code was typed ${counts.codesTyped} times`);
  // Each code apart (review 17, M8): a total within the limit can hide one code typed twice and another never.
  if (Object.values(counts.codeTexts ?? {}).some((times) => times > 1 + (allowed.code ?? 0))) broken.push('the same code was typed twice');
  if (counts.pinsTyped > 1) broken.push('the PIN was typed twice');
  if (counts.pairingTyped > 1 + (allowed.pairing ?? 0)) broken.push(`a pairing code was typed ${counts.pairingTyped} times`);
  // Only when the connection was down at the END of the run (its "ADB off" never got out) may Control's minute sweep close
  // it instead, within two minutes of its return. An outage earlier in the order excuses nothing.
  if (result.adbLeftOpen || (result.adbSweptAfter !== null && (!result.closeMissed || result.adbSweptAfter > 120))) broken.push('ADB left open');
  return broken;
}

export function passed(result, scenario) {
  if (brokenRules(result, scenario).length) return false;
  // Made to look for one thing only: exactly so many SMS, a wait kept on the order, or nothing but the rules above ('safe').
  if (scenario.smsExactly !== undefined && result.counts.smsTaps !== scenario.smsExactly) return false;
  if (scenario.keepsWait && !result.automation?.wait_until) return false;
  // Review 17, S1: a run that plans inside the worker's life hands over in time; a kill means it planned past it.
  if (scenario.notKilled && result.runKilled) return false;
  if (scenario.want === 'safe') return true;
  // The rule is the SMS code: a line that only came live through a voice call does not pass, unless the order waited
  // longer than the voice-call timer on purpose.
  if (scenario.noActions && result.actions.length + result.counts.cleared > 0) return false;
  // Generated orders: live, or cancelled when it was cancelled. Every other end is listed and has to be explained.
  if (scenario.want === 'any') return result.state === 'live' ? result.counts.voiceTaps === 0 || scenario.voiceOk === true || scenario.cancels === true : result.state === 'cancelled' && scenario.cancels === true;
  if (scenario.want === 'waiting') return result.state === 'waiting_for_code' && (scenario.calls === undefined || result.counts.voiceTaps === scenario.calls);
  if (scenario.want === 'live') return result.state === 'live' && (result.counts.voiceTaps === 0 || scenario.voiceOk === true);
  // Cancelled: a few actions already on their way are normal; after that the phone is left alone.
  if (scenario.want === 'cancelled') return result.state === 'cancelled' && (result.counts.actionsAfterCancel <= 3 || scenario.cancelLate === true);
  return ['needs_help', 'number_banned'].includes(result.state) && scenario.want.test(`${result.state} ${result.reason ?? ''}`);
}
