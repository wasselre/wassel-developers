import { Link } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';

export default function WhatsAppReadiness({ isAr, canManage = false }: { isAr: boolean; canManage?: boolean }) {
  // The company's line is its own whatsapp_numbers row, and that row names its role.
  const line = useAppStore((s) => s.waDevices.find((d) => d.is_active && d.is_default) ?? s.waDevices.find((d) => d.is_active));
  return <aside className="shrink-0 border-b border-sand bg-cream px-4 py-3 text-sm" role="status" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <MessageCircle size={17} className="text-copper" />
      <strong>{line?.is_operations ? (isAr ? 'واتساب العمليات' : 'Operations WhatsApp') : (isAr ? 'واتساب المبيعات' : 'Sales WhatsApp')}</strong>
      <span dir="ltr">{line?.phone}</span>
      <span className="rounded-full bg-white px-2 py-1 text-xs text-copper">{line
        ? (isAr ? 'مسجل في تطبيق الشركة' : 'Registered in the business app')
        : (isAr ? 'تسجيل الهاتف معلق' : 'Phone registration pending')}</span>
      {canManage && <Link to="/settings/whatsapp" className="ms-auto text-copper underline underline-offset-2">{isAr ? 'إعداد الاتصال' : 'Connection settings'}</Link>}
    </div>
    <p className="mt-1 text-xs text-charcoal/70 hidden md:block">{!line
      ? (isAr ? 'ربط المحادثات بالنظام ينتظر تجهيز خط واتساب؛ الإرسال والاستقبال والرد الآلي غير مفعّلة.' : 'CRM conversations await a linked WhatsApp line; sending, receiving and automated replies are inactive.')
      : (isAr ? 'حالة الاتصال الفعلية تُراجع من إعدادات واتساب. تفعيل القدرات وحده لا يؤكد أن الهاتف متصل.' : 'Check WhatsApp settings for the actual connection status. Enabled capabilities alone do not confirm an online phone.')}</p>
    <p className="mt-1 text-xs text-charcoal/70 md:hidden">{!line
      ? (isAr ? 'ربط النظام معلق؛ الإرسال والرد الآلي غير مفعّلين.' : 'CRM connection pending; sending and AI replies inactive.')
      : (isAr ? 'راجع حالة الربط الفعلية في إعدادات واتساب.' : 'Check the actual connection status in WhatsApp settings.')}</p>
  </aside>;
}
