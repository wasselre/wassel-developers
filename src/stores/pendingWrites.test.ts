import { describe, expect, it } from 'vitest';
import { classifyWriteFailure, droppedWritesMessage, ownWrites, sameRowIndex, withoutWritesOf, writeFailureMessage } from './pendingWrites';

describe('which failed writes are queued', () => {
  it.each([
    ['a network failure (thrown)', new TypeError('Failed to fetch'), undefined],
    ['no answer at all', { message: 'TypeError: Failed to fetch', code: '' }, 0],
    ['a server error', { message: 'bad gateway' }, 502],
    ['a timeout', { message: 'timeout' }, 408],
    ['too many requests', { message: 'slow down' }, 429],
    ['a dropped database connection', { code: 'PGRST001', message: 'x' }, 503],
    ['a statement timeout', { code: '57014', message: 'canceling statement' }, 500],
    ['a connection exception', { code: '08006', message: 'x' }, undefined],
  ])('queues %s', (_what, error, status) => {
    expect(classifyWriteFailure(error, status)).toBe('transient');
  });

  it.each([
    ['401', { message: 'JWT expired', code: 'PGRST301' }, 401],
    ['403', { message: 'forbidden' }, 403],
    ['permission denied (42501)', { code: '42501', message: 'permission denied for function ksa_phone_canon' }, 403],
    ['row security', { code: '42501', message: 'new row violates row-level security policy' }, 401],
    ['a unique conflict', { code: '23505', message: 'duplicate key' }, 409],
    ['a not-null violation', { code: '23502', message: 'null value' }, 400],
    ['a guard', { code: 'P0001', message: 'Only a sales manager can transfer permanent ownership' }, 400],
    ['an app refusal', { code: 'WS403', message: 'file_not_yours' }, 400],
    ['a bad request with no code', { message: 'bad' }, 400],
  ])('never queues %s', (_what, error, status) => {
    expect(classifyWriteFailure(error, status)).toBe('refused');
  });
});

describe('what the person is told', () => {
  it('never shows the database text', () => {
    const raw = 'permission denied for function ksa_phone_canon';
    for (const ar of [true, false]) {
      for (const error of [{ code: '42501', message: raw }, { code: '23505', message: raw }, { code: 'XX000', message: raw }, { message: raw }]) {
        expect(writeFailureMessage(error, false, ar)).not.toContain('ksa_phone_canon');
        expect(writeFailureMessage(error, true, ar)).not.toContain('ksa_phone_canon');
      }
    }
  });

  it('says what failed and what to do, per kind', () => {
    expect(writeFailureMessage({ code: '42501' }, false, false)).toMatch(/permissions do not allow.*administrator/);
    expect(writeFailureMessage({ code: '42501' }, false, true)).toMatch(/صلاحياتك/);
    expect(writeFailureMessage({ message: 'x' }, false, false, 401)).toMatch(/Sign in again/);
    expect(writeFailureMessage({ code: '23505' }, false, false)).toMatch(/already exists/);
    expect(writeFailureMessage({ code: '23502' }, false, false)).toMatch(/missing or not valid/);
    expect(writeFailureMessage({ code: 'WS409' }, false, false)).toMatch(/Someone else changed/);
    expect(writeFailureMessage(null, true, false)).toMatch(/saved automatically once this device is back online/);
    expect(writeFailureMessage(null, true, true)).toMatch(/تلقائياً/);
    expect(droppedWritesMessage(2, false)).toMatch(/^2 change/);
  });
});

describe('queued writes belong to the person who made them', () => {
  const queue = [
    { uid: 'a', table: 'records', row: { id: 'r1' } },
    { uid: 'b', table: 'records', row: { id: 'r1' } },
    { uid: 'a', table: 'rpc:app_chat_mark_read', rowId: 'c1' },
    { table: 'records', row: { id: 'r2' } },
  ];

  it('replays only the signed-in person\'s own writes', () => {
    expect(ownWrites(queue, 'a').map((w) => w.table)).toEqual(['records', 'rpc:app_chat_mark_read']);
    expect(ownWrites(queue, 'b')).toHaveLength(1);
    expect(ownWrites(queue, null)).toEqual([]);
    expect(ownWrites(queue, 'c')).toEqual([]);
  });

  it('clears one person\'s writes and keeps the others\'', () => {
    expect(withoutWritesOf(queue, 'a')).toEqual([queue[1], queue[3]]);
    expect(withoutWritesOf(queue, null)).toBe(queue);
  });

  it('merges a write only with the same person\'s queued write of the same row', () => {
    expect(sameRowIndex(queue, { uid: 'b', table: 'records', row: { id: 'r1' } })).toBe(1);
    expect(sameRowIndex(queue, { uid: 'a', table: 'rpc:app_chat_mark_read', rowId: 'c1' })).toBe(2);
    expect(sameRowIndex(queue, { uid: 'c', table: 'records', row: { id: 'r1' } })).toBe(-1);
    expect(sameRowIndex(queue, { uid: 'a', table: 'records' })).toBe(-1);
  });
});
