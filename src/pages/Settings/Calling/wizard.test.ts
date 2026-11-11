import { describe, expect, it } from 'vitest';
import { initialWizard, receivedTestCall, wizardReducer, type WizardState } from './wizard';
import type { CallingConnection } from './types';

const connection = (overrides: Partial<CallingConnection> = {}): CallingConnection => ({
  id: '00000000-0000-4000-8000-000000000011', provider: 'hatif', status: 'draft', display_name: '', api_origin: null,
  account_label: '', client_id_last4: null, credentials_saved: true, webhook_saved: true, webhook_path: '/hatif-call/id',
  last_event_at: null, last_error: null, provider_auth_failures: 0, last_provider_status: null, test_started_at: null, call_processing_failures: 0, created_at: '2026-11-11T08:00:00Z',
  updated_at: '2026-11-11T08:00:00Z', last_call: null, channels: [{ id: 'channel', provider_channel_id: 'provider-channel', number: '+966500000000', name: 'Main', webhook_confirmed_at: null, signing_key_saved: false }],
  agents: [], name_proposals: [], ...overrides,
});
const started = (provider: 'hatif' | 'maqsam' = 'hatif'): WizardState => ({ ...initialWizard, provider, connection: connection({ provider }), step: 'check' });

describe('Calling wizard state machine', () => {
  it('requires a provider, checks keys, and keeps Hatif signing before the test call', () => {
    let state = wizardReducer(initialWizard, { type: 'CREDENTIALS' });
    expect(state.step).toBe('provider');
    state = wizardReducer(state, { type: 'PROVIDER', provider: 'hatif' });
    state = wizardReducer(state, { type: 'CREDENTIALS' });
    expect(state.step).toBe('credentials');
    state = wizardReducer(state, { type: 'CHECKED', connection: connection({ status: 'waiting_for_test_call' }), now: 1000 });
    expect(state.step).toBe('webhook');
    expect(state.testStartedAt).toBeNull();
    state = wizardReducer(state, { type: 'TEST_CALL', now: 2000 });
    expect(state).toMatchObject({ step: 'test_call', testStartedAt: 2000 });
  });

  it('lets Maqsam skip webhook entry and advances only after its first imported call', () => {
    let state = started('maqsam');
    state = wizardReducer(state, { type: 'CHECKED', connection: connection({ provider: 'maqsam', status: 'waiting_for_test_call', test_started_at: '1970-01-01T00:00:01.000Z', channels: [] }), now: 1000 });
    expect(state).toMatchObject({ step: 'test_call', testStartedAt: 1000 });
    state = wizardReducer(state, { type: 'TEST_TICK', connection: connection({ provider: 'maqsam', status: 'live', last_event_at: '1970-01-01T00:00:00.500Z' }), now: 2000 });
    expect(state.step).toBe('test_call');
    state = wizardReducer(state, { type: 'TEST_TICK', connection: connection({ provider: 'maqsam', status: 'live', last_event_at: '1970-01-01T00:00:02.000Z' }), now: 2000 });
    expect(state.step).toBe('staff');
    expect(wizardReducer(state, { type: 'STAFF' }).step).toBe('live');
  });

  it('shows plain failure states and a ten-minute timeout without inventing a live connection', () => {
    const wrong = wizardReducer(started(), { type: 'FAIL', error: 'wrong_credentials' });
    expect(wrong).toMatchObject({ step: 'credentials', error: 'wrong_credentials', busy: false });
    expect(wizardReducer(wrong, { type: 'EDIT_CREDENTIALS' })).toMatchObject({ step: 'credentials', error: null });
    let waiting = wizardReducer(started(), { type: 'TEST_CALL', now: 0 });
    waiting = wizardReducer(waiting, { type: 'TEST_TICK', connection: connection({ status: 'waiting_for_test_call' }), now: 9 * 60_000 });
    expect(waiting.error).toBeNull();
    waiting = wizardReducer(waiting, { type: 'TEST_TICK', connection: connection({ status: 'waiting_for_test_call' }), now: 10 * 60_000 });
    expect(waiting).toMatchObject({ step: 'test_call', error: 'test_call_timeout' });
    expect(wizardReducer(waiting, { type: 'KEEP_WAITING', now: 11 * 60_000 }).error).toBeNull();
    expect(wizardReducer(waiting, { type: 'REVIEW_WEBHOOK' })).toMatchObject({ step: 'webhook', error: null });
  });

  it('restores live and paused connections without replaying onboarding', () => {
    for (const status of ['live', 'paused'] as const) {
      const state = wizardReducer(initialWizard, { type: 'HYDRATE', connection: connection({ status }) });
      expect(state).toMatchObject({ step: 'live', connection: expect.objectContaining({ status }) });
    }
  });

  it('resumes into a fresh test call instead of claiming the connection is live', () => {
    const resumed = connection({ status: 'waiting_for_test_call', updated_at: '2026-11-11T09:00:00Z', channels: [{ ...connection().channels[0]!, signing_key_saved: true }] });
    expect(wizardReducer(initialWizard, { type: 'HYDRATE', connection: resumed })).toMatchObject({
      step: 'test_call', testStartedAt: Date.parse('2026-11-11T09:00:00Z'),
    });
  });

  it('hydrates retryable provider failures at check, but rejected keys at credentials', () => {
    for (const last_error of ['no_channels', 'provider_unavailable', 'invalid_provider_response'] as const) {
      expect(wizardReducer(initialWizard, { type: 'HYDRATE', connection: connection({ status: 'failed', last_error }) })).toMatchObject({ step: 'check', error: last_error });
    }
    expect(wizardReducer(initialWizard, { type: 'HYDRATE', connection: connection({ status: 'failed', last_error: 'wrong_credentials' }) })).toMatchObject({ step: 'credentials', error: 'wrong_credentials' });
  });

  it('uses the server start time instead of updated_at and resumes a timeout review', () => {
    const resumed = connection({ status: 'waiting_for_test_call', test_started_at: '2026-11-11T10:00:00Z', updated_at: '2026-11-11T09:00:00Z', channels: [{ ...connection().channels[0]!, signing_key_saved: true }] });
    expect(wizardReducer(initialWizard, { type: 'HYDRATE', connection: resumed }).testStartedAt).toBe(Date.parse('2026-11-11T10:00:00Z'));
  });

  it('never treats an old event as the current test call', () => {
    expect(receivedTestCall(connection({ status: 'live', last_event_at: '2026-11-11T08:00:00Z' }), Date.parse('2026-11-11T08:00:01Z'))).toBe(false);
    expect(receivedTestCall(connection({ status: 'live', last_event_at: '2026-11-11T08:00:02Z' }), Date.parse('2026-11-11T08:00:01Z'))).toBe(true);
  });
});
