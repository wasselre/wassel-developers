import { PLATFORMS, type Connection, type Platform } from './types.js';

export type ConnectionStatus = 'connected' | 'needs_reconnect' | 'not_connected';

export interface PlatformConnectionSummary {
  platform: Platform;
  status: ConnectionStatus;
  label_ar: 'متصل' | 'يحتاج إعادة ربط' | 'غير متصل';
  label_en: 'Connected' | 'Needs reconnect' | 'Not connected';
  accounts: Connection[];
}

export const CONNECTION_STATUS_LABELS = {
  connected: { label_ar: 'متصل', label_en: 'Connected' },
  needs_reconnect: { label_ar: 'يحتاج إعادة ربط', label_en: 'Needs reconnect' },
  not_connected: { label_ar: 'غير متصل', label_en: 'Not connected' },
} as const;

function expired(connection: Connection, now: Date): boolean {
  if (!connection.token_expires_at) return false;
  const expires = Date.parse(connection.token_expires_at);
  return !Number.isFinite(expires) || expires <= now.getTime();
}

export function connectionStatus(connections: Connection[], now = new Date()): ConnectionStatus {
  if (connections.some((connection) => connection.health === 'connected' && !expired(connection, now))) return 'connected';
  if (connections.some((connection) => connection.health === 'needs_reconnect' || connection.health === 'error'
    || (connection.health === 'connected' && expired(connection, now)))) return 'needs_reconnect';
  return 'not_connected';
}

export function summarizePlatform(platform: Platform, rows: Connection[], now = new Date()): PlatformConnectionSummary {
  const accounts = rows.filter((row) => row.platform === platform);
  const status = connectionStatus(accounts, now);
  return { platform, status, ...CONNECTION_STATUS_LABELS[status], accounts };
}

export function summarizeConnections(rows: Connection[], now = new Date()): PlatformConnectionSummary[] {
  return PLATFORMS.map((platform) => summarizePlatform(platform, rows, now));
}
