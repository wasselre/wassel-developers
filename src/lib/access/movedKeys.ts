/**
 * Permissions that moved to another workspace, as in the database's app_private.permission_moves
 * (migrations 20261117800000_brokers_workspace.sql, 20261218400000_whatsapp_workspace.sql). The database answers an old key asked under its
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

/**
 * WhatsApp setup and campaign work left Sales and Technical for the WhatsApp workspace (owner, 2026-12-15;
 * migration 20261218400000_whatsapp_workspace.sql). The conversation keys stay in Sales.
 */
export const WHATSAPP_KEY_MOVES: readonly (readonly [WorkspaceKind, string, string])[] = [
  ['sales', 'lines.assign', 'whatsapp.lines.assign'],
  ['technical', 'whatsapp.lines.order', 'whatsapp.lines.order'],
  ['technical', 'whatsapp.lines.cancel', 'whatsapp.lines.cancel'],
  ['technical', 'whatsapp.official.connect', 'whatsapp.official.connect'],
  // Renamed again in 20261225300000: it chooses who hears of lines and of Meta's notices.
  ['technical', 'connections.alerts.manage', 'whatsapp.alerts.recipients'],
  ['whatsapp', 'whatsapp.alerts.manage', 'whatsapp.alerts.recipients'],
  ['technical', 'whatsapp.usage.view', 'whatsapp.usage.view'],
  ['sales', 'templates.manage', 'whatsapp.templates.manage'],
  ['sales', 'tags.manage', 'whatsapp.tags.manage'],
  ['sales', 'broadcasts.view', 'whatsapp.broadcasts.view'],
  ['sales', 'broadcasts.send', 'whatsapp.broadcasts.send'],
  ['sales', 'automations.view', 'whatsapp.automations.view'],
  ['sales', 'automations.manage', 'whatsapp.automations.manage'],
  ['sales', 'assistant.view', 'whatsapp.assistant.view'],
  ['sales', 'assistant.manage', 'whatsapp.assistant.manage'],
  ['sales', 'assistant.try', 'whatsapp.assistant.try'],
  ['sales', 'assistant.rules', 'whatsapp.assistant.rules'],
  ['sales', 'assistant.stop', 'whatsapp.assistant.stop'],
];

export const PERMISSION_MOVES: readonly Move[] = [
  ...Object.entries(BROKER_KEY_MOVES).map(([key, newKey]): Move => ({ from: 'sales', key, to: 'brokers', newKey })),
  ...WHATSAPP_KEY_MOVES.map(([from, key, newKey]): Move => ({ from, key, to: 'whatsapp', newKey })),
];

/** The same permission under its other name (old ↔ new), or null when it never moved. */
export function movedTwin(kind: WorkspaceKind, key: string): [WorkspaceKind, string] | null {
  for (const move of PERMISSION_MOVES) {
    if (move.from === kind && move.key === key) return [move.to, move.newKey];
    if (move.to === kind && move.newKey === key) return [move.from, move.key];
  }
  return null;
}
