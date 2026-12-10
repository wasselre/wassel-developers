import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import './whatsappLines.css';

/**
 * How to link the company phone while an attempt is open: by a code typed on the phone, or by scanning the QR. Two
 * choices (P7.3), the code large and alone, the QR steps in Latin digits (B6.1). It only draws; the card holds the attempt.
 */
export default function WahaPairingHelp({isAr, phone, method, code, qrUrl, busy, canRequestCode, onMethod, onRequestCode}: {
  isAr:boolean; phone?:string; method:'qr'|'code'; code:string|null; qrUrl:string|null;
  busy:boolean; canRequestCode:boolean; onMethod:(method:'qr'|'code')=>void; onRequestCode:()=>void;
}) {
  return <div className="wa-pair">
    <ChoiceButtons label={isAr ? 'طريقة الربط' : 'How to link'} value={method}
      onChange={(value) => { if (!busy) onMethod(value as 'qr' | 'code'); }}
      options={[{ value: 'code', label: isAr ? 'الربط برقم الهاتف' : 'Link with phone number', disabled: busy && method !== 'code' },
        { value: 'qr', label: isAr ? 'رمز QR' : 'QR code', disabled: busy && method !== 'qr' }]} />
    {method === 'code' ? <>
      <p className="wa-pair__text">{isAr ? <>افتح واتساب للأعمال على هاتف واتساب الشركة (<bdi dir="ltr">{phone ?? ''}</bdi>) ← الأجهزة المرتبطة ← ربط جهاز ← الربط باستخدام رقم الهاتف.</> : <>On the company&apos;s WhatsApp cloud phone (<bdi dir="ltr">{phone ?? ''}</bdi>), open WhatsApp Business → Linked devices → Link a device → Link with phone number.</>}</p>
      {code
        ? <div className="wa-pair__code"><span dir="ltr" className="wa-pair__code-value">{code}</span><p className="wa-pair__note">{isAr ? 'أدخل هذا الرمز في الهاتف الآن. لا تشاركه.' : 'Enter this code on the phone now. Keep it private.'}</p></div>
        : <div><Button busy={busy} onClick={onRequestCode} disabledReason={busy || canRequestCode ? undefined : (isAr ? 'انتظر حتى يجهز الخادم رمز الربط' : 'Wait until the server is ready for a code')}>{isAr ? 'إظهار رمز الربط' : 'Show linking code'}</Button></div>}
      <p className="wa-pair__note">{isAr ? 'المحاولة محدودة بدقيقتين. لا تجري إعادة المحاولة تلقائياً. إذا تعذر استخدام الرمز، استخدم QR.' : 'Each attempt lasts up to two minutes. Retries are manual. Use QR if the code is unavailable.'}</p>
    </> : <div className="wa-pair__qr">
      <div className="wa-pair__qr-box">
        {qrUrl ? <img src={qrUrl} alt="WhatsApp QR" /> : <Loader2 className="animate-spin" aria-hidden="true" />}
      </div>
      <div>
        <p className="wa-pair__text"><strong>{isAr ? 'اربط الجهاز من هاتف الشركة:' : 'Pair from the company phone:'}</strong></p>
        <ol className="wa-pair__steps">
          <li>{isAr ? 'افتح واتساب ← الإعدادات ← الأجهزة المرتبطة' : 'WhatsApp → Settings → Linked devices'}</li>
          <li>{isAr ? 'اضغط «ربط جهاز»' : 'Tap “Link a device”'}</li>
          <li>{isAr ? 'امسح الرمز — يتجدد تلقائياً كل 15 ثانية' : 'Scan the code — it auto-refreshes every 15s'}</li>
        </ol>
        <p className="wa-pair__note">{isAr ? 'اترك هذه الصفحة مفتوحة حتى تتحول الحالة إلى «متصل».' : 'Keep this page open until the status turns “Connected”.'}</p>
      </div>
    </div>}
  </div>;
}
