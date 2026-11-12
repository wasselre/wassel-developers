import type { ConnectPlatform } from '@/lib/isolation/socialConnect';
import { connectionStatus, type Connection, type Platform } from '@/lib/socialConnections';

export interface ConnectionCardDefinition {
  key: ConnectPlatform;
  platforms: readonly Platform[];
  labelAr: string;
  labelEn: string;
}

export const CONNECTION_CARDS: readonly ConnectionCardDefinition[] = [
  { key: 'meta', platforms: ['meta', 'facebook', 'instagram'], labelAr: 'ميتا', labelEn: 'Meta' },
  { key: 'tiktok', platforms: ['tiktok'], labelAr: 'تيك توك', labelEn: 'TikTok' },
  { key: 'snapchat', platforms: ['snapchat'], labelAr: 'سناب شات', labelEn: 'Snapchat' },
  { key: 'google_ads', platforms: ['google_ads'], labelAr: 'إعلانات جوجل', labelEn: 'Google Ads' },
  { key: 'linkedin', platforms: ['linkedin'], labelAr: 'لينكدإن', labelEn: 'LinkedIn' },
  { key: 'x', platforms: ['x'], labelAr: 'إكس', labelEn: 'X' },
];

export function cardAccounts(card: ConnectionCardDefinition, rows: Connection[]): Connection[] {
  return rows.filter(row => card.platforms.includes(row.platform));
}

export function cardStatus(card: ConnectionCardDefinition, rows: Connection[]) {
  return connectionStatus(cardAccounts(card, rows));
}

export const ACCOUNT_KIND_LABELS = {
  business: ['حساب الأعمال', 'Business'],
  page: ['صفحة فيسبوك', 'Facebook Page'],
  ig_account: ['حساب إنستغرام', 'Instagram account'],
  ad_account: ['حساب إعلاني', 'Ad account'],
  profile: ['الملف التجاري', 'Business profile'],
  customer: ['حساب العميل الإعلاني', 'Ad customer'],
  organization: ['المؤسسة', 'Organization'],
} as const;
