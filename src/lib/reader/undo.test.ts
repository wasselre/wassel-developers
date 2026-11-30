import { describe, expect, it } from 'vitest';
import { AutoIdRpcError, autoIdRefused } from '@/lib/autoIdAssigner';
import { changedSinceSave } from './confirm';
import type { AppRecord } from '@/types';

const unit = (version: number | undefined): AppRecord => ({ id: 'u1', model_id: 'm', data: {}, created_at: '', updated_at: '', version } as AppRecord);

describe('undo: changed since the reading saved (B11)', () => {
  it('compares with the recorded version when there is one', () => {
    expect(changedSinceSave({ unit_id: 'u1', action: 'insert', after_version: 2 }, unit(2))).toBe(false);
    expect(changedSinceSave({ unit_id: 'u1', action: 'insert', after_version: 2 }, unit(3))).toBe(true);
  });
  it('treats a unit with no recorded version as changed once past its first version', () => {
    expect(changedSinceSave({ unit_id: 'u1', action: 'insert', after_version: null }, unit(1))).toBe(false);
    expect(changedSinceSave({ unit_id: 'u1', action: 'insert', after_version: null }, unit(2))).toBe(true);
  });
  it('a missing unit blocks only an update', () => {
    expect(changedSinceSave({ unit_id: 'u1', action: 'insert' }, undefined)).toBe(false);
    expect(changedSinceSave({ unit_id: 'u1', action: 'update', before: {} }, undefined)).toBe(true);
  });
});

describe('automatic code refused is not offline (B8)', () => {
  it('spots a permission refusal', () => {
    expect(autoIdRefused(new AutoIdRpcError('x', 'f', { code: '42501', message: 'record_assign_auto_id: caller lacks create permission on model m' }))).toBe(true);
  });
  it('leaves network failures alone', () => {
    expect(autoIdRefused(new AutoIdRpcError('x', 'f', new TypeError('Failed to fetch')))).toBe(false);
    expect(autoIdRefused(new Error('other'))).toBe(false);
  });
});
