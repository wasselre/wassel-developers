import config from '../../../../config/telephony.json';
import type { CallingConnection, CallingErrorCode, CallingProvider } from './types';

export type WizardStep = 'provider' | 'credentials' | 'check' | 'webhook' | 'test_call' | 'staff' | 'live';
export interface WizardState {
  provider: CallingProvider | null;
  connection: CallingConnection | null;
  step: WizardStep;
  busy: boolean;
  error: CallingErrorCode | null;
  testStartedAt: number | null;
}

export type WizardEvent =
  | { type: 'HYDRATE'; connection: CallingConnection | null }
  | { type: 'PROVIDER'; provider: CallingProvider }
  | { type: 'CREDENTIALS' }
  | { type: 'BUSY'; busy: boolean }
  | { type: 'FAIL'; error: CallingErrorCode }
  | { type: 'CONNECTION'; connection: CallingConnection; step?: WizardStep }
  | { type: 'CHECKED'; connection: CallingConnection; now: number }
  | { type: 'TEST_CALL'; now: number }
  | { type: 'TEST_TICK'; connection: CallingConnection | null; now: number }
  | { type: 'KEEP_WAITING'; now: number }
  | { type: 'REVIEW_WEBHOOK' }
  | { type: 'STAFF' }
  | { type: 'EDIT_CREDENTIALS' }
  | { type: 'RESET' };

export const initialWizard: WizardState = { provider: null, connection: null, step: 'provider', busy: false, error: null, testStartedAt: null };

export function receivedTestCall(connection: CallingConnection, since: number | null): boolean {
  return connection.status === 'live' && connection.last_event_at !== null
    && (since === null || Date.parse(connection.last_event_at) >= since);
}

function testStart(connection: CallingConnection): number | null {
  const value = connection.test_started_at ?? connection.updated_at;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function existingStep(connection: CallingConnection): WizardStep {
  if (connection.status === 'live' || connection.status === 'paused') return 'live';
  if (connection.status === 'waiting_for_test_call') {
    return connection.provider === 'hatif' && connection.channels.every(channel => !channel.signing_key_saved) ? 'webhook' : 'test_call';
  }
  if (connection.status === 'failed' && connection.last_error === 'wrong_credentials') return 'credentials';
  return connection.credentials_saved ? 'check' : 'credentials';
}

function connectionError(connection: CallingConnection): CallingErrorCode | null {
  if (connection.status !== 'failed') return null;
  return ['wrong_credentials', 'no_channels', 'provider_unavailable', 'invalid_provider_response'].includes(connection.last_error ?? '')
    ? connection.last_error as CallingErrorCode : 'request_failed';
}

export function wizardReducer(state: WizardState, event: WizardEvent): WizardState {
  switch (event.type) {
    case 'HYDRATE': {
      if (!event.connection) return initialWizard;
      return { ...initialWizard, provider: event.connection.provider, connection: event.connection,
        step: existingStep(event.connection), error: connectionError(event.connection),
        testStartedAt: event.connection.status === 'waiting_for_test_call' ? testStart(event.connection) : null };
    }
    case 'PROVIDER': return { ...state, provider: event.provider, error: null };
    case 'CREDENTIALS': return state.provider ? { ...state, step: 'credentials', error: null } : state;
    case 'BUSY': return { ...state, busy: event.busy };
    case 'FAIL': return { ...state, step: event.error === 'wrong_credentials' ? 'credentials' : state.step, busy: false, error: event.error };
    case 'CONNECTION': return { ...state, connection: event.connection, provider: event.connection.provider,
      step: event.step ?? state.step, busy: false, error: null };
    case 'CHECKED': return { ...state, connection: event.connection, step: event.connection.provider === 'hatif' ? 'webhook' : 'test_call',
      testStartedAt: event.connection.provider === 'maqsam' ? testStart(event.connection) ?? event.now : null, busy: false, error: null };
    case 'TEST_CALL': return state.connection ? { ...state, step: 'test_call', testStartedAt: state.connection.test_started_at ? testStart(state.connection) : event.now, error: null, busy: false } : state;
    case 'TEST_TICK': {
      const connection = event.connection ?? state.connection;
      if (!connection) return state;
      if (receivedTestCall(connection, state.testStartedAt)) return { ...state, connection, step: 'staff', error: null, busy: false };
      if (state.testStartedAt !== null && event.now - state.testStartedAt >= config.testCallWaitMinutes * 60_000) {
        return { ...state, connection, error: 'test_call_timeout', busy: false };
      }
      return { ...state, connection };
    }
    case 'KEEP_WAITING': return { ...state, error: null, testStartedAt: event.now };
    case 'REVIEW_WEBHOOK': return { ...state, step: 'webhook', error: null, busy: false };
    case 'STAFF': return { ...state, step: 'live', error: null };
    case 'EDIT_CREDENTIALS': return { ...state, step: 'credentials', error: null };
    case 'RESET': return initialWizard;
    default: return state;
  }
}
