import type { ProcSettings } from '@/lib/procurement/api';
import { asciiNumber } from './standardParts';

export const PREFIX_KEYS = ['order_prefix', 'request_prefix', 'package_prefix', 'receipt_prefix'] as const;
export const POLICY_KEYS = ['legal_exemption_limit', 'default_vat_rate', 'single_source_reason_required'] as const;
export type PrefixKey = typeof PREFIX_KEYS[number];
export type PolicyKey = typeof POLICY_KEYS[number];
export type SettingKey = PrefixKey | PolicyKey;
export type SettingsDraft = Partial<Record<SettingKey, string | boolean>>;
export type SettingsPatch = Partial<Record<SettingKey | 'enabled' | 'switch_reason', string | boolean | null>>;
export interface SettingsIntent {
  kind: 'prefix' | 'policy' | 'switch';
  phase: 'checking' | 'writing' | 'unknown' | 'refused' | 'ack';
  patch: SettingsPatch;
  before: ProcSettings;
  error?: unknown;
  checked?: ProcSettings;
  result?: ProcSettings;
}
export function settingEqual(key: string, left: unknown, right: unknown) {
  if (key === 'legal_exemption_limit') {
    const empty = (value: unknown) => value === '' || value === null || value === undefined;
    if (empty(left) || empty(right)) return empty(left) && empty(right);
  }
  if (key === 'legal_exemption_limit' || key === 'default_vat_rate') return Number(asciiNumber(String(left))) === Number(asciiNumber(String(right)));
  return left === right;
}
export function settingsPatch(base: ProcSettings, draft: SettingsDraft, keys: readonly SettingKey[]): SettingsPatch {
  return Object.fromEntries(keys.filter((key) => Object.prototype.hasOwnProperty.call(draft, key) && !settingEqual(key, draft[key], base[key]))
    .map((key) => [key, key === 'legal_exemption_limit' || key === 'default_vat_rate' ? asciiNumber(String(draft[key])) : draft[key]]));
}
/** SQL's exact non-negative, two-place amount/rate bounds, with empty limit meaning no exemption. */
export function validPolicy(key: PolicyKey, value: unknown) {
  if (key === 'single_source_reason_required') return typeof value === 'boolean';
  const raw = asciiNumber(String(value ?? '')).trim();
  if (key === 'legal_exemption_limit' && !raw) return true;
  const match = /^\+?\d+(?:\.(\d*))?$/.exec(raw), number = Number(raw);
  return !!match && (match[1] ?? '').replace(/0+$/, '').length <= 2 && Number.isFinite(number) && number >= 0 && (key !== 'default_vat_rate' || number <= 100);
}
export function settingsChanged(base: ProcSettings, current: ProcSettings, patch: SettingsPatch, includeTerms = false) {
  return Object.keys(patch).filter((key) => key !== 'switch_reason').some((key) => !settingEqual(key, base[key as keyof ProcSettings], current[key as keyof ProcSettings]))
    || includeTerms && ['id', 'version', 'sha256', 'approved_at'].some((field) => base.standard_terms?.[field as keyof NonNullable<ProcSettings['standard_terms']>] !== current.standard_terms?.[field as keyof NonNullable<ProcSettings['standard_terms']>]);
}
export function knownSettingsRefusal(error: unknown) {
  return /prefix_invalid|vat_rate_invalid|amount_invalid|invalid_fields|unknown_field|permission_required|sign_in_required|WS422|WS403/.test(String(error));
}
