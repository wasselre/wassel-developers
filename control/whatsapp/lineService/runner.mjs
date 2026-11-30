// The automatic phone steps of a Wassel line: enter the number, type the SMS code, type the PIN, set the
// profile, open Linked devices and type the gateway's pairing code. No person in the loop.
//
// Every action follows DuoPlus's own guidance for its device-control API: read the screen, check the control
// is there, act, read the screen again to confirm the change, and give up after three tries. A screen the
// table in screens.mjs does not know is never tapped blindly: the step returns `needs_help` with the step and
// the screen, and the line service hands the order to a Wassel person.
import { CONTROLS, WA_BUSINESS, classify, hasControl, splitE164 } from './screens.mjs';

export const STEPS = ['enter_number', 'type_code', 'type_pin', 'set_profile', 'link_device', 'resend_code'];
const MAX_SAME_SCREEN = 3;
const MAX_UNKNOWN = 2;

class Help extends Error {
  constructor(reason, screen) { super(reason); this.reason = reason; this.screen = screen; }
}

function digitsOnly(value, length) {
  const text = String(value ?? '');
  if (!new RegExp(`^\\d{${length}}$`).test(text)) throw new Help('invalid_input', null);
  return text;
}

/**
 * Run one step on a device. Returns
 *   { status: 'done', outcome, trace }      the step reached its goal (outcome names what WhatsApp did);
 *   { status: 'needs_help', reason, screen, trace }  a person must finish it.
 * `trace` lists the screens seen, never what was typed.
 */
export async function runStep(device, step, input = {}, {
  maxActions = 30,
  settleMs = 1500,
  pollMs = 3000,
  pollLimit = 20,
} = {}) {
  if (!STEPS.includes(step)) throw new Error('Unknown automation step');
  const trace = [];
  const seen = new Map();
  let unknown = 0;
  let actions = 0;
  let polls = 0;
  const state = { typed: false, submitted: false, opened: false };

  const read = async () => {
    const screen = await device.readScreen();
    const name = classify(screen.nodes);
    trace.push(name);
    return { name, nodes: screen.nodes, app: screen.app };
  };
  const tap = async (nodes, ...choices) => {
    const control = choices.find((selector) => hasControl(nodes, selector));
    if (!control) throw new Help('control_missing', null);
    actions += 1;
    await device.tap(control);
  };
  const type = async (nodes, field, text) => {
    if (field && hasControl(nodes, field)) { actions += 1; await device.tap(field); }
    actions += 1;
    await device.type(text, { clearFirst: true });
  };
  const poll = async () => {
    polls += 1;
    if (polls > pollLimit) throw new Help('no_answer_from_whatsapp', null);
    await device.wait(pollMs);
  };
  const dismiss = async (screen) => {
    if (screen.name === 'permission_prompt') { await tap(screen.nodes, CONTROLS.permissionDeny, CONTROLS.notNow); return true; }
    return false;
  };

  try {
    if (step === 'enter_number' && !state.opened) {
      state.opened = true;
      actions += 1;
      await device.openApp(WA_BUSINESS);
    }
    let phone = null;
    if (step === 'enter_number') {
      phone = splitE164(input.phoneE164);
      if (!phone) throw new Help('unsupported_country_code', null);
    }
    const code = step === 'type_code' ? digitsOnly(input.code, 6) : null;
    const pin = step === 'type_pin' ? digitsOnly(input.pin, 6) : null;

    for (;;) {
      if (actions > maxActions) throw new Help('too_many_actions', trace.at(-1) ?? null);
      const screen = await read();
      if (screen.name === 'unknown') {
        unknown += 1;
        if (unknown > MAX_UNKNOWN) throw new Help('unexpected_screen', 'unknown');
        await device.wait(settleMs);
        continue;
      }
      unknown = 0;
      const visits = (seen.get(screen.name) ?? 0) + 1;
      seen.set(screen.name, visits);
      if (screen.name === 'banned') return { status: 'done', outcome: 'banned', trace };
      if (screen.name === 'update_required') throw new Help('whatsapp_update_required', screen.name);
      if (screen.name === 'too_many_attempts') throw new Help('whatsapp_asks_to_wait', screen.name);
      if (await dismiss(screen)) continue;

      if (step === 'enter_number') {
        if (screen.name === 'code_entry') return { status: 'done', outcome: 'code_requested', trace };
        if (visits > MAX_SAME_SCREEN) throw new Help('stuck', screen.name);
        if (screen.name === 'welcome') { await tap(screen.nodes, CONTROLS.agree, CONTROLS.agreeText); continue; }
        if (screen.name === 'phone_entry') {
          if (state.submitted) { await device.wait(settleMs); continue; }
          await type(screen.nodes, CONTROLS.countryCode, phone.countryCode);
          await type(screen.nodes, CONTROLS.phoneNumber, phone.national);
          await tap(screen.nodes, CONTROLS.next, CONTROLS.nextText);
          state.submitted = true;
          continue;
        }
        if (screen.name === 'confirm_number') { await tap(screen.nodes, CONTROLS.dialogOk); continue; }
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'type_code' || step === 'resend_code') {
        if (step === 'resend_code') {
          if (screen.name === 'code_entry' && state.submitted) return { status: 'done', outcome: 'code_requested', trace };
          if (screen.name === 'code_entry' || screen.name === 'code_expired') {
            if (visits > MAX_SAME_SCREEN) throw new Help('stuck', screen.name);
            await tap(screen.nodes, CONTROLS.resendSms);
            state.submitted = true;
            continue;
          }
          throw new Help('unexpected_screen', screen.name);
        }
        if (!state.typed) {
          if (screen.name !== 'code_entry') throw new Help('not_on_code_screen', screen.name);
          await type(screen.nodes, CONTROLS.codeInput, code);
          state.typed = true;
          await device.wait(settleMs);
          continue;
        }
        if (screen.name === 'code_entry') { await poll(); continue; }
        if (screen.name === 'code_wrong') {
          if (hasControl(screen.nodes, CONTROLS.dialogOk)) await tap(screen.nodes, CONTROLS.dialogOk);
          return { status: 'done', outcome: 'wrong_code', trace };
        }
        if (screen.name === 'code_expired') return { status: 'done', outcome: 'code_expired', trace };
        if (screen.name === 'pin_entry') return { status: 'done', outcome: 'pin_needed', trace };
        if (['restore_backup', 'profile', 'business_details', 'backup_setup', 'home'].includes(screen.name)) return { status: 'done', outcome: 'registered', trace };
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'type_pin') {
        if (!state.typed) {
          if (screen.name !== 'pin_entry') throw new Help('not_on_pin_screen', screen.name);
          await type(screen.nodes, CONTROLS.pinInput, pin);
          state.typed = true;
          await device.wait(settleMs);
          continue;
        }
        if (screen.name === 'pin_wrong') {
          if (hasControl(screen.nodes, CONTROLS.dialogOk)) await tap(screen.nodes, CONTROLS.dialogOk);
          return { status: 'done', outcome: 'wrong_pin', trace };
        }
        if (screen.name === 'pin_entry') { await poll(); continue; }
        if (['restore_backup', 'profile', 'business_details', 'backup_setup', 'home'].includes(screen.name)) return { status: 'done', outcome: 'registered', trace };
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'set_profile') {
        if (screen.name === 'home') return { status: 'done', outcome: 'profile_set', trace };
        if (visits > MAX_SAME_SCREEN) throw new Help('stuck', screen.name);
        if (screen.name === 'restore_backup') { await tap(screen.nodes, CONTROLS.skip); continue; }
        if (screen.name === 'confirm_number') { await tap(screen.nodes, CONTROLS.dialogOk); continue; }
        if (screen.name === 'profile') {
          const name = String(input.businessName ?? '').trim().slice(0, 25);
          if (!name) throw new Help('business_name_missing', screen.name);
          await type(screen.nodes, CONTROLS.businessName, name);
          await tap(screen.nodes, CONTROLS.next, CONTROLS.nextText);
          continue;
        }
        if (screen.name === 'business_details') { await tap(screen.nodes, CONTROLS.nextText, CONTROLS.skip, CONTROLS.notNow); continue; }
        if (screen.name === 'backup_setup') { await tap(screen.nodes, CONTROLS.backupNotNow); continue; }
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'link_device') {
        if (state.typed && (screen.name === 'linked_devices' || screen.name === 'home')) return { status: 'done', outcome: 'linked', trace };
        if (state.typed && screen.name === 'pairing_entry') { await poll(); continue; }
        if (visits > MAX_SAME_SCREEN) throw new Help('stuck', screen.name);
        if (screen.name === 'backup_setup') { await tap(screen.nodes, CONTROLS.backupNotNow); continue; }
        if (screen.name === 'home') { await tap(screen.nodes, CONTROLS.moreOptions); continue; }
        // On a DuoPlus phone a menu row tapped as an element opens the menu's middle row (screens.mjs), so the
        // "Linked devices" row is tapped by its position. A device that cannot, or a dump that does not show exactly
        // that row, goes to a person; a tap that lands elsewhere meets an unknown or wrong screen and does too.
        if (screen.name === 'menu') {
          if (typeof device.tapAt !== 'function' || !screen.nodes.some((node) => node.text === CONTROLS.linkedDevicesRow.text)) {
            throw new Help('control_missing', screen.name);
          }
          actions += 1;
          await device.tapAt(CONTROLS.linkedDevicesRow);
          continue;
        }
        if (screen.name === 'settings') { await tap(screen.nodes, CONTROLS.settingsLinkedDevices); continue; }
        if (screen.name === 'linked_devices') { await tap(screen.nodes, CONTROLS.linkDevice); continue; }
        if (screen.name === 'link_scanner') {
          // The camera hint's OK first: recorded, the link under it did not always react while the hint was up.
          if (hasControl(screen.nodes, CONTROLS.scannerOk)) { await tap(screen.nodes, CONTROLS.scannerOk); continue; }
          await tap(screen.nodes, CONTROLS.linkWithNumber);
          continue;
        }
        if (screen.name === 'confirm_number') { await tap(screen.nodes, CONTROLS.dialogOk); continue; }
        if (screen.name === 'pairing_entry') {
          if (typeof input.getPairingCode !== 'function') throw new Help('pairing_code_unavailable', screen.name);
          let pairing;
          try { pairing = await input.getPairingCode(); } catch { throw new Help('pairing_code_unavailable', screen.name); }
          const text = String(pairing ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
          if (!/^[0-9A-Z]{8}$/.test(text)) throw new Help('pairing_code_invalid', screen.name);
          // Eight boxes: the first is tapped, then all eight characters are typed. ASSUMED: WhatsApp moves to
          // the next box by itself (not recorded; it needs a pairing code from a gateway).
          await type(screen.nodes, CONTROLS.pairingFirstBox, text);
          state.typed = true;
          await device.wait(settleMs);
          continue;
        }
        throw new Help('unexpected_screen', screen.name);
      }
    }
  } catch (error) {
    if (error instanceof Help) return { status: 'needs_help', reason: error.reason, screen: error.screen ?? trace.at(-1) ?? null, trace };
    // A device or gateway failure. An action with an unknown outcome is never repeated.
    return { status: 'needs_help', reason: error?.reason ?? 'device_error', screen: trace.at(-1) ?? null, unknownOutcome: error?.unknownOutcome === true, trace };
  }
}
