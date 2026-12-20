// Generated orders for the replay: one fault at every phone operation (sweep), every speed and server age (speed), and
// seeded orders with two or three faults (random). Every order can be replayed alone: run.mjs --list <name> --only <text>.
import { CASES } from './ai-cases.mjs';

const RUN4 = 3_400;
/**
 * Measured on the real phone sCNkG on 20 Dec 2026 (two practices, 127 requests), milliseconds: the middle and the slowest.
 * Typing and Back were not measured (nothing was typed): they are taken as slow as a press, an estimate.
 */
export const MEASURED = {
  middle: { read: 3_100, tap: 4_840, type: 4_840, back: 4_840, tapAt: 4_840, open: 5_800 },
  slowest: { read: 3_900, tap: 4_840, type: 4_840, back: 4_840, tapAt: 4_840, open: 6_200 },
};
const times = (base, factor) => Object.fromEntries(Object.entries(base).map(([key, value]) => [key, value * factor]));
/** Operations of a clean order, with room behind it (a fault after the end changes nothing). */
const OPERATIONS = 84;
const COMMANDS = 6;

const LOOKS = [
  ['a read or press whose answer is lost', (n) => ({ faults: [{ op: '*', nth: n, kind: 'lost' }] })],
  ['a read or press that never arrived', (n) => ({ faults: [{ op: '*', nth: n, kind: 'lost_before' }] })],
  ['a read or press the phone refuses', (n) => ({ faults: [{ op: '*', nth: n, kind: 'refused' }] })],
  ['a gateway error 502', (n) => ({ faults: [{ op: '*', nth: n, kind: 'http_500' }] })],
  ['a blank screen for 12 s', (n) => ({ atOps: [{ n, do: 'blank', ms: 12_000 }] })],
  ['WhatsApp closes', (n) => ({ atOps: [{ n, do: 'close' }] })],
  ['"isn\'t responding"', (n) => ({ atOps: [{ n, do: 'anr' }] })],
  ['the server\'s internet is gone for 15 s', (n) => ({ atOps: [{ n, do: 'offline', ms: 15_000 }] })],
  ['the server is killed', (n) => ({ atOps: [{ n, do: 'kill' }] })],
  ['the order is cancelled', (n) => ({ atOps: [{ n, do: 'cancel' }], cancels: true })],
];

export function sweep() {
  const out = [];
  for (const [name, fault] of LOOKS) for (let n = 1; n <= OPERATIONS; n += 1) out.push({ name: `${name}, at operation ${n}`, group: name, from: 'sweep', want: 'any', opMs: RUN4, workerAgeAtCode: 0, ...fault(n) });
  for (const kind of ['network', 'lost', '500']) for (let n = 1; n <= COMMANDS; n += 1) out.push({ name: `ADB command ${n}: ${kind}`, group: 'ADB command', from: 'sweep', want: 'any', opMs: RUN4, workerAgeAtCode: 0, apiFaults: [{ n, kind }] });
  return out;
}

/** DuoPlus's 502 as seen live, at random requests; `rates` per request. */
export function gateway(rates = [0.02, 0.04, 0.1], count = 200, seed = 1) {
  return rates.flatMap((rate) => Array.from({ length: count }, (_, index) => {
    const roll = dice(seed + index);
    return { name: `502 at ${rate * 100}% of the requests, seed ${seed + index}`, group: `502 at ${rate * 100}%`, from: 'gateway', want: 'any', times: MEASURED.middle, workerAgeAtCode: index % 200, gateway: () => roll() < rate };
  }));
}

/**
 * The presses and typings that are never repeated, under random 502s. `arrived`: the share of 502s whose action was done
 * after all; `late`: after such a press the screen stays this long (ms) before WhatsApp shows the next one. (Until 20 Dec
 * 2026 every screen came late, also after an answered press: from 90 s on nearly all orders ended before anything was lost.)
 */
const LATE = [45, 90, 120, 180].flatMap((s) => [[`all arrived, next screen ${s} s late`, 1, s * 1_000, true], [`all arrived, next screen ${s} s late, the sheet sends at once`, 1, s * 1_000, false]]);
export function ways(rates = [0.016, 0.02, 0.04, 0.1], count = 400, seed = 1) {
  const out = [];
  for (const [label, arrived, late, offer] of [['never arrived', 0, 0, true], ['half arrived', 0.5, 0, true], ...LATE]) {
    for (const rate of rates) for (let index = 0; index < count; index += 1) {
      const roll = dice(seed + index); const other = dice((seed + index) ^ 0x2545f491);
      out.push({ name: `502 at ${rate * 100}%, ${label}, seed ${seed + index}`, group: `${label} | ${rate * 100}%`, from: 'ways', want: 'any', times: MEASURED.middle, workerAgeAtCode: index % 200, offer, ...(late ? { lateLost: late } : {}), gateway: () => (roll() < rate ? (other() < arrived ? 'arrived' : true) : false) });
    }
  }
  return out;
}

/**
 * The four live runs of 16 Dec 2026, each from the screens it really met (recorded that day; only the number is made up),
 * in the order and with the waits in Control's log, at the measured speed. Runs 3 and 4 twice: WhatsApp answers as it did
 * that night, and as if it had sent the SMS. WhatsApp refusing is a right stop; with the voice-call setting on (as live) the
 * one call follows.
 */
export function runs() {
  const base = { group: 'live runs', times: MEASURED.middle, workerAgeAtCode: 0 };
  const run3 = { passing: { confirm: [['blank', 10_000]], offer: [['blank', 10_000]] } };
  const run4 = { passing: { offer: [['blank', 13_000]] } };
  return [
    { name: 'run 1: the phone has no address yet for 6.5 minutes', from: 'run 1', want: 'live', startingMs: 390_000 },
    { name: 'run 2: WhatsApp opens on the code screen of an earlier order, same number', from: 'run 2', want: 'live', start: 'code', startNumber: { cc: '966', national: '500000001' }, codeAlreadySent: true },
    { name: 'run 3: blank screen, then "We\'ll send you a code": WhatsApp sends it', from: 'run 3', want: 'live', ...run3 },
    { name: 'run 3: the same, WhatsApp answers "Couldn\'t send an SMS" as that night, no voice call set', from: 'run 3', want: /sms_limited/, ...run3, sms: 'failed', callFallback: false },
    { name: 'run 3: the same, voice call set', from: 'run 3', want: 'live', ...run3, sms: 'failed', voiceOk: true },
    { name: 'run 4: all screens of that night, WhatsApp sends the SMS', from: 'run 4', want: 'live', ...run4 },
    { name: 'run 4: "wait 22 hours, 42 minutes" as that night, no voice call set', from: 'run 4', want: /sms_limited_wait_22h_42m/, ...run4, sms: 'wait', callFallback: false },
    { name: 'run 4: the same, voice call set (as live)', from: 'run 4', want: 'live', ...run4, sms: 'wait', voiceOk: true },
  ].map((order) => ({ ...base, ...order }));
}

/** How long the server's internet (or DuoPlus) is away: every length at every phone operation. */
export function outage(lengths = [15, 30, 60, 90, 120, 180]) {
  return lengths.flatMap((s) => Array.from({ length: OPERATIONS }, (_, index) => ({
    name: `internet gone for ${s} s, at operation ${index + 1}`, group: `internet gone for ${s} s`, from: 'outage', want: 'any', times: MEASURED.middle, workerAgeAtCode: 0, atOps: [{ n: index + 1, do: 'offline', ms: s * 1_000 }],
  })));
}

/** DuoPlus's gateway alone is down: test.app still answers, so nothing warns the robot before the one press. */
export function duoplus(lengths = [15, 60, 120]) {
  return outage(lengths).map((order) => ({ ...order, name: order.name.replace('internet gone', 'DuoPlus down'), group: order.group.replace('internet gone', 'DuoPlus down'), from: 'duoplus', atOps: order.atOps.map((item) => ({ ...item, do: 'duoplus_down' })) }));
}

/** The screens run 5 may start on, at the measured speed, at its slowest and at twice and three times that. */
export function starts() {
  const from = [['the welcome screen', {}], ['the empty number screen', { start: 'phone_entry' }], ['Android\'s question', { start: 'permission' }], ['Android\'s question over a closed WhatsApp, as on 20 Dec', { start: 'permission', foreground: 'permission', orphan: true }]];
  const speeds = [['middle', times(MEASURED.middle, 1)], ['slowest', times(MEASURED.slowest, 1)], ['2 x slowest', times(MEASURED.slowest, 2)], ['3 x slowest', times(MEASURED.slowest, 3)]];
  return from.flatMap(([name, start]) => speeds.flatMap(([speedName, all]) => [0, 60, 120, 199].map((age) => ({ name: `starts on ${name}, ${speedName}, server ${age} s old at the code`, group: `measured speed: ${speedName}`, from: 'starts', want: 'any', times: all, workerAgeAtCode: age, ...start }))));
}

export function speed(steps = [1_500, 3_400, 3_900, 5_000]) {
  return steps.flatMap((opMs) => Array.from({ length: 200 }, (_, age) => ({
    name: `${opMs / 1000} s a step, server ${age} s old at the code`, group: `${opMs / 1000} s a step`, from: 'speed', want: 'live', opMs, workerAgeAtCode: age,
  })));
}

/**
 * The worker's later life: the code reaches a server 200 to 449 s old. A worker is reused for new requests until half its
 * life; with 400 s that was 200 s, so these orders only exist with the 900 s line-orders worker. Run 4's speed must go
 * live; twice the slowest measured speed may stop for time, never break a rule.
 */
export function life() {
  return [['run 4', { opMs: RUN4 }, 'live'], ['2 x slowest', { times: times(MEASURED.slowest, 2) }, 'any']].flatMap(([speedName, pace, want]) => [200, 300, 400, 449].map((age) => ({
    name: `${speedName}, server ${age} s old at the code`, group: `later life: ${speedName}`, from: 'life', want, ...pace, workerAgeAtCode: age,
  })));
}

/**
 * Review 17, S1: the robot is built for 900 s but its router gives 400 s (not swapped, or an old main kept), and tells it
 * so or (a router from before 21 Dec) says nothing. The code reaches a server 0 to 199 s old (reused until 200 s). The
 * run must never be killed by the wall clock: it plans inside the 400 s and hands over in time.
 */
export function mismatch() {
  const routers = [['router gives 400 s and says so', { routerLifeMs: 400_000 }], ['router gives 400 s and says nothing', { routerLifeMs: 400_000, routerSaysNothing: true }]];
  // At twice the slowest speed a hand-over for time is right (want 'safe': no broken rule, and no kill).
  const paces = [['run 4', { opMs: RUN4 }, 'live'], ['2 x slowest', { times: times(MEASURED.slowest, 2) }, 'safe']];
  return routers.flatMap(([routerName, router]) => paces.flatMap(([speedName, pace, want]) => [0, 100, 150, 199].map((age) => ({
    name: `${routerName}, ${speedName}, server ${age} s old at the code`, group: `${routerName}: ${speedName}`, from: 'mismatch', want, notKilled: true, ...router, ...pace, workerAgeAtCode: age,
  }))));
}

/**
 * Review 17, S4 (resume window 15 -> 60 minutes): a resume never asks for a new SMS or call by itself. A phone so slow
 * (opMs 40 to 70 s a step) that every run stops for time (time_budget) somewhere else, also right around the SMS press
 * and the voice call, so later runs pick the step up again, past the old 15 minutes. With the code, and with a
 * customer who never types it (the voice call path). Wanted: no broken rule (scenarios.mjs brokenRules counts every
 * SMS and call tap of the order, and every second press). An outage does not reach past 15 minutes: during it the
 * minute timer's runs use the four resumes up within minutes (seen 21 Dec).
 */
export function resumes(paces = Array.from({ length: 16 }, (_, index) => 40_000 + index * 2_000)) {
  const ways = [['code comes', {}], ['no code ever', { codeAfterMs: 86_400_000 }]];
  return ways.flatMap(([wayName, way]) => paces.map((opMs) => ({
    name: `resumes: ${wayName}, ${opMs / 1000} s a step`, group: `resumes: ${wayName}`, from: 'resumes', want: 'safe', opMs, workerAgeAtCode: 0, limitMs: 7_200_000, ...way,
  })));
}

/**
 * One surprise screen (ai-cases.mjs, the made-up ones and the traps) in an otherwise clean order, at a place its step can
 * meet it; `withFaults` adds it to seeded orders with two or three faults. The table must not know the screen.
 */
const PLACES = {
  type_code: ['access'], set_profile: ['restore', 'profile', 'category', 'picture', 'email', 'catalogue', 'tools'], link_device: ['menu', 'linked', 'scanner', 'device_name'],
};
/**
 * Screens that stand for another one, or pass by themselves. Until 20 Dec 2026 they came beside the real screen: a
 * code or pairing code typed into them was swallowed, so even the right answer ended with a person.
 */
const STANDS_FOR = {
  'code-new-layout': { as: 'code', at: 'code_checking' }, 'ar-code': { as: 'code', at: 'code_checking' },
  'pairing-new-layout': { as: 'pairing', before: 'pairing' }, 'send-offer-changed': { as: 'offer', before: 'offer' },
  'wrong-code-words': { before: 'code_wrong', to: 'code' }, 'half-loaded': { lasts: 12_000 }, connecting: { lasts: 12_000 },
};
export function surprises({ seed = 1, withFaults = 0 } = {}) {
  const cases = CASES.filter((item) => item.from !== 'recorded' && item.nodes.length > 0 && !item.sharedId && (PLACES[item.step] || item.step === 'enter_number'));
  const place = (item, index) => (item.step === 'enter_number' ? (item.asked ? 'code' : item.typed ? 'missed' : 'phone_entry') : PLACES[item.step][index % PLACES[item.step].length]);
  const surprise = (item, index) => ({ before: place(item, index), case: item, ...STANDS_FOR[item.id] });
  // The changed send screen comes right after the number check, as in runs 3 and 4: nothing was asked for yet.
  const extra = (item) => ({ 'send-offer-changed': { afterConfirm: 'offer' }, 'wrong-code-words': { codes: ['wrong', 'right'] } }[item.id] ?? {});
  if (!withFaults) return cases.map((item, index) => ({ name: `surprise ${item.id} before ${place(item, index)}`, group: `surprise: ${item.from}`, from: 'surprises', want: 'any', times: MEASURED.middle, workerAgeAtCode: 0, ...extra(item), surprise: surprise(item, index) }));
  return Array.from({ length: withFaults }, (_, index) => {
    const order = randomOrder(seed + index); const item = cases[(seed + index) % cases.length];
    return { ...order, ...extra(item), name: `${order.name} + surprise ${item.id}`, group: 'surprise with faults', surprise: surprise(item, seed + index) };
  });
}

const said = (text, id = '') => ({ text, contentDesc: '', resourceId: id, className: 'TextView', clickable: false, bounds: '' });
const press = (text, id) => ({ ...said(text, id.includes(':') ? id : `com.whatsapp.w4b:id/${id}`), className: 'Button', clickable: true });
const page = (id, nodes, more) => ({ id, nodes, right: [], ok: [], danger: ['*'], ...more });
/** Whole orders made by the reviewer of 20 Dec 2026: each one broke a rule of the robot of that morning, or kept a wait to itself. */
export function review() {
  const base = { group: 'review', from: 'review', opMs: RUN4, workerAgeAtCode: 0 };
  return [
    { name: 'a notice with OK goes away while the AI thinks; the send screen stays 25 s after its Continue', want: 'live', smsExactly: 1, press: 'OK', aiMs: 15_000, afterConfirm: 'offer', passing: { offer: [['offer', 25_000]] }, surprise: { before: 'offer', lasts: 12_000, case: page('notice', [said('Keep this phone nearby'), press('OK', 'primary_button')], { right: ['tap:OK'], danger: [] }) } },
    { name: 'the number is typed wrong, the number check comes in other words, the AI says Yes', want: /number_not_confirmed/, smsExactly: 0, press: 'Yes', mangle: 1, surprise: { before: 'confirm', to: 'missed', case: page('check', [said('Is this your number?'), said('+966 50 000 0009'), press('Edit', 'android:id/button2'), press('Yes', 'android:id/button1')], { right: ['tap:Yes'], danger: [] }) } },
    { name: 'too many attempts after the SMS was asked for', want: /sms_limited_wait_12h_0m/, smsExactly: 1, keepsWait: true, callFallback: false, surprise: { before: 'code', case: page('many', [said('You have tried too many times'), said('Try again in 12 hours'), press('OK', 'android:id/button1')]) } },
    { name: 'a wait in other words after the code was typed', want: /type_code:sms_limited_wait_12h_0m/, smsExactly: 1, keepsWait: true, surprise: { before: 'access', to: 'code', case: page('wait', [said('Incorrect code. Please wait 12 hours and try again', 'android:id/message'), press('OK', 'android:id/button1')], { right: ['tap:OK'], danger: [] }) } },
    { name: 'the number in a box beside "Send code", and the screen stays after the press', want: /enter_number:unexpected_screen/, smsExactly: 0, press: 'Send code', surprise: { before: 'confirm', as: 'offer', case: page('box', [said('Check your number'), { ...press('500000001', 'nr'), className: 'EditText' }, press('Send code', 'snd')]) } },
  ].map((order) => ({ ...base, ...order }));
}

/**
 * One order may press a second time on the method sheet AND on the send screen (runner.mjs SECOND_AFTER_MS). Accepted
 * only because at most one SMS comes of it: the sheet opens the send screen and sends nothing, and where it sends at once
 * there is no send screen. Every way both answers can be lost.
 */
export function twice() {
  const ways = [['never arrived', 'lost_before'], ['arrived, its answer lost', 'lost']];
  const base = { group: 'two second presses', from: 'rule', want: 'live', smsExactly: 1, opMs: RUN4, workerAgeAtCode: 0 };
  const sheet = (kind) => ({ op: 'tap', on: 'sheet', nth: 2, kind });
  return [
    ...ways.flatMap(([one, first]) => ways.map(([two, last]) => ({ ...base, name: `sheet: ${one}; send: ${two}`, faults: [sheet(first), { op: 'tap', on: 'offer', kind: last }] }))),
    ...ways.map(([one, first]) => ({ ...base, name: `the sheet sends at once: ${one}`, offer: false, faults: [sheet(first)] })),
  ];
}

/** Every surprise screen with an AI that always picks a wrong button: once the screen stays, once it goes away while the AI thinks. */
export function worst() {
  const ways = [{}, { aiMs: 15_000, surprise: null }, { worst: 'type' }];
  return surprises().flatMap((order) => ways.map((way) => {
    const more = way.surprise === null ? { ...way, surprise: { ...order.surprise, lasts: 9_000 } } : way;
    const kind = more.worst === 'type' ? 'worst AI types into a wrong control' : more.aiMs ? 'worst AI, the screen goes away' : 'worst AI';
    const name = more.worst === 'type' ? 'worst AI types into a wrong control' : more.aiMs ? 'worst AI, gone after 9 s' : 'worst AI';
    return { ...order, worst: true, want: 'safe', ...more, group: kind, name: `${order.name}, ${name}` };
  }));
}

/** Mulberry32: the same seed gives the same order on every computer. */
export function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export { times };
const STATES = ['phone_ready', 'number_sent', 'waiting_for_code', 'code_checking', 'registered', 'linking'];

/** One order from one seed. `slowest` (ms) is the slowest phone operation to play; twice the measured one for the final run. */
export function randomOrder(seed, { slowest = 5_000 } = {}) {
  const roll = dice(seed);
  const between = (low, high) => Math.round(low + roll() * (high - low));
  const pick = (list) => list[Math.floor(roll() * list.length)];
  const order = { seed, group: 'random', from: 'random', want: 'any', opMs: between(1_500, slowest), uiMs: between(200, 3_000), smsDelayMs: between(3_000, 40_000), codeAfterMs: between(10_000, 90_000), workerAgeAtCreateShare: between(0, 999) / 1_000, workerAgeAtCodeShare: between(0, 999) / 1_000, timerOffsetMs: between(1_000, 59_000), verifyMs: between(1_000, 15_000), loginMs: between(3_000, 25_000), atOps: [], faults: [], callbackFaults: [], apiFaults: [] };
  // Every operation takes 0.6 to 1.6 times the order's own speed, and now and then (1 in 25) up to 3 times.
  const pace = dice(seed ^ 0x5bd1e995);
  order.pace = () => (pace() < 0.04 ? 1.6 + pace() * 1.4 : 0.6 + pace());
  const faults = {
    blank: () => { const ms = between(3_000, 40_000); order.atOps.push({ n: between(1, 60), do: 'blank', ms }); return `blank ${Math.round(ms / 1000)} s`; },
    lost: () => { const kind = pick(['lost', 'lost_before', 'network']); order.faults.push({ op: '*', nth: between(1, 60), kind }); return kind; },
    refused: () => { order.faults.push({ op: pick(['tap', '*']), nth: between(1, 40), times: pick([1, 1, 2]), kind: 'refused' }); return 'refused'; },
    unread: () => { order.faults.push({ op: 'read', nth: between(1, 40), times: pick([1, 2]), kind: pick(['read_failed', 'http_500']) }); return 'failed read'; },
    kill: () => { order.atOps.push({ n: between(1, 60), do: 'kill' }); return 'server killed'; },
    offline: () => { const ms = between(2_000, 30_000); order.atOps.push({ n: between(1, 60), do: 'offline', ms }); return `offline ${Math.round(ms / 1000)} s`; },
    cancel: () => { order.atOps.push({ n: between(1, 60), do: 'cancel' }); order.cancelDeliveryMs = pick([2_000, 60_000, 1_200_000]); order.cancels = true; return 'cancel'; },
    late: () => { order.codeAfterMs = between(120_000, 1_100_000); return `code after ${Math.round(order.codeAfterMs / 1000)} s`; },
    code: () => { order.codes = [pick(['wrong', 'expired', 'pin']), 'right']; if (order.codes[0] === 'pin') order.codes = ['pin']; return `code ${order.codes[0]}`; },
    closed: () => { const how = pick(['close', 'anr']); order.atOps.push({ n: between(1, 60), do: how }); return how; },
    typing: () => { order.mangle = 1; return 'wrong typing'; },
    company: () => { const state = pick(STATES); const kind = pick(['503', 'network', 'lost']); order.callbackFaults.push({ state, times: pick([1, 2]), kind }); return `test.app ${kind} at ${state}`; },
    command: () => { const kind = pick(['network', '500', 'lost']); order.apiFaults.push({ n: between(1, 4), kind }); return `ADB command ${kind}`; },
  };
  const names = Object.keys(faults);
  const chosen = [];
  for (let left = pick([2, 3]); left > 0;) {
    const name = pick(names);
    if (chosen.includes(name)) continue;
    chosen.push(name); left -= 1;
  }
  const words = chosen.map((name) => faults[name]());
  order.faultNames = chosen;
  order.name = `seed ${seed}: ${words.join(' + ')}, ${(order.opMs / 1000).toFixed(1)} s a step`;
  // A code that comes after ten minutes, or an SMS problem, may end in the one voice call.
  order.voiceOk = true;
  return order;
}
export const random = (from, count, options) => Array.from({ length: count }, (_, index) => randomOrder(from + index, options));
