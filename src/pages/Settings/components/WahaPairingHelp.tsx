import { Loader2 } from 'lucide-react';
import Button from '@/components/ui/Button';
export default function WahaPairingHelp({isAr, phone, method, code, qrUrl, busy, canRequestCode, onMethod, onRequestCode}: {
  isAr:boolean; phone?:string; method:'qr'|'code'; code:string|null; qrUrl:string|null;
  busy:boolean; canRequestCode:boolean; onMethod:(method:'qr'|'code')=>void; onRequestCode:()=>void;
}) {
  return <div className="mt-4 rounded-xl bg-cream/60 p-4">
    <div className="flex gap-2 mb-4 flex-wrap">
      <Button variant={method === 'code' ? 'primary' : 'secondary'} onClick={() => onMethod('code')} disabled={busy}>{isAr ? 'الربط برقم الهاتف' : 'Link with phone number'}</Button>
      <Button variant={method === 'qr' ? 'primary' : 'secondary'} onClick={() => onMethod('qr')} disabled={busy}>{isAr ? 'رمز QR' : 'QR code'}</Button>
    </div>
    {method === 'code' ? <div className="space-y-3 text-sm">
      <p>{isAr ? `افتح واتساب للأعمال على هاتف Alkhoyool WhatsApp (${phone ?? ''}) ← الأجهزة المرتبطة ← ربط جهاز ← الربط باستخدام رقم الهاتف.` : `On the Alkhoyool WhatsApp cloud phone (${phone ?? ''}), open WhatsApp Business → Linked devices → Link a device → Link with phone number.`}</p>
      {code ? <div className="rounded-lg bg-white border border-sand p-4 text-center"><span dir="ltr" className="text-2xl font-mono tracking-widest select-all">{code}</span><p className="text-xs mt-2">{isAr ? 'أدخل هذا الرمز في الهاتف الآن. لا تشاركه.' : 'Enter this code on the phone now. Keep it private.'}</p></div> : <Button onClick={onRequestCode} disabled={busy || !canRequestCode}>{isAr ? 'إظهار رمز الربط' : 'Show linking code'}</Button>}
      <p className="text-xs text-charcoal/50">{isAr ? 'المحاولة محدودة بدقيقتين. لا تجري إعادة المحاولة تلقائياً. إذا تعذر استخدام الرمز، استخدم QR.' : 'Each attempt lasts up to two minutes. Retries are manual. Use QR if the code is unavailable.'}</p>
    </div> : <div className="flex flex-col sm:flex-row items-center gap-4">
      <div className="w-48 h-48 rounded-lg bg-white flex items-center justify-center shrink-0 border border-sand">
        {qrUrl ? <img src={qrUrl} alt="WhatsApp QR" className="w-44 h-44" /> : <Loader2 size={28} className="animate-spin text-charcoal/30" />}
      </div>
      <div className="text-sm text-charcoal/70 space-y-1.5">
        <p className="font-bold text-charcoal">{isAr ? 'اربط الجهاز من هاتف الشركة:' : 'Pair from the company phone:'}</p>
        <p>{isAr ? '١. افتح واتساب ← الإعدادات ← الأجهزة المرتبطة' : '1. WhatsApp → Settings → Linked devices'}</p>
        <p>{isAr ? '٢. اضغط «ربط جهاز»' : '2. Tap “Link a device”'}</p>
        <p>{isAr ? '٣. امسح الرمز — يتجدد تلقائياً كل ١٥ ثانية' : '3. Scan the code — it auto-refreshes every 15s'}</p>
        <p className="text-xs text-charcoal/45">{isAr ? 'اترك هذه الصفحة مفتوحة حتى تتحول الحالة إلى «متصل».' : 'Keep this page open until the status turns “Connected”.'}</p>
      </div>
    </div>}
  </div>;
}
