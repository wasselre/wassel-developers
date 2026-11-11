import { describe, expect, it } from 'vitest';
import { connectionStatus, summarizeConnections, summarizePlatform } from './status.js';
import type { Connection, Health, Platform } from './types.js';

const NOW = new Date('2026-11-12T12:00:00Z');
let sequence = 0;

function row(platform: Platform, health: Health, tokenExpiresAt: string | null = null): Connection {
  sequence += 1;
  return {
    id: String(sequence), platform, account_kind: 'profile', external_id: `external-${sequence}`,
    display_name: `Account ${sequence}`, scopes: [], token_expires_at: tokenExpiresAt,
    health, health_detail: null, mode: 'wassel_managed', parent_external_id: null,
    connected_by: null, last_checked_at: null, created_at: NOW.toISOString(), updated_at: NOW.toISOString(),
  };
}

describe('social connection status', () => {
  it('reports every platform in Arabic and English, including empty platforms', () => {
    const summaries = summarizeConnections([], NOW);
    expect(summaries).toHaveLength(8);
    expect(summaries.every((summary) => summary.status === 'not_connected'
      && summary.label_ar === 'غير متصل' && summary.label_en === 'Not connected')).toBe(true);
  });

  it('connects a platform with at least one current connected account', () => {
    const summary = summarizePlatform('meta', [
      row('meta', 'revoked'),
      row('meta', 'connected', '2026-11-13T00:00:00Z'),
    ], NOW);
    expect(summary).toMatchObject({ status: 'connected', label_ar: 'متصل', label_en: 'Connected' });
    expect(summary.accounts).toHaveLength(2);
  });

  it.each([
    ['an explicit reconnect state', row('x', 'needs_reconnect')],
    ['a provider error', row('x', 'error')],
    ['an expired token', row('x', 'connected', '2026-11-12T11:59:59Z')],
    ['a token expiring now', row('x', 'connected', '2026-11-12T12:00:00Z')],
    ['an invalid expiry', row('x', 'connected', 'not-a-date')],
  ])('needs reconnect for %s', (_label, connection) => {
    expect(connectionStatus([connection], NOW)).toBe('needs_reconnect');
    expect(summarizePlatform('x', [connection], NOW)).toMatchObject({
      label_ar: 'يحتاج إعادة ربط', label_en: 'Needs reconnect',
    });
  });

  it('does not offer reconnect for pending or deliberately disconnected rows', () => {
    expect(connectionStatus([row('linkedin', 'pending')], NOW)).toBe('not_connected');
    expect(connectionStatus([row('linkedin', 'revoked')], NOW)).toBe('not_connected');
  });
});
