import { describe, expect, it } from 'vitest';
import { moveFailure, moveRequest, salePeople, type MoveClient, type MoveDeal } from './ownerMove';

const deal = (id: string, extra: Partial<MoveDeal> = {}): MoveDeal => ({ id, kind: 'open', status: 'confirmed', unit_id: null, unit_number: '1', project_name: 'P', employee: 'old', sale_for: 'old', ...extra });
const client = (deals: MoveDeal[], to: string | null = 'new'): MoveClient => ({ client_id: 'c', client_name: 'C', from: 'old', to, retired: false, tasks: [], appointments: [], series: [], messages: [], replies: [], deals, old_line: null, stamp: 's' });

describe('moving a client', () => {
  it('counts each open deal for the new employee unless the manager chose another', () => {
    expect(moveRequest(client([deal('a'), deal('b'), deal('c', { kind: 'rest' })]), { b: 'old' }))
      .toEqual({ client_id: 'c', to: 'new', stamp: 's', deals: [{ id: 'a', sale_for: 'new' }, { id: 'b', sale_for: 'old' }] });
    expect(moveRequest(client([], null), {})).toBeNull();
  });
  it('offers the new employee first, then the deal’s own, then whoever has the sale now', () => {
    expect(salePeople(client([]), deal('a'))).toEqual(['new', 'old']);
    expect(salePeople(client([]), deal('a', { sale_for: 'third' }))).toEqual(['new', 'old', 'third']);
    expect(salePeople(client([]), deal('a', { employee: 'new', sale_for: null }))).toEqual(['new']);
  });
  it('tells a changed client from an employee who is gone, a missing permission and a lost answer', () => {
    expect(moveFailure(new Error('client_changed: This client changed, look again'))).toBe('changed');
    expect(moveFailure(new Error('owner_unavailable: Choose an active sales employee'))).toBe('unavailable');
    expect(moveFailure(new Error('permission_required: clients.reassign'))).toBe('denied');
    expect(moveFailure(new Error('You cannot see this client'))).toBe('denied');
    expect(moveFailure(new TypeError('Failed to fetch'))).toBe('failed');
  });
});
