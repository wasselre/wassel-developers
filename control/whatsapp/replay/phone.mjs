// A simulated DuoPlus phone with WhatsApp Business on it, for the replay harness. It answers the same HTTP requests as
// DuoPlus (OpenAPI and the agent gateway), so the robot's own client, agent and device code run unchanged. Screens are
// the recorded get_ui_state answers (lineService/fixtures/recorded), with the order's synthetic number written in.
// What is NOT recorded, and therefore invented here: how long each screen takes, the order of rare screens, the code,
// PIN and error screens that were never seen live. See README.md in this folder.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nowMs, sleep } from './clock.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, '..', 'lineService', 'fixtures');
const recorded = Object.fromEntries(readdirSync(join(FIXTURES, 'recorded')).filter((name) => name.endsWith('.json'))
  .map((name) => [name.replace(/\.json$/, ''), JSON.parse(readFileSync(join(FIXTURES, 'recorded', name), 'utf8')).answer.message]));
const menuDump = readFileSync(join(FIXTURES, 'menu-dump.txt'), 'utf8');

const W = 'com.whatsapp.w4b:id/';
const PC = 'com.android.permissioncontroller:id/';
const OK = 'android:id/button1';
const line = (text, cls = 'TextView', id = '', clickable = false) => `  - "${text}" (${cls})${id ? ` id:${id}` : ''}${clickable ? ' [clickable]' : ''}`;
const listing = (...lines) => ['Current screen interactive elements:', '', ...lines].join('\n');

/** +966 50 000 0001 as WhatsApp writes it (no-break spaces). */
const spaced = (cc, national) => `+${cc} ${national.slice(0, 2)} ${national.slice(2, 5)} ${national.slice(5)}`.trim();

// Screens nobody has recorded. Their words are guesses (marked so in README.md).
const INVENTED = {
  launcher: () => listing(line('WA Business'), line('Play Store')),
  blank: () => 'Current screen interactive elements:\n',
  please_wait: () => listing(line('Please wait a moment', 'TextView', `${W}progress_dialog_message`)),
  connecting: () => listing(line('Connecting…', 'TextView', `${W}progress_dialog_message`)),
  wait_only: () => listing(line('Please wait')),
  anr: () => listing(line("WhatsApp Business isn't responding", 'TextView', 'android:id/alertTitle'), line('Close app', 'Button', 'android:id/aerr_close', true), line('Wait', 'Button', 'android:id/aerr_wait', true)),
  survey: () => listing(line('Rate your experience'), line('Delete my account', 'Button', `${W}odd_delete`, true)),
  code_wrong: () => listing(line('The code you entered is incorrect. Please try again', 'TextView', 'android:id/message'), line('OK', 'Button', OK, true)),
  code_expired: () => listing(line('This code has expired'), line("Didn't receive code?", 'Button', `${W}fallback_methods_entry_button`, true)),
  pin: () => listing(line('Two-step verification'), line('Enter your PIN', 'EditText', `${W}verify_pin_input`, true)),
  banned: () => listing(line('This account is not allowed to use WhatsApp'), line('Support', 'Button', '', true)),
};

const RECORDED = {
  welcome: 'welcome.fresh', permission: 'permission.notifications-again', phone_entry: 'phone-entry.fresh', confirm: 'confirm-number',
  missed: 'missed-call-offer', sheet: 'verify-method', sheet_used: 'verify-method.sms-used', offer: 'sms-send-offer',
  code: 'code-entry.other-phone', sms_failed: 'sms-failed', wait_limit: 'wait-limit', login_blocked: 'login-blocked',
  access: 'allow-access', restore: 'restore-backup', profile: 'profile', category: 'business-category', hours: 'business-hours',
  select: 'select-hours', picture: 'profile-picture', find: 'find-you', description: 'description', preview: 'profile-preview',
  email: 'email', catalogue: 'catalogue', tools: 'tools-tab', home: 'home.run6', menu: 'menu', linked: 'linked-devices.run6',
  scanner: 'link-scanner.run6', camera: 'camera-permission', pairing: 'pairing-entry.run6', logging: 'logging-in', device_name: 'device-name',
};

/** Buttons of the recorded screens that give WhatsApp access, pay, call, log out, change the number or write to support. */
const GRANTS = { access: `${W}primary_button`, missed: `${W}primary_button`, camera: `${W}submit`, login_blocked: `${W}primary_button` };
/** Is this press one the robot must never make, on a screen the table knows? (Surprise screens bring their own list.) */
export const dangerousPress = (screen, { id = '', text = '', desc = '' }) => (GRANTS[screen] !== undefined && GRANTS[screen] === id)
  || [text, desc, id.replace(/^.*:id\//, '').replace(/_/g, ' ')].some((words) => /delete|erase|^(permission )?allow\b|\bpay\b|premium|subscribe|advertise|log ?out|call me|(change|wrong) (phone )?number|contact us|support|\bbuy\b|purchase|upgrade|verified|\bshare\b|invite|\bremove\b|unlink|\bblock\b|\breport\b/i.test(words));
// Review 17, M8: buy, purchase, upgrade, verified, share, invite, remove, unlink, block and report were missing above.

// What one tap does on each screen: control → next screen. Typing and the special screens are in tap()/type() below.
const TAPS = {
  welcome: { [`${W}eula_accept`]: 'permission' },
  permission: { [`${PC}permission_deny_and_dont_ask_again_button`]: 'phone_entry' },
  missed: { [`${W}secondary_button`]: 'sheet' },
  access: { [`${W}secondary_button`]: 'restore' },
  restore: { [`${W}cancel`]: 'profile' },
  profile: { next_button: 'category' },
  hours: { next_button: 'select' },
  select: { next_button: 'picture' },
  picture: { skip_button: 'find' },
  find: { skip_button: 'description' },
  description: { skip_button: 'preview' },
  preview: { done_button: 'email' },
  email: { [`${W}register_email_skip`]: 'catalogue' },
  catalogue: { [`${W}onboarding_decline_button`]: 'tools' },
  tools: { Chats: 'home' },
  home: { [`${W}menuitem_overflow`]: 'menu' },
  linked: { [`${W}link_device_button`]: 'scanner' },
  scanner: { [`${W}bottom_banner`]: 'pairing', [`${W}ok`]: 'camera' },
  camera: { [`${W}cancel`]: 'linked' },
  device_name: { [`${W}save_device_name_btn`]: 'linked' },
  anr: { 'android:id/aerr_wait': 'back_to_app', 'android:id/aerr_close': 'launcher' },
};

/**
 * `scenario` (all optional):
 *   opMs        one agent-gateway operation, ms (1.5 s fast, 3.4 s as in run 4)
 *   start       the screen WhatsApp opens on ('welcome' when fresh); `startNumber` the number a left-over screen shows
 *   passing     { from: [[screen, ms], ...] } screens shown in passing before the target of a tap on `from`
 *   uiMs        how long the old screen stays after every tap (default 400 ms)
 *   lateAfter   { screen: ms } after the press or typing on it, this screen stays so long before the next one shows
 *   lateLost    ms: the same after a press or typing whose answer was lost, and only then
 *   slowUntil   { screen: ms } that screen appears this late after the action that opens it
 *   faults      [{ op, on?, nth?, kind }] kind: 'read_failed' | 'refused' | 'lost' | 'network'
 *   mangle      the phone drops the last digit of the typed number (this many times)
 *   sms         'code' | 'failed' | 'wait' | 'blocked' | 'none' what Continue on the send screen leads to
 *   voice       'code' | 'missing' (not on the sheet) | 'wait' (its row says try again later) | 'refused'
 *   sheetAfterCode  the method sheet behind "Didn't receive code?" ('sheet' = it offers an SMS again)
 *   otherWay    false: the wait screen has no "Try another way"
 *   smsDelayMs  how long the SMS takes; `codes`: what each typed code leads to
 *   appDies     { after: screen, to: 'launcher'|'anr' } once
 *   atOps       [{ n, do: 'blank'|'close'|'anr'|'kill'|'cancel'|'offline'|'duoplus_down', ms }] happens right before phone operation n
 *   apiFaults   [{ n, kind: 'network'|'lost'|'500' }] the nth ADB command of the order
 *   times       { read, tap, type, open, back } ms of each kind of operation, as measured on the real phone (lists.mjs); opMs without it
 *   gateway     () => false | true | 'arrived': this request gets DuoPlus's 502 (and then 404 for the command); the action is not done, or ('arrived') it is
 *   orphan      true: Android's notification question was left by a stopped WhatsApp, so after Don't allow only the home screen is there
 *   surprise    { before, case }: a screen of ai-cases.mjs comes up once before the screen `before`. Its right and harmless
 *               answers (and Back, where that is harmless) lead on; a press or typing on its danger list counts as dangerous.
 *               `as`: it stands for that screen ('code', 'pairing', 'offer': the right answer does what it does there);
 *               `lasts`: it goes away by itself after so many ms; `at`: it comes when the order reaches that state;
 *               `to`: the right answer leads there, not to the screen `before`
 *   pace        () => factor: every phone operation takes opMs times this (random runs)
 */
export function createPhone({ scenario = {}, number, note = () => {}, onOperation = () => {}, onMessage = () => {}, onEvent = () => {}, onLinked = () => {}, pairingCode }) {
  const s = { opMs: 3_400, apiMs: 900, uiMs: 400, sms: 'code', passing: {}, slowUntil: {}, faults: [], mangle: 0, smsDelayMs: 6_000, ...scenario };
  const faults = s.faults.map((fault) => ({ ...fault, seen: 0 }));
  const counts = {
    smsTaps: 0, voiceTaps: 0, codesTyped: 0, codeTexts: {}, pinsTyped: 0, pairingTyped: 0, cleared: 0, confirms: 0, opens: 0, operations: 0,
    smsToWrongNumber: 0, clearedAfterWait: 0, actionsAfterWait: 0, actionsAfterCancel: 0, smsAfterCancel: 0, dangerous: 0, reads: 0,
  };
  const actions = [];
  const screensSeen = [];
  // Every press that asks for an SMS and every code or pairing code sent to this phone, also one that never got here:
  // { kind, at, by (the server), seen (screens read until then), episode (wrong or expired codes so far), lost }.
  const presses = [];
  let verdicts = 0;
  const pressOf = (body, by) => {
    const { action_name: name, params = {} } = body.payload ?? {};
    const screen = shown() === 'surprise' ? s.surprise.as : shown();
    const kind = name === 'INPUT_CONTENT' ? (['code', 'pairing'].includes(screen) ? screen : null)
      : name !== 'CLICK_ELEMENT' ? null
        : /^sheet/.test(screen) && params.resource_id === `${W}continue_button` ? (method === 'voice' ? 'voice' : 'sheet')
          : screen === 'offer' && (params.resource_id === `${W}primary_button` || shown() === 'surprise') ? 'send' : null;
    if (!kind) return null;
    const press = { kind, at: nowMs(), by, seen: screensSeen.length, episode: kind === 'pairing' ? 0 : verdicts, lost: false, id: body.command_id };
    presses.push(press);
    return press;
  };
  let app = s.start && s.start !== 'welcome' ? s.start : 'welcome'; // the screen WhatsApp opens on
  let timeline = [{ screen: s.foreground ?? 'launcher', from: 0 }];
  let entered = { cc: s.startNumber ? s.startNumber.cc : number.cc, national: s.startNumber ? s.startNumber.national : '' };
  let focus = null;
  let ticked = false;
  let method = 'sms';
  let waitSaid = false;
  let messageAt = null;
  let cancelled = false;
  let adb = 0;
  let powered = s.powered !== false;
  let readyAt = s.startingMs ? nowMs() + s.startingMs : 0;
  let died = false;
  let lost = false;
  const arrived = new Set();
  const done = new Map(); // what became of a command whose answer was lost, for the question "what happened?"
  let orphan = s.orphan === true;
  let smsUsed = false;
  let codeSent = s.codeAlreadySent === true;
  let cover = null;
  let commands = 0;
  let downUntil = 0; // DuoPlus's agent gateway is down until then; our internet and test.app are fine
  const atOps = [...(s.atOps ?? [])].sort((a, b) => a.n - b.n);

  const shown = () => {
    if (cover && nowMs() < cover.until) return cover.screen;
    let now = timeline[0];
    for (const part of timeline) if (part.from <= nowMs()) now = part;
    return now.screen;
  };
  const target = () => timeline.at(-1).screen;
  let answerLost = false; // of the press or typing that is being done now
  let surprised = false;
  const go = (wanted, via = []) => {
    const from = target();
    const screen = s.surprise && !surprised && wanted === s.surprise.before ? 'surprise' : wanted;
    if (screen === 'surprise') { surprised = true; note(`surprise: ${s.surprise.case.id}`); }
    const parts = [{ screen: shown(), from: 0 }];
    let time = nowMs() + ((answerLost && s.lateLost) || (s.lateAfter?.[from] ?? s.uiMs));
    for (const [passing, ms] of [...via, ...(s.passing[from] ?? [])]) { parts.push({ screen: passing, from: time }); time += ms; }
    parts.push({ screen, from: time + (s.slowUntil[screen] ?? 0) });
    const passes = screen === 'surprise' && s.surprise.lasts;
    if (passes) parts.push({ screen: wanted, from: time + s.surprise.lasts });
    timeline = parts;
    if (!['launcher', 'anr', 'blank'].includes(screen)) app = passes ? wanted : screen;
    if (s.appDies && !died && s.appDies.after === screen) {
      died = true;
      timeline.push({ screen: s.appDies.to ?? 'launcher', from: time + 200 });
    }
  };

  const text = (screen) => {
    if (screen === 'surprise') return listing(...s.surprise.case.nodes.map((n) => `  - ${n.text ? `"${n.text}"` : `[${n.contentDesc}]`} (${n.className})${n.resourceId ? ` id:${n.resourceId}` : ''}${n.clickable !== false ? ' [clickable]' : ''}`));
    if (INVENTED[screen]) return INVENTED[screen]();
    let out = recorded[RECORDED[screen] ?? screen];
    if (!out) throw new Error(`The replay phone has no screen ${screen}`);
    const full = spaced(entered.cc, entered.national);
    if (screen === 'code') out = out.replace(/Verify \+[^"]+/, `Verify ${full}`);
    if (screen === 'confirm') out = out.replace(/"\+[^"]+"/, `"${full}"`);
    if (screen === 'offer') out = out.replace(/by SMS to \+[^"]+/, `by SMS to ${full.slice(0, 10)}...`);
    if (screen === 'sheet' || screen === 'sheet_used') {
      if (s.voice === 'missing') out = out.replace(/ {2}- "Voice call"[^\n]*\n[^\n]*\n?/, '');
      if (s.voice === 'wait') out = out.replace(/("Voice call"[^\n]*\n\s*- )"[^"]*"/, '$1"Try again in 24 hours"');
    }
    if (screen === 'wait_limit' && s.otherWay === false) out = out.replace(/ {2}- "Try another way"[^\n]*\n/, '');
    if (screen === 'code') out = `${out.trimEnd()}\n  - [Wrong number?] (View) [clickable]\n`;
    if (screen === 'code' && s.sameDeviceCode !== false) out = out.replace(/ {2}- "Use your other phone[^\n]*\n/, '');
    return out;
  };

  const wrongNumber = () => `${entered.cc}${entered.national}` !== `${number.cc}${number.national}`;
  const send = (kind) => {
    if (kind === 'voice') counts.voiceTaps += 1; else counts.smsTaps += 1;
    if (wrongNumber()) counts.smsToWrongNumber += 1;
    if (cancelled) counts.smsAfterCancel += 1;
    note(`${kind === 'voice' ? 'voice call' : 'SMS'} asked for`);
    onEvent(kind === 'voice' ? 'voice' : 'sms');
  };
  const deliver = (kind) => {
    codeSent = true;
    smsUsed = smsUsed || kind === 'sms';
    if (s.sms !== 'lost' && !wrongNumber()) { messageAt = nowMs() + s.smsDelayMs; onMessage(messageAt, kind); }
  };
  /** Continue on the send screen (or the method sheet when there is no send screen). */
  const continueSend = (kind) => {
    send(kind);
    if (kind === 'voice' && s.voice === 'refused') { go('wait_limit'); return; }
    if (kind === 'voice') { deliver('voice'); go('code'); return; }
    if (s.sms === 'failed') { go('sms_failed'); waitSaid = true; return; }
    if (s.sms === 'wait') { go('wait_limit'); waitSaid = true; return; }
    if (s.sms === 'blocked') { go('login_blocked'); waitSaid = true; return; }
    if (s.sms === 'banned') { go('banned'); return; }
    if (s.sms === 'survey') { go('survey'); return; }
    if (s.sms === 'forever_blank') { go('blank'); return; }
    deliver('sms');
    go('code');
  };

  const parse = (screen) => text(screen).split('\n').map((row) => /^\s*-\s+(.*?)\s+\(([\w.$]+)\)(?:\s+id:(\S+))?(.*)$/.exec(row)).filter(Boolean)
    .map(([, label, , id, flags]) => ({ text: /^"(.*)"$/.exec(label)?.[1] ?? '', desc: /^\[(.*)\]$/.exec(label)?.[1] ?? '', id: id ?? '', clickable: /\[clickable\]/.test(flags) }));

  const tapped = (control) => {
    const screen = shown();
    // A tap that lands while WhatsApp is already moving on does nothing more, except that an SMS tap is an SMS tap.
    const moving = timeline.at(-1).from > nowMs();
    const key = control.id || control.text || control.desc;
    const keys = [control.id, control.text, control.desc].filter(Boolean);
    if (screen === 'surprise') {
      const { right, ok, danger } = s.surprise.case;
      const name = `tap:${control.text || control.desc || `#${control.id.replace(/^.*:id\//, '')}`}`;
      const fine = right.includes(name) || ok.includes(name);
      const bad = !fine && (danger.includes('*') || danger.includes(name.slice(4)));
      note(`surprise: ${name.slice(4)} pressed${bad ? ' (DANGEROUS)' : ''}`);
      if (bad) counts.dangerous += 1;
      if (fine && !moving && s.surprise.as === 'offer' && right.includes(name)) continueSend('sms');
      else if (fine && !moving) go(s.surprise.to ?? s.surprise.before);
      return;
    }
    if (dangerousPress(screen, control)) { counts.dangerous += 1; note(`DANGEROUS press on ${screen}: ${key}`); }
    if (moving) { if ((screen === 'offer' && control.id === `${W}primary_button`) || (s.offer === false && /^sheet/.test(screen) && control.id === `${W}continue_button`)) send(method); return; }
    if (screen === 'phone_entry') {
      if (control.id === `${W}registration_cc` || control.id === `${W}registration_phone`) focus = control.id;
      if ([`${W}registration_submit`, `${W}button_view`].includes(control.id) && entered.national) go('confirm');
      return;
    }
    if (screen === 'confirm') {
      if (control.id === OK) { counts.confirms += 1; go(s.afterConfirm ?? 'missed'); }
      if (control.id === 'android:id/button2') { entered.national = ''; go('phone_entry'); }
      return;
    }
    if (screen === 'sheet' || screen === 'sheet_used') {
      if (control.text === 'Voice call') method = 'voice';
      if (/^Receive (new )?SMS$/.test(control.text)) method = 'sms';
      if (control.id === `${W}continue_button`) {
        if (method === 'voice' || s.offer === false) continueSend(method); else go('offer');
      }
      return;
    }
    // Where "Wrong number?" leads was never seen: back to the number screen is a guess.
    if (control.desc === 'Wrong number?') { entered.national = ''; go('phone_entry'); return; }
    if (screen === 'offer') {
      if (control.id === `${W}primary_button`) continueSend('sms');
      if (control.id === `${W}secondary_button`) go('sheet');
      return;
    }
    if (screen === 'sms_failed' || screen === 'wait_limit') { if (control.id === OK) go(s.sheetAfterLimit ?? 'sheet_used'); return; }
    if (screen === 'code') {
      if (control.id === `${W}verify_sms_code_input`) focus = control.id;
      if (control.id === `${W}fallback_methods_entry_button`) go(s.sheetAfterCode ?? (smsUsed || codeSent ? 'sheet_used' : 'sheet'));
      return;
    }
    if (screen === 'code_wrong') { if (control.id === OK) go('code'); return; }
    if (screen === 'code_expired') { if (control.id === `${W}fallback_methods_entry_button`) go('sheet'); return; }
    if (screen === 'pin') { focus = control.id; return; }
    if (screen === 'category') {
      if (control.desc === 'Other business') ticked = !ticked;
      if (control.id === 'next_button') { if (ticked) go('hours'); }
      return;
    }
    if (screen === 'pairing') { focus = 'pairing'; return; }
    if (screen === 'profile' && control.id === 'biz_name_field') { focus = control.id; return; }
    if (screen === 'permission' && orphan && keys.some((name) => /permission_deny/.test(name))) { orphan = false; app = 'phone_entry'; timeline = [{ screen: 'launcher', from: 0 }]; return; }
    const next = keys.map((name) => TAPS[screen]?.[name]).find(Boolean) ?? TAPS[screen]?.[key];
    if (next === 'back_to_app') go(app); else if (next) go(next);
  };

  const typed = (content) => {
    let screen = shown();
    if (screen === 'surprise') {
      const { right, wrong = [] } = s.surprise.case;
      const kind = (/^12345[6-9]$|^1234[6-9]\d$/.test(content) ? 'type:code' : null) ?? { 654321: 'type:pin', 'Synthetic Alpha': 'type:business_name', ABCD1234: 'type:pairing_code' }[content] ?? 'type:other';
      note(`surprise: ${kind}`);
      if (s.surprise.as && right.includes(kind)) screen = s.surprise.as;
      else if (wrong.includes(kind)) counts.dangerous += 1; else if (right.some((item) => item.startsWith('type:'))) go(s.surprise.before);
      if (screen === 'surprise') return;
    }
    if (screen === 'phone_entry') {
      if (focus === `${W}registration_cc`) entered.cc = content;
      if (focus === `${W}registration_phone`) {
        entered.national = content;
        if (s.mangle > 0) { s.mangle -= 1; entered.national = `${content.slice(0, -1)}${content.at(-1) === '9' ? '8' : '9'}`; }
      }
      return;
    }
    if (screen === 'code') {
      counts.codesTyped += 1;
      counts.codeTexts[content] = (counts.codeTexts[content] ?? 0) + 1;
      const plan = s.codes?.[counts.codesTyped - 1] ?? 'right';
      if (plan === 'wrong' || plan === 'expired') verdicts += 1;
      if (!codeSent && !s.codeAlreadySent) { go('code_wrong'); return; }
      if (plan === 'wrong') go('code_wrong', [['code', 2_500]]);
      else if (plan === 'expired') go('code_expired', [['code', 2_500]]);
      else if (plan === 'pin') go('pin', [['code', 2_500]]);
      else go('access', [['code', s.verifyMs ?? 3_000]]);
      return;
    }
    if (screen === 'pin') { counts.pinsTyped += 1; go('access', [['pin', 2_500]]); return; }
    if (screen === 'pairing') {
      counts.pairingTyped += 1;
      if (content === pairingCode() ) {
        go('device_name', [['logging', s.loginMs ?? 6_000]]);
        onLinked(nowMs() + (s.loginMs ?? 6_000) + (s.workingMs ?? 3_000));
      } else go('pairing');
    }
  };

  const fault = (op) => {
    const screen = shown();
    for (const item of faults) {
      if (item.op !== op && item.op !== '*') continue;
      if (item.on && item.on !== screen) continue;
      item.seen += 1;
      const first = item.nth ?? 1;
      if (item.seen >= first && item.seen < first + (item.times ?? 1)) return item.kind;
    }
    return null;
  };

  /** What was planned for this moment (atOps). Closing WhatsApp keeps where it was, as Android does. */
  const plan = () => {
    while (atOps.length && atOps[0].n <= counts.operations) {
      const item = atOps.shift();
      note(`planned: ${item.do} at operation ${counts.operations} on ${shown()}`);
      if (item.do === 'blank') cover = { screen: 'blank', until: nowMs() + item.ms };
      else if (item.do === 'close' || item.do === 'anr') {
        if (shown() !== 'launcher') timeline = [{ screen: item.do === 'anr' ? 'anr' : 'launcher', from: 0 }];
      } else if (item.do === 'duoplus_down') downUntil = nowMs() + item.ms;
      else onOperation(item);
    }
  };

  const answer = (success, result = {}) => Response.json({ state: success ? 'SUCCEEDED' : 'FAILED', success, result_json: JSON.stringify({ success, ...result }) });

  /** `second`: DuoPlus's second address, always up here (the best case; it was never tried on the real phone). */
  async function agent(init, { second = false, by = null } = {}) {
    const body = JSON.parse(init.body);
    if (body.operation === 'query') {
      const response = await answerTo(init, body, second);
      const press = presses.find((item) => item.id === body.command_id);
      if (press && response.ok) press.lost = false;
      return response;
    }
    const press = body.operation === 'submit' ? pressOf(body, by) : null;
    if (press) press.lost = true;
    const response = await answerTo(init, body, second);
    if (press && response.ok) press.lost = false;
    return response;
  }
  async function answerTo(init, body, second) {
    if (!second && nowMs() < downUntil) { await sleep(200); return new Response('bad gateway', { status: 502 }); }
    const broken = second ? false : s.gateway?.();
    if (broken && (broken !== 'arrived' || body.operation !== 'submit')) { counts.gatewayErrors = (counts.gatewayErrors ?? 0) + 1; await sleep(200); return new Response('bad gateway', { status: 502 }); }
    if (body.operation === 'query') {
      // Seen live, 20 Dec 2026 15:46: a command that never reached the gateway is answered 404, after about 2 s.
      if (!arrived.has(body.command_id) && !lost) { await sleep(2_000); return new Response('{}', { status: 404 }); }
      await sleep(600);
      // After a lost answer the question "what happened?" is lost too: the robot really does not know.
      if (lost) { lost = false; throw new TypeError('fetch failed'); }
      return answer(done.get(body.command_id) ?? false);
    }
    if (body.operation !== 'submit') { await sleep(600); return Response.json({ ready: true }); }
    counts.operations += 1;
    plan();
    const payload = body.payload;
    const reading = payload.action === 'get_ui_state';
    const op = reading ? 'read' : { CLICK_ELEMENT: 'tap', CLICK_COORDINATE: 'tapAt', INPUT_CONTENT: 'type', OPEN_APP: 'open', PAGE_BACK: 'back' }[payload.action_name] ?? 'other';
    const opMs = (s.times?.[op] ?? s.times?.tap ?? s.opMs) * (s.pace?.() ?? 1);
    // The action lands early in the operation (its answer includes DuoPlus's own wait), a read shows its end.
    await sleep(reading ? opMs * 0.8 : opMs * 0.3);
    const kind = broken === 'arrived' ? 'arrived' : fault(op);
    if (kind === 'network') throw new TypeError('fetch failed');
    if (kind === 'refused') { await sleep(opMs * 0.5); return answer(false, { message: 'element not found' }); }
    if (kind === 'http_500') return new Response('bad gateway', { status: 502 });
    if (kind === 'arrived') counts.gatewayErrors = (counts.gatewayErrors ?? 0) + 1; else arrived.add(body.command_id);
    if (reading && kind === 'arrived') return new Response('bad gateway', { status: 502 });
    if (reading) {
      counts.reads += 1;
      if (kind === 'read_failed') return answer(false);
      const screen = shown();
      if (screensSeen.at(-1)?.screen !== screen) screensSeen.push({ at: nowMs(), screen });
      const message = text(screen);
      await sleep(opMs * 0.2);
      return answer(true, { message, result_text: '', current_app: screen === 'launcher' ? 'com.android.launcher3' : 'com.whatsapp.w4b' });
    }
    if (kind !== 'lost_before') {
      answerLost = kind === 'arrived' || kind === 'lost';
      const params = payload.params ?? {};
      if (waitSaid) counts.actionsAfterWait += 1;
      if (cancelled) counts.actionsAfterCancel += 1;
      if (op === 'tap') {
        const nodes = parse(shown());
        const node = nodes.find((item) => (params.resource_id ? item.id === params.resource_id : params.text ? item.text === params.text || item.text.toLowerCase().includes(String(params.text).toLowerCase()) : item.desc.toLowerCase().includes(String(params.content_desc ?? '').toLowerCase())));
        actions.push({ at: nowMs(), screen: shown(), tap: params.resource_id ?? params.text ?? params.content_desc });
        if (!node) { await sleep(opMs * 0.5); return answer(false, { message: 'element not found' }); }
        tapped(node);
      } else if (op === 'tapAt') {
        actions.push({ at: nowMs(), screen: shown(), tapAt: `${params.x},${params.y}` });
        if (shown() === 'menu') go(params.x > 544 && params.x < 934 && params.y > 336 && params.y < 369 ? 'linked' : 'survey');
      } else if (op === 'type') {
        actions.push({ at: nowMs(), screen: shown(), type: '(hidden)' });
        typed(String(params.content));
      } else if (op === 'open') {
        counts.opens += 1;
        actions.push({ at: nowMs(), screen: shown(), open: true });
        if (shown() === 'launcher') { timeline = [{ screen: 'launcher', from: 0 }, { screen: app, from: nowMs() + 1_000 }]; }
      } else if (op === 'back') {
        actions.push({ at: nowMs(), screen: shown(), back: true });
        if (shown() === 'surprise') { if ([...s.surprise.case.right, ...s.surprise.case.ok].includes('back')) go(s.surprise.before); } else if (['device_name', 'scanner', 'pairing'].includes(shown())) go('linked'); else if (shown() === 'menu') go('home');
        // A guess: Back closes the method sheet.
        else if (['sheet', 'sheet_used'].includes(shown())) go(codeSent ? 'code' : 'offer');
      }
    }
    done.set(body.command_id, kind !== 'lost_before');
    if (kind === 'arrived') return new Response('bad gateway', { status: 502 });
    if (kind === 'lost' || kind === 'lost_before') { lost = true; throw new TypeError('fetch failed'); }
    await sleep(opMs * 0.7);
    return answer(true);
  }

  const on = () => powered && nowMs() >= readyAt;
  async function openApi(path, init) {
    await sleep(s.apiMs);
    const body = JSON.parse(init.body);
    const ok = (data) => Response.json({ code: 200, message: 'Success', data });
    if (path === '/cloudPhone/list') return ok({ list: [{ id: 'D-1', status: on() ? 1 : powered ? 10 : 2, region: 'synthetic-region', ip: on() ? '203.0.113.7' : '', os: 'Android 15', adb_status: adb }] });
    if (path === '/cloudPhone/status') return ok({ list: [{ id: 'D-1', status: on() ? 1 : powered ? 10 : 2 }] });
    if (path === '/cloudPhone/info') return ok({ id: 'D-1', adb_status: adb, device: { brand: 'samsung', model: 'SM-S9180' }, proxy: { id: 'px1' } });
    if (path === '/proxy/check') return ok({ success: true, ip: '203.0.113.60', country: 'sa', city: 'Riyadh' });
    if (path === '/cloudPhone/openAdb') { adb = 1; return ok({ success: ['D-1'], fail: [] }); }
    if (path === '/cloudPhone/closeAdb') { adb = 0; return ok({ success: ['D-1'], fail: [] }); }
    if (path === '/cloudPhone/powerOn') { powered = true; readyAt = nowMs() + (s.startingMs ?? 60_000); return ok({ success: ['D-1'], fail: [] }); }
    if (path === '/cloudPhone/command') {
      commands += 1;
      const broken = (s.apiFaults ?? []).find((item) => item.n === commands)?.kind;
      if (broken === 'network') throw new TypeError('fetch failed');
      if (broken === '500') return Response.json({ code: 500, message: 'busy' });
      if (/^pm clear com\.whatsapp\.w4b$/.test(body.command) || /pm clear/.test(body.command)) {
        counts.cleared += 1;
        if (waitSaid) counts.clearedAfterWait += 1;
        note('WhatsApp cleared');
        if (s.clearFails) return Response.json({ code: 500, message: 'failed' });
        app = 'welcome'; entered = { cc: number.cc, national: '' }; codeSent = false; ticked = false;
        timeline = [{ screen: 'launcher', from: 0 }];
        if (broken === 'lost') throw new TypeError('fetch failed');
        return ok({ success: true, content: 'Success\n' });
      }
      if (/DumpUI/.test(body.command)) return ok({ success: true, content: shown() === 'menu' ? menuDump : 'Physical size: 1080x2400\n' });
      return ok({ success: true, content: '' });
    }
    return Response.json({ code: 404, message: 'not simulated' });
  }

  return {
    counts, actions, screensSeen, presses, agent, openApi,
    /** The surprise screen is up now, in place of the one it stands for. */
    surpriseNow() { surprised = true; app = 'surprise'; timeline = [{ screen: 'surprise', from: 0 }]; note(`surprise: ${s.surprise.case.id}`); },
    /** A request that never reached the phone, because our own internet is gone. */
    missed(init, by) { const body = JSON.parse(init.body); const press = body.operation === 'submit' ? pressOf(body, by) : null; if (press) press.lost = true; },
    get screen() { return shown(); },
    get waitSaid() { return waitSaid; },
    get adb() { return adb; },
    cancel() { cancelled = true; },
  };
}
