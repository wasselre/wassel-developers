export interface CallingSetupItem {
  key: 'calling_connected';
  kind: 'technical';
  settingsKey: 'calls.connection_manage';
  order: 60;
  required: false;
  labelAr: string;
  labelEn: string;
  hintAr: string;
  hintEn: string;
  link: '/settings/calling';
  module: 'calling';
  service: '/api/telephony/connection';
}

// The shared registry is owned by the onboarding stream and is not on this branch.
// Keep this item typed and self-contained until its items/index.ts can import it.
export function registerSetupItems(items: readonly CallingSetupItem[]): readonly CallingSetupItem[] {
  return items;
}

export const callingSetupItems = registerSetupItems([{
  key: 'calling_connected',
  kind: 'technical',
  settingsKey: 'calls.connection_manage',
  order: 60,
  required: false,
  labelAr: 'اربط نظام الهاتف',
  labelEn: 'Connect your phone system',
  hintAr: 'اربط هاتف أو مقسم وأجرِ مكالمة تجريبية لتصل المكالمات إلى سجلات العملاء.',
  hintEn: 'Connect Hatif or Maqsam and make a test call to bring calls into client records.',
  link: '/settings/calling',
  module: 'calling',
  service: '/api/telephony/connection',
}]);
