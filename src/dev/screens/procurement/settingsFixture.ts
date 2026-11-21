import type { ProcApi, ProcSettings, Row } from '@/lib/procurement/api';
import { asciiNumber } from '@/pages/Procurement/standardParts';

/** Original settings patch/response contracts, including real SQL canonicalisation and no request-id receipt. */
export function settingsFixture(params: URLSearchParams, original: ProcApi, calls: Array<{ name: string; payload?: unknown }>, me: { id: string; name?: string | null; name_en?: string | null }) {
  const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  let revision = 0, failRead = params.get('status') === 'failed', denyRead = false, denyWrite = false;
  let holdRead = params.get('status') === 'loading', mode = params.get('settings_fail') ?? '', failAfterAck = false;
  const readWaiters: Array<() => void> = [], writeWaiters: Array<() => void> = [];
  const person = { id: me.id, name: me.name ?? 'SYNTHETIC manager', name_en: me.name_en ?? 'SYNTHETIC manager' };
  let state: ProcSettings = {
    legal_exemption_limit: '50000.00', single_source_reason_required: true, order_prefix: 'PO', request_prefix: 'PR', package_prefix: 'RFQ', receipt_prefix: 'GRN',
    default_vat_rate: '15', enabled: true, standard_terms: { id: 'sample-terms', version: '3', sha256: 'a'.repeat(64), approved_at: '2026-11-16T06:12:00Z' },
    switch: { reason: 'SYNTHETIC initial state', changed_at: '2026-11-16T06:12:00Z', changed_by: person }, history: [{ at: '2026-11-14T06:12:00Z', by: person, action: 'changed', details: { legal_exemption_limit: { from: null, to: '50000.00' }, single_source_reason_required: { from: false, to: true } }, reason: null }],
  };
  const at = () => new Date(Date.UTC(2026, 10, 16, 6, 12, ++revision)).toISOString();
  const api: ProcApi = { ...original,
    settings: async () => {
      calls.push({ name: 'settings read', payload: {} });
      const value = clone(state), fail = failRead, denied = denyRead;
      if (holdRead) await new Promise<void>((resolve) => readWaiters.push(resolve));
      if (denied) throw new Error('permission_required: procurement.settings');
      if (fail) throw new Error('SYNTHETIC offline settings');
      return value;
    },
    saveSettings: async (patch: Row) => {
      calls.push({ name: 'saveSettings', payload: clone(patch) });
      if (denyWrite) throw new Error('permission_required: procurement.settings');
      if (mode === 'refused') throw new Error('prefix_invalid: one to six capital letters');
      const keys = ['legal_exemption_limit', 'single_source_reason_required', 'order_prefix', 'request_prefix', 'package_prefix', 'receipt_prefix', 'default_vat_rate', 'enabled', 'switch_reason'];
      if (Object.keys(patch).some((key) => !keys.includes(key))) throw new Error('unknown_field: settings key');
      const next = clone(state), changes: Row = {};
      for (const [key, raw] of Object.entries(patch)) {
        if (key === 'enabled' || key === 'switch_reason') continue;
        let value = raw;
        if (key.endsWith('_prefix') && !/^[A-Z]{1,6}$/.test(String(raw))) throw new Error('prefix_invalid: one to six capital letters');
        if (key === 'single_source_reason_required' && typeof raw !== 'boolean') throw new Error('invalid_fields: yes or no');
        if (key === 'legal_exemption_limit') {
          const text = asciiNumber(String(raw ?? '')).trim(), number = Number(text);
          if (!text) value = null;
          else {
            if (!/^\+?\d+(?:\.\d*)?$/.test(text) || number < 0 || !Number.isFinite(number) || Math.abs(number * 100 - Math.round(number * 100)) > .000001) throw new Error('amount_invalid: the limit is an amount in SAR');
            value = number.toFixed(2);
          }
        }
        if (key === 'default_vat_rate') {
          const number = Number(asciiNumber(String(raw)));
          if (!Number.isFinite(number) || number < 0 || number > 100 || Math.abs(number * 100 - Math.round(number * 100)) > .000001) throw new Error('vat_rate_invalid: a rate from 0 to 100');
          value = String(number);
        }
        const before = state[key as keyof ProcSettings];
        if (before !== value) changes[key] = { from: before, to: value };
        Object.assign(next, { [key]: value });
      }
      if (Object.keys(changes).length) next.history.unshift({ at: at(), by: person, action: 'changed', details: changes, reason: null });
      if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) {
        if (typeof patch.enabled !== 'boolean') throw new Error('invalid_fields: yes or no');
        if (patch.enabled !== state.enabled) {
          const reason = String(patch.switch_reason ?? '').trim() || null;
          next.enabled = patch.enabled; next.switch = { reason, changed_at: at(), changed_by: person };
          next.history.unshift({ at: next.switch.changed_at, by: person, action: patch.enabled ? 'switched_on' : 'switched_off', details: {}, reason });
        }
      }
      if (mode !== 'lost-before') state = next;
      const result = clone(next);
      if (mode === 'held') await new Promise<void>((resolve) => writeWaiters.push(resolve));
      if (mode.startsWith('lost-')) throw new Error('SYNTHETIC missing response');
      if (failAfterAck) failRead = true;
      return result;
    },
  };
  return { api, controls: {
    snapshot: () => clone(state), mode: (value: string) => { mode = value; }, failRead: (value: boolean) => { failRead = value; }, denyRead: (value: boolean) => { denyRead = value; },
    denyWrite: (value: boolean) => { denyWrite = value; }, afterAckReadFailure: () => { failAfterAck = true; },
    holdRead: () => { holdRead = true; }, releaseRead: () => { holdRead = false; readWaiters.splice(0).forEach((resolve) => resolve()); },
    releaseWrite: () => { mode = ''; writeWaiters.splice(0).forEach((resolve) => resolve()); },
    peer: (patch: Partial<ProcSettings>) => { state = { ...state, ...patch }; },
  } };
}
