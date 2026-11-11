import type { CallingHealthRow } from './types';

export function callingHealthText(row: CallingHealthRow, isAr: boolean): string {
  const provider = row.provider === 'hatif' ? (isAr ? 'هاتف' : 'Hatif') : (isAr ? 'مقسم' : 'Maqsam');
  if (row.needs_credentials) return `${provider}: ${isAr ? 'رفض المزود مفاتيح الربط 3 مرات متتالية. راجع المفاتيح.' : 'The provider rejected the connection keys 3 times in a row. Review the keys.'}`;
  if ((row.call_processing_parked ?? 0) > 0) return `${provider}: ${isAr ? 'تعذر حفظ بعض المكالمات بعد وصولها. توقفت إعادة المحاولة تلقائياً بعد 10 محاولات؛ راجع الربط.' : 'Some received calls could not be saved. Automatic retries stopped after 10 attempts; review the connection.'}`;
  if (row.call_processing_failures > 0) return `${provider}: ${isAr ? 'تعذر حفظ بعض المكالمات بعد وصولها. تستمر إعادة المحاولة تلقائياً؛ راجع الربط إذا استمر التنبيه.' : 'Some received calls could not be saved. Automatic retries continue; review the connection if this warning persists.'}`;
  if (row.health_status === 'error') return `${provider}: ${isAr ? 'فشل فحص المزود. راجع الربط وحاول مرة أخرى.' : 'The provider check failed. Review the connection and try again.'}`;
  return `${provider}: ${isAr ? `لم تصل مكالمة خلال ${row.silent_hours_alert} ساعات عمل. افحص القناة والربط ومفاتيح التوقيع.` : `No call arrived during ${row.silent_hours_alert} working hours. Check the channel, connection and signing keys.`}`;
}
