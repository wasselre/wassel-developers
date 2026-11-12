import { describe, expect, it } from 'vitest';
import type { Connection } from '@/lib/socialConnections';
import { cardAccounts, cardStatus, CONNECTION_CARDS } from './model';

function row(platform: Connection['platform'], account_kind: Connection['account_kind'], health: Connection['health'] = 'connected'): Connection {
  return {
    id: `${platform}-${account_kind}`, platform, account_kind, external_id: '134895793791914', display_name: 'Documented account',
    scopes: [], token_expires_at: null, health, health_detail: null, mode: 'wassel_managed', parent_external_id: null,
    connected_by: null, last_checked_at: null, created_at: '2026-11-11T10:00:00Z', updated_at: '2026-11-11T10:00:00Z',
  };
}

describe('Connections screen model', () => {
  it('keeps the six cards in the required order', () => {
    expect(CONNECTION_CARDS.map(card => card.key)).toEqual(['meta', 'tiktok', 'snapchat', 'google_ads', 'linkedin', 'x']);
  });

  it('combines Meta business, Facebook Page, and Instagram accounts in the Meta card', () => {
    const rows = [row('meta', 'business'), row('facebook', 'page'), row('instagram', 'ig_account'), row('tiktok', 'profile')];
    const meta = CONNECTION_CARDS[0]!;
    expect(cardAccounts(meta, rows)).toHaveLength(3);
    expect(cardStatus(meta, rows)).toBe('connected');
    expect(cardStatus(meta, [row('facebook', 'page', 'needs_reconnect')])).toBe('needs_reconnect');
    expect(cardStatus(meta, [])).toBe('not_connected');
  });
});
