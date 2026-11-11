import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { sendAlertEmail } from './alertEmail.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const oneLine = (value) => String(value).replace(/\s+/g, ' ').trim();

export function fleetAlertStatePath(env = process.env) {
  return env.FLEET_ALERT_STATE_FILE?.trim() || null;
}

export function fleetAlertHash(actions) {
  const ids = [...new Set(actions.map((item) => item.id))].sort();
  return createHash('sha256').update(JSON.stringify(ids)).digest('hex');
}

export function formatFleetAlert({ actions, reportText }) {
  if (!actions.length) throw new Error('A fleet alert needs at least one actionable problem.');
  const count = actions.length;
  const subject = `Wassel AI: ${count} ${count === 1 ? 'item needs' : 'items need'} action (${oneLine(actions[0].summary)})`;
  const needs = actions.map((item) => `- ${oneLine(item.summary)} — ${oneLine(item.step)}`).join('\n');
  return { subject, text: `Needs Wassel\n${needs}\n\nFull report\n${reportText}` };
}

function readState(path) {
  try {
    const state = JSON.parse(readFileSync(path, 'utf8'));
    return state && typeof state === 'object' && !Array.isArray(state) ? state : {};
  } catch { return {}; }
}

function writeState(path, state) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

export async function deliverFleetAlert({
  actions,
  cap,
  reportText,
  dryRun = true,
  env = process.env,
  fetchImpl = fetch,
  log = console.log,
  sendAlert = sendAlertEmail,
  now = () => new Date(),
  stateFile = fleetAlertStatePath(env),
} = {}) {
  if (!actions.length) return { sent: false, reason: 'no actionable problems' };
  const at = now();
  const hash = fleetAlertHash(actions);
  const previous = stateFile ? readState(stateFile) : {};
  const lastSent = Date.parse(previous.lastSentAt ?? '');
  const changed = !stateFile || previous.hash !== hash;
  const dailyReminder = stateFile ? !Number.isFinite(lastSent) || at.getTime() - lastSent >= DAY_MS : false;
  const capCrossing = stateFile ? Boolean(cap?.warn && previous.cap80Month !== cap.month) : false;
  if (stateFile && !changed && !dailyReminder && !capCrossing) {
    log('Fleet alert problem set is unchanged and the daily reminder is not due; no email sent.');
    return { sent: false, reason: 'unchanged', hash };
  }
  if (!dryRun && !stateFile) log('dedupe off: FLEET_ALERT_STATE_FILE not set');
  const message = formatFleetAlert({ actions, reportText });
  const result = await sendAlert({ ...message, dryRun, env, fetchImpl, log });
  if (!dryRun && result.sent && stateFile) {
    writeState(stateFile, {
      version: 1,
      hash,
      lastSentAt: at.toISOString(),
      cap80Month: cap?.warn ? cap.month : previous.cap80Month ?? null,
    });
  }
  return { ...result, hash, changed, dailyReminder, capCrossing };
}
