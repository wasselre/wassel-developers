import { describe, expect, it } from 'vitest';
import type { Connection } from '@/lib/socialConnections';
import { accountCount, accountDisplayName, accountKindLabel, cardAccounts, cardStatus, CONNECTION_CARDS, googleSignInOffered, needsReconnectLine, orderedConnectionCards, platformLabel, reconnectReason, selfOpeningCard, splitRevoked } from './model';

function row(platform: Connection['platform'], account_kind: Connection['account_kind'], health: Connection['health'] = 'connected'): Connection {
  return {
    id: `${platform}-${account_kind}`, platform, account_kind, external_id: '134895793791914', display_name: 'Documented account',
    scopes: [], token_expires_at: null, health, health_detail: null, mode: 'wassel_managed', parent_external_id: null,
    connected_by: null, last_checked_at: null, created_at: '2026-11-11T10:00:00Z', updated_at: '2026-11-11T10:00:00Z',
  };
}

describe('Connections screen model', () => {
  it('keeps the six cards in the required order', () => {
    expect(CONNECTION_CARDS.map(card => card.key)).toEqual(['meta', 'tiktok', 'x', 'google_ads', 'snapchat', 'linkedin']);
  });

  it('puts enabled cards first and keeps each group stable', () => {
    const enabled = new Set(['meta', 'google_ads', 'x', 'linkedin']);
    expect(orderedConnectionCards(key => enabled.has(key)).map(card => card.key))
      .toEqual(['meta', 'x', 'google_ads', 'linkedin', 'tiktok', 'snapchat']);
  });

  it('combines Meta business, Facebook Page, and Instagram accounts in the Meta card', () => {
    const rows = [row('meta', 'business'), row('facebook', 'page'), row('instagram', 'ig_account'), row('tiktok', 'profile')];
    const meta = CONNECTION_CARDS[0]!;
    expect(cardAccounts(meta, rows)).toHaveLength(3);
    expect(cardStatus(meta, rows)).toBe('connected');
    expect(cardStatus(meta, [row('facebook', 'page', 'needs_reconnect')])).toBe('needs_reconnect');
    expect(cardStatus(meta, [])).toBe('not_connected');
  });

  it('keeps revoked accounts out of the live list and its count', () => {
    const rows = [row('tiktok', 'profile'), { ...row('tiktok', 'business', 'revoked'), id: 'old' }];
    const { live, revoked } = splitRevoked(rows);
    expect(live.map(item => item.health)).toEqual(['connected']);
    expect(revoked.map(item => item.id)).toEqual(['old']);
    expect(cardStatus(CONNECTION_CARDS[1]!, [{ ...row('tiktok', 'profile', 'revoked') }])).toBe('not_connected');
  });

  it('keeps X Ads records visible without treating an Ads grant as publishing access', () => {
    const x = CONNECTION_CARDS.find(card => card.key === 'x')!;
    const ads = [row('x', 'login'), row('x', 'ad_account')];

    expect(cardAccounts(x, ads)).toEqual(ads);
    expect(cardStatus(x, ads)).toBe('not_connected');
    expect(cardStatus(x, [...ads, row('x', 'profile', 'needs_reconnect')])).toBe('needs_reconnect');
    expect(cardStatus(x, [...ads, row('x', 'profile', 'revoked')])).toBe('not_connected');
    expect(cardStatus(x, [{ ...row('x', 'profile'), token_expires_at: '2026-01-01T00:00:00Z' }])).toBe('connected');
  });

  it('labels X Ads records separately from Google sign-in and organic X', () => {
    expect(accountKindLabel(row('x', 'login'), false)).toBe('X Ads sign-in');
    expect(accountKindLabel(row('x', 'login'), true)).toBe('تسجيل الدخول إلى إعلانات إكس');
    expect(accountKindLabel(row('x', 'ad_account'), false)).toBe('X Ads account');
    expect(accountKindLabel(row('x', 'ad_account'), true)).toBe('حساب إعلانات إكس');
    expect(accountKindLabel(row('x', 'profile'), false)).toBe('Profile');
    expect(accountKindLabel(row('google_ads', 'login'), false)).toBe('Google sign-in');
  });

  it('counts accounts the way Arabic says them', () => {
    expect([0, 1, 2, 3, 10, 11, 103].map(count => accountCount(count, true)))
      .toEqual(['لا حسابات', 'حساب واحد', 'حسابان', '3 حسابات', '10 حسابات', '11 حساباً', '103 حسابات']);
    expect(accountCount(1, false)).toBe('1 account');
    expect(accountCount(4, false)).toBe('4 accounts');
  });

  it('translates only the known stored Google and TikTok fallback names', () => {
    const google = { ...row('google_ads', 'login'), display_name: 'Google login' };
    const tiktok = { ...row('tiktok', 'profile'), display_name: 'TikTok profile' };
    expect(accountDisplayName(google, true)).toBe('حساب Google');
    expect(accountDisplayName(google, false)).toBe('Google login');
    expect(accountDisplayName(tiktok, true)).toBe('حساب TikTok');
    expect(accountDisplayName(tiktok, false)).toBe('TikTok profile');
    expect(accountDisplayName({ ...tiktok, display_name: 'متجر الرياض' }, true)).toBe('متجر الرياض');
  });

  it('names every platform key and never shows a raw key', () => {
    expect(platformLabel('google_ads', true)).toBe('إعلانات جوجل');
    expect(platformLabel('tiktok', false)).toBe('TikTok');
    expect(platformLabel('something_new', false)).toBe('Other platform');
  });

  it('counts the accounts that need reconnecting in correct English and Arabic', () => {
    expect(needsReconnectLine(1, 3, false)).toBe('1 of 3 needs reconnecting');
    expect(needsReconnectLine(2, 3, false)).toBe('2 of 3 need reconnecting');
    expect(needsReconnectLine(1, 2, true)).toBe('حساب واحد من حسابين يحتاج إعادة ربط');
    expect(needsReconnectLine(1, 3, true)).toBe('حساب واحد من 3 يحتاج إعادة ربط');
    expect(needsReconnectLine(2, 5, true)).toBe('حسابان من 5 يحتاجان إعادة ربط');
    expect(needsReconnectLine(4, 9, true)).toBe('4 حسابات من 9 تحتاج إعادة ربط');
    expect(needsReconnectLine(12, 20, true)).toBe('12 حساباً من 20 تحتاج إعادة ربط');
  });

  it('gives the reason of the account that decides the card: the Google sign-in, the X profile', () => {
    const card = (key: string) => CONNECTION_CARDS.find(item => item.key === key)!;
    const login = { ...row('google_ads', 'login', 'needs_reconnect'), health_detail: 'login reason' };
    const customer = { ...row('google_ads', 'customer', 'needs_reconnect'), health_detail: 'customer reason' };
    expect(reconnectReason(card('google_ads'), [customer, login])).toBe('login reason');
    expect(reconnectReason(card('x'), [{ ...row('x', 'login', 'needs_reconnect'), health_detail: 'ads sign-in reason' }])).toBeNull();
    expect(reconnectReason(card('tiktok'), [row('tiktok', 'profile')])).toBeNull();
  });

  it('opens a card by itself only for a Google account that waits for, or was refused by, a sign-in', () => {
    const old = row('google_ads', 'customer', 'revoked');
    expect(selfOpeningCard([old])).toBeNull();
    expect(selfOpeningCard([{ ...old, health_detail: 'Comes back at the next Google sign-in.' }])).toBe('google_ads');
    expect(selfOpeningCard([{ ...old, health_detail: 'This Google login does not open this account. Sign in with a Google login that can.' }])).toBe('google_ads');
    expect(selfOpeningCard([{ ...old, health: 'connected', health_detail: 'Comes back at the next Google sign-in.' }])).toBeNull();
  });

  it('knows when the page still offers a Google sign-in, so the data notice stays in the card', () => {
    const login = row('google_ads', 'login'), customer = row('google_ads', 'customer');
    const mine = { mode: 'client_owned' } as const;
    // Connected, with an account, nothing to add back: no sign-in anywhere.
    expect(googleSignInOffered([login, customer])).toBe(false);
    expect(googleSignInOffered([login, customer, row('meta', 'business', 'needs_reconnect'), row('tiktok', 'profile', 'revoked')])).toBe(false);
    expect(googleSignInOffered([login, customer, { ...row('google_ads', 'login', 'revoked'), ...mine }])).toBe(false);
    expect(googleSignInOffered([login, customer, row('google_ads', 'customer', 'revoked')])).toBe(false);
    // Not connected, or refused.
    expect(googleSignInOffered([])).toBe(true);
    expect(googleSignInOffered([row('google_ads', 'login', 'needs_reconnect'), customer])).toBe(true);
    // Connected, but a sign-in is still offered: a row not connected, no account, an earlier account.
    for (const health of ['needs_reconnect', 'error', 'pending'] as const) expect(googleSignInOffered([login, customer, row('google_ads', 'customer', health)])).toBe(true);
    expect(googleSignInOffered([login])).toBe(true);
    for (const health_detail of [null, 'Comes back at the next Google sign-in.']) expect(googleSignInOffered([login, customer, { ...row('google_ads', 'customer', 'revoked'), ...mine, health_detail }])).toBe(true);
  });
});
