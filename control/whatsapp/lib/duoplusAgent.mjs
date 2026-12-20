// DuoPlus "AI-Controlled Cloud Phone API": the device-control gateway that reads the screen, taps, types
// and presses keys on one cloud phone. Built to the published page
// https://help.duoplus.net/docs/AIControlled-Cloud-Phone-API (read 2026-11-16) and used live on 2026-11-30
// (board step G3, a real DuoPlus phone): get_ui_state, CLICK_ELEMENT, CLICK_COORDINATE, OPEN_APP, PAGE_BACK,
// GO_TO_HOME and SLIDE_PAGE answered SUCCEEDED as documented. Anything still unseen is marked
// "ASSUMED — confirm with DuoPlus" here and in docs/whatsapp/providers/duoplus.md.
//
// Rules taken from that page:
// - one endpoint, POST https://agent-gateway.duoplus.net/agent-command, headers
//   `Authorization: Bearer <API key>`, `Region: <list item region>`, `CloudIP: <list item ip>`;
// - `operation` is health, ready, submit, query or stop; a submit carries unique command_id and task_id,
//   and payload.task_id must equal the top-level task_id;
// - success is HTTP ok, `state == "SUCCEEDED"`, `success == true` and, inside the string `result_json`,
//   `success == true`; a screenshot alone proves nothing, so callers re-read the screen after each action;
// - a synchronous action can take about 300 seconds (clients allow about 310);
// - after a timeout, query the original command_id; never repeat a state-changing action whose outcome
//   is unknown (report it instead);
// - default need_screenshot to false, keep shell output small, never build shell commands from input.
import { randomUUID } from 'node:crypto';

export const DUOPLUS_AGENT_URL = 'https://agent-gateway.duoplus.net/agent-command';

/** The action names the page documents. Nothing else is ever sent. */
export const AGENT_ACTIONS = new Set([
  'CLICK_ELEMENT', 'LONG_ELEMENT', 'CLICK_COORDINATE', 'LONG_COORDINATE', 'DOUBLE_TAP_COORDINATE',
  'INPUT_CONTENT', 'KEYBOARD_OPERATION', 'SLIDE_PAGE', 'OPEN_APP', 'GO_TO_HOME', 'PAGE_BACK',
  'WAIT_TIME', 'WAIT_FOR_SELECTOR', 'GET_SINGLE_ELEMENT_TEXT',
]);
const KEYS = new Set(['enter', 'delete', 'tab', 'escape', 'space']);
const SELECTOR_FIELDS = ['text', 'resource_id', 'content_desc', 'class_name', 'element_order'];
/** Params that may carry a WhatsApp code, PIN or pairing code: never echoed in an error. */
const SECRET_PARAMS = new Set(['content']);

export class AgentError extends Error {
  constructor(message, { status = null, unknownOutcome = false, reason = 'agent_failed' } = {}) {
    super(message);
    this.name = 'AgentError';
    this.status = status;
    this.unknownOutcome = unknownOutcome;
    this.reason = reason;
  }
}

function assertHeader(value, name) {
  if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value)) throw new Error(`A DuoPlus ${name} is required`);
  return value.trim();
}

function parseResult(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value) return {};
  try { return JSON.parse(value) ?? {}; } catch { return {}; }
}

/** Only the documented selector fields, at least one of them. */
export function agentSelector(selector) {
  const result = {};
  for (const field of SELECTOR_FIELDS) if (selector?.[field] !== undefined && selector[field] !== '') result[field] = selector[field];
  if (Object.keys(result).length === 0) throw new Error('A selector needs text, resource_id, content_desc, class_name or element_order');
  return result;
}

export function createDuoPlusAgent({
  apiKey,
  region,
  cloudIp,
  fetchImpl,
  newId = randomUUID,
  timeoutMs = 310_000,
  lang = 'en',
} = {}) {
  const key = assertHeader(apiKey, 'API key');
  const regionHeader = assertHeader(region, 'region');
  const cloudIpHeader = assertHeader(cloudIp, 'cloud IP');
  if (typeof fetchImpl !== 'function') throw new Error('The DuoPlus agent needs an injected fetch implementation');

  async function post(body, { timeout = timeoutMs } = {}) {
    let response;
    try {
      response = await fetchImpl(DUOPLUS_AGENT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          Region: regionHeader,
          CloudIP: cloudIpHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      throw new AgentError('The DuoPlus agent gateway did not answer', { unknownOutcome: true, reason: /abort|timeout/i.test(error?.name ?? error?.message ?? '') ? 'timeout' : 'network' });
    }
    const status = Number(response?.status ?? 500);
    if (status === 401) throw new AgentError('The DuoPlus agent gateway refused the key or device authentication', { status, reason: 'unauthorized' });
    if (status === 503) throw new AgentError('The DuoPlus agent is not ready', { status, reason: 'not_ready' });
    if (response?.ok === false || status < 200 || status >= 300) {
      // A gateway error does not say whether the phone acted: the command is asked about, never assumed not done.
      throw new AgentError(`The DuoPlus agent gateway answered ${status}`, { status, unknownOutcome: status >= 500 });
    }
    try { return await response.json(); } catch { throw new AgentError('The DuoPlus agent gateway answered with invalid JSON', { status, unknownOutcome: true, reason: 'invalid_json' }); }
  }

  function outcome(envelope) {
    const result = parseResult(envelope?.result_json);
    const ok = envelope?.state === 'SUCCEEDED' && envelope?.success === true && result?.success === true;
    return {
      ok,
      state: typeof envelope?.state === 'string' ? envelope.state : null,
      message: typeof result?.message === 'string' ? result.message : typeof envelope?.message === 'string' ? envelope.message : '',
      resultText: typeof result?.result_text === 'string' ? result.result_text : '',
      currentApp: typeof result?.current_app === 'string' ? result.current_app : null,
      result,
    };
  }

  async function submit(payload, { stateChanging }) {
    const commandId = newId();
    const taskId = newId();
    const body = { operation: 'submit', command_id: commandId, task_id: taskId, action: payload.action ?? 'execute', payload: { ...payload.payload, task_id: taskId } };
    try {
      return { commandId, taskId, ...outcome(await post(body)) };
    } catch (error) {
      if (!(error instanceof AgentError) || !error.unknownOutcome) throw error;
      // The page: after a timeout, query the original command before anything else.
      let queried;
      try { queried = outcome(await post({ operation: 'query', command_id: commandId }, { timeout: 30_000 })); } catch { queried = null; }
      if (queried && queried.state) return { commandId, taskId, ...queried };
      if (stateChanging) throw new AgentError('The phone action has an unknown outcome and was not repeated', { unknownOutcome: true, reason: 'unknown_outcome' });
      throw error;
    }
  }

  return {
    async health() {
      return post({ operation: 'health' }, { timeout: 30_000 });
    },
    /** Ready when `executor == "ready"` or `ready == true` (the page). 503 / NOT_READY means poll again. */
    async ready() {
      try {
        const answer = await post({ operation: 'ready' }, { timeout: 30_000 });
        return answer?.executor === 'ready' || answer?.ready === true;
      } catch (error) {
        if (error instanceof AgentError && error.reason === 'not_ready') return false;
        throw error;
      }
    },
    /**
     * The screen: the parsed result of get_ui_state. The page sends it as the top-level `action` and as
     * `payload.action`, with `lang`. RECORDED 2026-11-30: the elements come as a text listing in `message`
     * (`result_text` empty), with `current_app`, `snapshot_id`, `captured_at`, `snapshot_age_ms` and
     * `snapshot_cached`, and no bounds; `uiNodes()` in lineService/device.mjs reads it. No screenshot was sent.
     * Seen live: CLICK_ELEMENT on a pop-up menu row taps the menu's middle (lineService/screens.mjs), and
     * KEYBOARD_OPERATION `tab` is refused while a menu is open.
     */
    async uiState() {
      const answer = await submit({ action: 'get_ui_state', payload: { task_type: 'ai', action: 'get_ui_state', lang } }, { stateChanging: false });
      if (!answer.ok) throw new AgentError('The phone screen could not be read', { reason: 'screen_unreadable' });
      return { ...answer.result, currentApp: answer.currentApp };
    },
    /** One documented action. Its params never appear in an error, because INPUT_CONTENT carries codes. */
    async act(actionName, params = {}, { stateChanging = true } = {}) {
      if (!AGENT_ACTIONS.has(actionName)) throw new Error('Unsupported DuoPlus agent action');
      if (actionName === 'KEYBOARD_OPERATION' && !KEYS.has(params.key)) throw new Error('Unsupported DuoPlus keyboard key');
      if (actionName === 'INPUT_CONTENT' && typeof params.content !== 'string') throw new Error('INPUT_CONTENT needs content');
      const safeParams = { ...params };
      const answer = await submit({ payload: { task_type: 'ai', action_name: actionName, params: safeParams } }, { stateChanging });
      if (!answer.ok) {
        const shown = Object.keys(params).filter((name) => !SECRET_PARAMS.has(name)).join(',');
        throw new AgentError(`The phone did not confirm ${actionName}${shown ? ` (${shown})` : ''}`, { reason: 'action_failed' });
      }
      return answer;
    },
    async query(commandId) {
      return outcome(await post({ operation: 'query', command_id: commandId }, { timeout: 30_000 }));
    },
    async stop(commandId, taskId, reason = 'operation timeout') {
      return post({ operation: 'stop', command_id: commandId, task_id: taskId, reason }, { timeout: 30_000 });
    },
  };
}
