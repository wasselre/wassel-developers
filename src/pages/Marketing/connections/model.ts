import type { ConnectPlatform } from '@/lib/isolation/socialConnect';
import { connectionStatus, type Connection, type Platform } from '@/lib/socialConnections';
import { HEALTH_DETAIL_GOOGLE_READD, HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED } from '@/lib/socialConnections/healthDetails';

export interface ConnectionCardDefinition {
  key: ConnectPlatform;
  platforms: readonly Platform[];
  labelAr: string;
  labelEn: string;
}

/** The cards in the page's one order. Google Ads starts the second row, so its card can take that row while its data notice is in it, and no card moves when someone connects. */
export const CONNECTION_CARDS: readonly ConnectionCardDefinition[] = [
  { key: 'meta', platforms: ['meta', 'facebook', 'instagram'], labelAr: 'ميتا', labelEn: 'Meta' },
  { key: 'tiktok', platforms: ['tiktok'], labelAr: 'تيك توك', labelEn: 'TikTok' },
  { key: 'x', platforms: ['x'], labelAr: 'إكس', labelEn: 'X' },
  { key: 'google_ads', platforms: ['google_ads'], labelAr: 'إعلانات جوجل', labelEn: 'Google Ads' },
  { key: 'snapchat', platforms: ['snapchat'], labelAr: 'سناب شات', labelEn: 'Snapchat' },
  { key: 'linkedin', platforms: ['linkedin'], labelAr: 'لينكدإن', labelEn: 'LinkedIn' },
];

/** Platforms Wassel offers now come before those it doesn't yet (UI-2); each group keeps the order above. */
export function orderedConnectionCards(enabled: (platform: ConnectPlatform) => boolean): ConnectionCardDefinition[] {
  return CONNECTION_CARDS.map((card, index) => ({ card, index, enabled: enabled(card.key) }))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.index - b.index)
    .map(({ card }) => card);
}

export function cardAccounts(card: ConnectionCardDefinition, rows: Connection[]): Connection[] {
  return rows.filter(row => card.platforms.includes(row.platform));
}

export function cardStatus(card: ConnectionCardDefinition, rows: Connection[]) {
  const accounts = cardAccounts(card, rows);
  if (card.key === 'x') return connectionStatus(accounts.filter(row => row.account_kind === 'profile'));
  // B13 (UI-4): Google customers hold no token; their Google sign-in does. A live sign-in that is not connected
  // (Google refused the renewal) means the card needs reconnecting, whatever its customer rows say.
  if (card.key === 'google_ads' && accounts.some(row => row.account_kind === 'login' && row.health !== 'revoked' && row.health !== 'connected')) {
    return 'needs_reconnect' as const;
  }
  return connectionStatus(accounts);
}

export const ACCOUNT_KIND_LABELS = {
  business: ['حساب الأعمال', 'Business'],
  page: ['صفحة فيسبوك', 'Facebook Page'],
  ig_account: ['حساب إنستغرام', 'Instagram account'],
  ad_account: ['حساب إعلاني', 'Ad account'],
  profile: ['الملف التجاري', 'Business profile'],
  customer: ['حساب إعلانات Google', 'Google Ads account'],
  organization: ['المؤسسة', 'Organization'],
  login: ['تسجيل الدخول إلى Google', 'Google sign-in'],
} as const;

/** The kind of one stored account in the reader's language; an X profile is simply the account (UI O-1). */
export function accountKindLabel(account: Pick<Connection, 'platform' | 'account_kind'>, ar: boolean): string {
  if (account.platform === 'x') {
    if (account.account_kind === 'profile') return ar ? 'الحساب' : 'Profile';
    if (account.account_kind === 'login') return ar ? 'تسجيل الدخول إلى إعلانات إكس' : 'X Ads sign-in';
    if (account.account_kind === 'ad_account') return ar ? 'حساب إعلانات إكس' : 'X Ads account';
  }
  const label = ACCOUNT_KIND_LABELS[account.account_kind];
  return ar ? label[0] : label[1];
}

const FALLBACK_ACCOUNT_NAMES: Record<string, readonly [stored: string, arabic: string, english: string]> = {
  'google_ads:login': ['Google login', 'حساب Google', 'Google login'],
  'tiktok:profile': ['TikTok profile', 'حساب TikTok', 'TikTok profile'],
};

export function accountDisplayName(account: Pick<Connection, 'platform' | 'account_kind' | 'display_name'>, ar: boolean): string {
  const fallback = FALLBACK_ACCOUNT_NAMES[`${account.platform}:${account.account_kind}`];
  if (!fallback || account.display_name !== fallback[0]) return account.display_name;
  return fallback[ar ? 1 : 2];
}

/** One name per platform key, for every Marketing screen that shows a stored platform. */
export const PLATFORM_LABELS: Record<string, readonly [string, string]> = {
  meta: ['ميتا', 'Meta'],
  facebook: ['فيسبوك', 'Facebook'],
  instagram: ['إنستغرام', 'Instagram'],
  tiktok: ['تيك توك', 'TikTok'],
  snapchat: ['سناب شات', 'Snapchat'],
  google_ads: ['إعلانات جوجل', 'Google Ads'],
  linkedin: ['لينكدإن', 'LinkedIn'],
  x: ['إكس', 'X'],
};

/** A platform's name; an unknown key reads as a generic label, never the raw key. */
export function platformLabel(key: string | null | undefined, ar: boolean): string {
  const known = key ? PLATFORM_LABELS[key] : undefined;
  if (known) return ar ? known[0] : known[1];
  return ar ? 'منصة أخرى' : 'Other platform';
}

/** Arabic count wording: «حساب واحد», «حسابان», «3 حسابات», «11 حساباً». */
export function accountCount(count: number, ar: boolean): string {
  if (!ar) return count === 1 ? '1 account' : `${count} accounts`;
  if (count === 0) return 'لا حسابات';
  if (count === 1) return 'حساب واحد';
  if (count === 2) return 'حسابان';
  const tail = count % 100;
  if (tail >= 3 && tail <= 10) return `${count} حسابات`;
  return `${count} حساباً`;
}

/** Revoked rows are history: kept apart from the live list and its count. */
export function splitRevoked(rows: Connection[]): { live: Connection[]; revoked: Connection[] } {
  return { live: rows.filter(row => row.health !== 'revoked'), revoked: rows.filter(row => row.health === 'revoked') };
}

/** A live account that cannot be used until its platform is connected again. */
export function needsReconnect(account: Connection): boolean {
  return connectionStatus([account]) === 'needs_reconnect';
}

/** The card's line while it stays «متصل» but some accounts do not: «حساب واحد من 3 يحتاج إعادة ربط». */
export function needsReconnectLine(count: number, total: number, ar: boolean): string {
  if (!ar) return `${count} of ${total} ${count === 1 ? 'needs' : 'need'} reconnecting`;
  return `${accountCount(count, true)} من ${total === 2 ? 'حسابين' : total} ${count === 1 ? 'يحتاج' : count === 2 ? 'يحتاجان' : 'تحتاج'} إعادة ربط`;
}

/** Why a card needs reconnecting: the stored reason of the account that decides its status (cardStatus). */
export function reconnectReason(card: ConnectionCardDefinition, rows: Connection[]): string | null {
  const told = splitRevoked(cardAccounts(card, rows)).live.filter(row => row.health_detail);
  // A Meta sign-in can stay connected and still say its ad accounts could not be read (B7).
  const held = [...told.filter(needsReconnect), ...told.filter(row => row.account_kind === 'business')];
  const deciding = card.key === 'x' ? held.filter(row => row.account_kind === 'profile')
    : card.key === 'google_ads' ? [...held.filter(row => row.account_kind === 'login'), ...held] : held;
  return deciding[0]?.health_detail ?? null;
}

/** The card whose details open by themselves: a disconnected Google account waits for, or was refused by, a sign-in. */
export function selfOpeningCard(rows: Connection[]): ConnectPlatform | null {
  return CONNECTION_CARDS.find(card => splitRevoked(cardAccounts(card, rows)).revoked.some(row =>
    row.health_detail === HEALTH_DETAIL_GOOGLE_READD || row.health_detail === HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED))?.key ?? null;
}

/**
 * Whether the stored rows mean the page offers a Google sign-in, so Google's data notice must stand in its card, above the button.
 * False only when Google is connected, every live Google row is connected, the sign-in has a Google Ads account (else
 * the account choice offers «إعادة ربط Google»), and no earlier account can be added back or waits for a sign-in.
 * Reads the rows alone: without the permission or service behind a button it may say yes, which only keeps the notice
 * in the card. The account choice tells the page itself when it offers one for another reason (onSignInOffered).
 */
export function googleSignInOffered(rows: Connection[]): boolean {
  const { live, revoked } = splitRevoked(rows.filter(row => row.platform === 'google_ads'));
  return live.some(row => connectionStatus([row]) !== 'connected')
    || !live.some(row => row.account_kind === 'customer')
    || revoked.some(row => row.account_kind === 'customer' && row.mode === 'client_owned');
}
