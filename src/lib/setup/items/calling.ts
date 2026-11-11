import { registerSetupItems, type SetupItem } from '../items';

const callingItems: SetupItem[] = [
  {
    key: 'calling_connected', kind: 'technical', order: 60, required: false,
    labelAr: 'اربط نظام الهاتف', labelEn: 'Connect your phone system',
    hintAr: 'اربط هاتف أو مقسم وأجرِ مكالمة تجريبية لتصل المكالمات إلى سجلات العملاء.',
    hintEn: 'Connect Hatif or Maqsam and make a test call to bring calls into client records.',
    link: '/settings/calling', module: 'calling', service: '/api/telephony/connection',
  },
];

registerSetupItems(callingItems);
