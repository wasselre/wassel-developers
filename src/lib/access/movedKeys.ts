/**
 * Permissions that moved to another workspace, as in the database's app_private.permission_moves
 * (migration 20261117800000_brokers_workspace.sql). The database answers an old key asked under its
 * old workspace from the new key; scopeFor does the same, so code or a screen that still names an
 * old key keeps working, and a preview that grants an old key still opens the new one.
 */
import type { WorkspaceKind } from './types';

interface Move { from: WorkspaceKind; key: string; to: WorkspaceKind; newKey: string }

/** Broker management left Sales for the Brokers workspace (owner, 2026-11-17). */
export const BROKER_KEY_MOVES: Readonly<Record<string, string>> = {
  'brokers.view': 'brokerage.directory.view',
  'brokers.manage': 'brokerage.directory.manage',
  'brokers.registrations.view': 'brokerage.registrations.view',
  'brokers.registrations.manage': 'brokerage.registrations.manage',
  'brokers.registrations.review': 'brokerage.registrations.review',
  'brokers.portal.view': 'brokerage.portal.view',
  'brokers.portal.manage': 'brokerage.portal.manage',
  'brokers.mandates.manage': 'brokerage.mandates.manage',
  'brokers.files.manage': 'brokerage.files.manage',
  'brokers.settings': 'brokerage.settings',
  'commissions.view': 'brokerage.commissions.view',
  'commissions.review': 'brokerage.commissions.review',
  'commissions.approve': 'brokerage.commissions.approve',
  'commissions.pay': 'brokerage.commissions.pay',
  'commissions.cancel': 'brokerage.commissions.cancel',
  'commissions.recovery': 'brokerage.commissions.recovery',
};

export const PERMISSION_MOVES: readonly Move[] = Object.entries(BROKER_KEY_MOVES)
  .map(([key, newKey]) => ({ from: 'sales', key, to: 'brokers', newKey }));

/** The same permission under its other name (old ↔ new), or null when it never moved. */
export function movedTwin(kind: WorkspaceKind, key: string): [WorkspaceKind, string] | null {
  for (const move of PERMISSION_MOVES) {
    if (move.from === kind && move.key === key) return [move.to, move.newKey];
    if (move.to === kind && move.newKey === key) return [move.from, move.key];
  }
  return null;
}
